-- People, sign-in sessions, and workspaces.

create extension if not exists vector;   -- embedding column type and distance operators
create extension if not exists citext;   -- case-insensitive text, for email addresses

create table users (
  id            uuid primary key default gen_random_uuid(),
  email         citext not null unique,
  display_name  text not null check (length(trim(display_name)) between 1 and 100),
  password_hash text not null,
  created_at    timestamptz not null default now()
);

-- The browser holds a random token; we store only its SHA-256 hash. Someone who
-- reads this table cannot use what they find to sign in.
create table sessions (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  user_id    uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at)
);
create index sessions_user_idx on sessions (user_id);
create index sessions_expiry_idx on sessions (expires_at);

-- Input for login rate limiting. The email is whatever was typed, so it may not
-- belong to a real account and is not a foreign key.
create table login_attempts (
  id           bigint generated always as identity primary key,
  email        citext not null,
  ip           inet not null,
  succeeded    boolean not null,
  attempted_at timestamptz not null default now()
);
create index login_attempts_email_idx on login_attempts (email, attempted_at);
create index login_attempts_ip_idx on login_attempts (ip, attempted_at);

create table workspaces (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) between 1 and 100),
  created_at timestamptz not null default now()
);

create type workspace_role as enum ('owner', 'editor', 'viewer');

create table workspace_members (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id      uuid not null references users (id) on delete cascade,
  role         workspace_role not null,
  joined_at    timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on workspace_members (user_id);
