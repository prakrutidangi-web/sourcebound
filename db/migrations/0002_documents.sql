-- Documents, who they are shared with, and the text derived from them.

create type document_visibility as enum ('workspace', 'restricted');
create type document_status as enum ('pending', 'processing', 'ready', 'failed');

create table documents (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  uploaded_by   uuid references users (id) on delete set null,
  title         text not null check (length(trim(title)) between 1 and 300),
  -- No default on purpose: every insert has to say who can see the document.
  visibility    document_visibility not null,
  status        document_status not null default 'pending',
  error_message text,
  created_at    timestamptz not null default now(),
  -- Lets document_grants prove that a grant belongs to the document's workspace.
  unique (id, workspace_id)
);
create index documents_workspace_idx on documents (workspace_id, created_at desc);

-- The people a restricted document is shared with. Both foreign keys include
-- workspace_id, so a grant can only name a member of the document's own
-- workspace, and removing that member deletes their grants.
create table document_grants (
  document_id  uuid not null,
  workspace_id uuid not null,
  user_id      uuid not null,
  granted_at   timestamptz not null default now(),
  primary key (document_id, user_id),
  foreign key (document_id, workspace_id)
    references documents (id, workspace_id) on delete cascade,
  foreign key (workspace_id, user_id)
    references workspace_members (workspace_id, user_id) on delete cascade
);
create index document_grants_member_idx on document_grants (workspace_id, user_id);

-- The original upload. A separate table keeps large files out of ordinary
-- document queries. See docs/decisions/0003.
create table document_files (
  document_id uuid primary key references documents (id) on delete cascade,
  media_type  text not null
    check (media_type in ('application/pdf', 'text/markdown', 'text/plain')),
  sha256      bytea not null check (octet_length(sha256) = 32),
  content     bytea not null
    check (octet_length(content) between 1 and 10 * 1024 * 1024)
);

-- The one official text of each document. Every start_char / end_char in this
-- database is a position in this string: counted from 0, end not included, in
-- Unicode code points. Python and PostgreSQL count that way. JavaScript counts
-- UTF-16 units, so the browser has to convert.
create table document_texts (
  document_id uuid primary key references documents (id) on delete cascade,
  content     text not null,
  char_count  integer not null generated always as (char_length(content)) stored
);

create table document_pages (
  document_id uuid not null references documents (id) on delete cascade,
  page_number integer not null check (page_number >= 1),
  start_char  integer not null check (start_char >= 0),
  end_char    integer not null check (end_char >= start_char),  -- blank pages exist
  primary key (document_id, page_number)
);

-- Searchable passages. There is no vector index yet: an exact scan gives perfect
-- recall, and an approximate index should earn its place through measurement.
create table chunks (
  id            bigint generated always as identity primary key,
  document_id   uuid not null references documents (id) on delete cascade,
  ordinal       integer not null check (ordinal >= 0),
  start_char    integer not null check (start_char >= 0),
  end_char      integer not null check (end_char > start_char),
  content       text not null,
  search_vector tsvector not null
    generated always as (to_tsvector('english'::regconfig, content)) stored,
  embedding     vector(384) not null,
  unique (document_id, ordinal),
  check (char_length(content) = end_char - start_char)
);
create index chunks_search_idx on chunks using gin (search_vector);

create table document_summaries (
  document_id uuid primary key references documents (id) on delete cascade,
  body        text not null,
  model       text not null,
  created_at  timestamptz not null default now()
);

-- body_offset is where in the summary the citation marker belongs.
create table summary_citations (
  document_id uuid not null references document_summaries (document_id) on delete cascade,
  ordinal     integer not null check (ordinal >= 1),
  body_offset integer not null check (body_offset >= 0),
  start_char  integer not null check (start_char >= 0),
  end_char    integer not null check (end_char > start_char),
  quote       text not null,
  primary key (document_id, ordinal)
);
