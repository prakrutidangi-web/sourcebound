import { randomUUID } from 'node:crypto';
import type pg from 'pg';

type Role = 'owner' | 'editor' | 'viewer';

async function insertId(db: pg.PoolClient, sql: string, values: unknown[]): Promise<string> {
  const { rows } = await db.query<{ id: string }>(sql, values);
  const id = rows[0]?.id;
  if (!id) throw new Error('insert returned no row');
  return id;
}

export function addUser(db: pg.PoolClient, name = 'Test User'): Promise<string> {
  return insertId(
    db,
    `insert into users (email, display_name, password_hash)
     values ($1, $2, 'not-a-real-hash') returning id`,
    [`${randomUUID()}@example.test`, name],
  );
}

export function addWorkspace(db: pg.PoolClient): Promise<string> {
  return insertId(db, `insert into workspaces (name) values ('Test') returning id`, []);
}

export async function addMember(
  db: pg.PoolClient,
  workspaceId: string,
  role: Role = 'viewer',
): Promise<string> {
  const userId = await addUser(db);
  await db.query(
    'insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)',
    [workspaceId, userId, role],
  );
  return userId;
}

export function addDocument(
  db: pg.PoolClient,
  doc: { workspaceId: string; uploadedBy: string; visibility: 'workspace' | 'restricted' },
): Promise<string> {
  return insertId(
    db,
    `insert into documents (workspace_id, uploaded_by, title, visibility)
     values ($1, $2, 'Test document', $3) returning id`,
    [doc.workspaceId, doc.uploadedBy, doc.visibility],
  );
}

export async function grant(
  db: pg.PoolClient,
  documentId: string,
  workspaceId: string,
  userId: string,
): Promise<void> {
  await db.query(
    'insert into document_grants (document_id, workspace_id, user_id) values ($1, $2, $3)',
    [documentId, workspaceId, userId],
  );
}

export async function removeMember(
  db: pg.PoolClient,
  workspaceId: string,
  userId: string,
): Promise<void> {
  await db.query('delete from workspace_members where workspace_id = $1 and user_id = $2', [
    workspaceId,
    userId,
  ]);
}

export function addAgentRun(
  db: pg.PoolClient,
  workspaceId: string,
  userId: string,
): Promise<string> {
  return insertId(
    db,
    `insert into agent_runs (workspace_id, user_id, question)
     values ($1, $2, 'What changed?') returning id`,
    [workspaceId, userId],
  );
}
