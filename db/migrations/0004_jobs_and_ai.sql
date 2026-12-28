-- Saved AI work, usage records, and the background job queue.

-- ---------------------------------------------------------------- answers
create type answer_mode as enum ('claude', 'offline');
create type answer_status as enum ('streaming', 'complete', 'failed');
create type answer_outcome as enum ('answered', 'insufficient_evidence');

-- Private to the person who asked.
create table answers (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id      uuid not null references users (id) on delete cascade,
  question     text not null check (length(trim(question)) between 1 and 2000),
  mode         answer_mode not null,
  status       answer_status not null default 'streaming',
  outcome      answer_outcome,
  body         text not null default '',
  created_at   timestamptz not null default now(),
  check (status <> 'complete' or outcome is not null)
);
create index answers_user_idx on answers (user_id, workspace_id, created_at desc);

-- Every document whose text was given to the model, cited or not. If the reader
-- can no longer see one of them, the saved answer is hidden (docs/decisions/0004).
--
-- document_id is deliberately NOT a foreign key. With "on delete cascade",
-- deleting a document would erase the record that it was used, and an answer
-- quoting it would become readable again.
create table answer_sources (
  answer_id   uuid not null references answers (id) on delete cascade,
  document_id uuid not null,
  primary key (answer_id, document_id)
);

-- The foreign key means an answer can only cite a document it was given.
create table answer_citations (
  answer_id   uuid not null,
  ordinal     integer not null check (ordinal >= 1),
  document_id uuid not null,
  body_offset integer not null check (body_offset >= 0),
  start_char  integer not null check (start_char >= 0),
  end_char    integer not null check (end_char > start_char),
  quote       text not null,
  primary key (answer_id, ordinal),
  foreign key (answer_id, document_id)
    references answer_sources (answer_id, document_id) on delete cascade
);

-- --------------------------------------------------------- research agent
create type agent_run_status as enum
  ('queued', 'running', 'awaiting_approval', 'approved', 'rejected', 'failed');

create table agent_runs (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  user_id       uuid not null references users (id) on delete cascade,
  question      text not null check (length(trim(question)) between 1 and 2000),
  status        agent_run_status not null default 'queued',
  draft_title   text,
  draft_body    text,
  error_message text,
  created_at    timestamptz not null default now(),
  decided_at    timestamptz,
  -- Lets reports prove that the author is the person who started the run.
  unique (id, user_id),
  check (status not in ('awaiting_approval', 'approved')
         or (draft_title is not null and draft_body is not null)),
  check ((status in ('approved', 'rejected')) = (decided_at is not null))
);
create index agent_runs_user_idx on agent_runs (user_id, workspace_id, created_at desc);

-- The conversation with the model, one row per message, only ever added to.
-- After a restart the worker reloads these rows and carries on.
create table agent_messages (
  run_id     uuid not null references agent_runs (id) on delete cascade,
  seq        integer not null check (seq >= 0),
  role       text not null check (role in ('user', 'assistant')),
  content    jsonb not null,
  created_at timestamptz not null default now(),
  primary key (run_id, seq)
);

-- Same idea as answer_sources, and no document foreign key for the same reason.
create table agent_sources (
  run_id      uuid not null references agent_runs (id) on delete cascade,
  document_id uuid not null,
  primary key (run_id, document_id)
);

-- Private to the author. "unique" on run_id means approving twice cannot save
-- twice, and the foreign key means nobody can file a report from another
-- person's run.
create table reports (
  id         uuid primary key default gen_random_uuid(),
  run_id     uuid not null unique,
  author_id  uuid not null,
  title      text not null,
  body       text not null,
  created_at timestamptz not null default now(),
  foreign key (run_id, author_id) references agent_runs (id, user_id) on delete cascade
);
create index reports_author_idx on reports (author_id, created_at desc);

-- ------------------------------------------------------------- AI usage
create type ai_purpose as enum ('answer', 'summary', 'agent');
create type ai_request_status as enum ('reserved', 'succeeded', 'failed');

-- A row is inserted as 'reserved', with a worst-case cost, before the model is
-- called. The daily limit counts reservations too, so several requests sent at
-- the same moment cannot all slip under it.
create table ai_requests (
  id                 bigint generated always as identity primary key,
  user_id            uuid not null references users (id) on delete cascade,
  workspace_id       uuid references workspaces (id) on delete set null,
  purpose            ai_purpose not null,
  model              text not null,
  status             ai_request_status not null default 'reserved',
  reserved_usd       numeric(12, 6) not null check (reserved_usd >= 0),
  cost_usd           numeric(12, 6) check (cost_usd >= 0),
  input_tokens       integer check (input_tokens >= 0),
  output_tokens      integer check (output_tokens >= 0),
  cache_read_tokens  integer check (cache_read_tokens >= 0),
  cache_write_tokens integer check (cache_write_tokens >= 0),
  first_token_ms     integer check (first_token_ms >= 0),
  duration_ms        integer check (duration_ms >= 0),
  created_at         timestamptz not null default now(),
  check (status <> 'succeeded'
         or (cost_usd is not null and input_tokens is not null
             and output_tokens is not null and duration_ms is not null))
);
create index ai_requests_daily_idx on ai_requests (user_id, created_at);

-- ------------------------------------------------------------ job queue
create type job_kind as enum ('ingest_document', 'run_agent');
create type job_status as enum ('queued', 'running', 'succeeded', 'failed');

create table jobs (
  id               bigint generated always as identity primary key,
  kind             job_kind not null,
  document_id      uuid references documents (id) on delete cascade,
  agent_run_id     uuid references agent_runs (id) on delete cascade,
  status           job_status not null default 'queued',
  attempts         integer not null default 0 check (attempts >= 0),
  max_attempts     integer not null default 5 check (max_attempts >= 1),
  run_at           timestamptz not null default now(),  -- pushed back after a failure
  locked_by        text,
  lease_expires_at timestamptz,
  last_error       text,
  created_at       timestamptz not null default now(),
  finished_at      timestamptz,
  -- Each kind of job points at exactly the thing it works on.
  check ((kind = 'ingest_document') = (document_id is not null)),
  check ((kind = 'run_agent') = (agent_run_id is not null)),
  -- A running job always has a worker and a deadline, so a crash is detectable.
  check ((status = 'running') = (locked_by is not null)),
  check ((status = 'running') = (lease_expires_at is not null))
);
create index jobs_queued_idx on jobs (run_at) where status = 'queued';
create index jobs_lease_idx on jobs (lease_expires_at) where status = 'running';

-- At most one unfinished job per document or run, so work is never doubled up.
create unique index jobs_active_document_idx on jobs (document_id)
  where status in ('queued', 'running');
create unique index jobs_active_run_idx on jobs (agent_run_id)
  where status in ('queued', 'running');
