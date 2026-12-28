import { afterAll, describe, expect, it } from 'vitest';
import { createTestPool, inRollback } from './database.ts';
import {
  addAgentRun,
  addDocument,
  addMember,
  addUser,
  addWorkspace,
  grant,
  removeMember,
} from './fixtures.ts';

const pool = createTestPool();
afterAll(() => pool.end());

// PostgreSQL error codes
const NOT_NULL = { code: '23502' };
const FOREIGN_KEY = { code: '23503' };
const UNIQUE = { code: '23505' };
const CHECK = { code: '23514' };

describe('database rules that hold even if application code has a bug', () => {
  it('treats emails as the same whatever their capitalisation', () =>
    inRollback(pool, async (db) => {
      const insert = `insert into users (email, display_name, password_hash) values ($1, 'A', 'x')`;
      await db.query(insert, ['sam@example.test']);
      await expect(db.query(insert, ['Sam@Example.test'])).rejects.toMatchObject(UNIQUE);
    }));

  it('requires every document to say who can see it', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      await expect(
        db.query(`insert into documents (workspace_id, title) values ($1, 'No visibility')`, [
          workspaceId,
        ]),
      ).rejects.toMatchObject(NOT_NULL);
    }));

  it('rejects sharing a document with someone outside its workspace', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'restricted' });
      const stranger = await addUser(db);
      await expect(grant(db, doc, workspaceId, stranger)).rejects.toMatchObject(FOREIGN_KEY);
    }));

  it("rejects a grant that names a workspace other than the document's", () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'restricted' });
      const otherWorkspace = await addWorkspace(db);
      const outsider = await addMember(db, otherWorkspace);
      await expect(grant(db, doc, otherWorkspace, outsider)).rejects.toMatchObject(FOREIGN_KEY);
    }));

  it('deletes grants when a member is removed', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const guest = await addMember(db, workspaceId);
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'restricted' });
      await grant(db, doc, workspaceId, guest);
      await removeMember(db, workspaceId, guest);
      const { rowCount } = await db.query('select 1 from document_grants where document_id = $1', [
        doc,
      ]);
      expect(rowCount).toBe(0);
    }));

  it('remembers that an answer used a document after the document is deleted', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const userId = await addMember(db, workspaceId, 'editor');
      const doc = await addDocument(db, {
        workspaceId,
        uploadedBy: userId,
        visibility: 'workspace',
      });
      const { rows } = await db.query<{ id: string }>(
        `insert into answers (workspace_id, user_id, question, mode)
         values ($1, $2, 'Why?', 'offline') returning id`,
        [workspaceId, userId],
      );
      const answerId = rows[0]?.id;
      await db.query('insert into answer_sources (answer_id, document_id) values ($1, $2)', [
        answerId,
        doc,
      ]);
      await db.query('delete from documents where id = $1', [doc]);
      const sources = await db.query('select 1 from answer_sources where answer_id = $1', [
        answerId,
      ]);
      expect(sources.rowCount).toBe(1);
    }));

  it('counts characters in code points, so an emoji is one character', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'workspace' });
      const text = 'Launch 🚀 day';
      const { rows } = await db.query<{ char_count: number }>(
        `insert into document_texts (document_id, content) values ($1, $2) returning char_count`,
        [doc, text],
      );
      expect(rows[0]?.char_count).toBe(12);
      expect(text.length).toBe(13); // JavaScript sees two units, which is why we must convert
    }));

  it('allows only one unfinished job per document', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'workspace' });
      const enqueue = `insert into jobs (kind, document_id) values ('ingest_document', $1)`;
      await db.query(enqueue, [doc]);
      await expect(db.query(enqueue, [doc])).rejects.toMatchObject(UNIQUE);
    }));

  it('does not allow a running job without a worker and a deadline', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'workspace' });
      await expect(
        db.query(
          `insert into jobs (kind, document_id, status) values ('ingest_document', $1, 'running')`,
          [doc],
        ),
      ).rejects.toMatchObject(CHECK);
    }));

  it('does not ask for approval of a report that has no draft', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const run = await addAgentRun(db, workspaceId, await addMember(db, workspaceId));
      await expect(
        db.query(`update agent_runs set status = 'awaiting_approval' where id = $1`, [run]),
      ).rejects.toMatchObject(CHECK);
    }));

  const saveReport = `insert into reports (run_id, author_id, title, body) values ($1, $2, 'T', 'B')`;

  it('saves at most one report per agent run', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const author = await addMember(db, workspaceId);
      const run = await addAgentRun(db, workspaceId, author);
      await db.query(saveReport, [run, author]);
      await expect(db.query(saveReport, [run, author])).rejects.toMatchObject(UNIQUE);
    }));

  it("rejects a report filed under someone else's agent run", () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const run = await addAgentRun(db, workspaceId, await addMember(db, workspaceId));
      const other = await addMember(db, workspaceId);
      await expect(db.query(saveReport, [run, other])).rejects.toMatchObject(FOREIGN_KEY);
    }));
});
