import type pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestPool, inRollback } from './database.ts';
import { addDocument, addMember, addUser, addWorkspace, grant, removeMember } from './fixtures.ts';

const pool = createTestPool();
afterAll(() => pool.end());

async function visibleTo(db: pg.PoolClient, userId: string): Promise<string[]> {
  const { rows } = await db.query<{ document_id: string }>(
    'select document_id from visible_documents($1)',
    [userId],
  );
  return rows.map((row) => row.document_id);
}

describe('visible_documents: who can see a document', () => {
  it('shows a workspace document to every member', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const viewer = await addMember(db, workspaceId, 'viewer');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'workspace' });

      expect(await visibleTo(db, viewer)).toEqual([doc]);
    }));

  it('shows a restricted document to its uploader', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'restricted' });

      expect(await visibleTo(db, uploadedBy)).toEqual([doc]);
    }));

  it('shows a restricted document to a person it was shared with', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const guest = await addMember(db, workspaceId, 'viewer');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'restricted' });
      await grant(db, doc, workspaceId, guest);

      expect(await visibleTo(db, guest)).toEqual([doc]);
    }));

  it('returns a document once, however many people it is shared with', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'workspace' });
      for (let i = 0; i < 3; i++) {
        await grant(db, doc, workspaceId, await addMember(db, workspaceId));
      }

      expect(await visibleTo(db, uploadedBy)).toEqual([doc]);
    }));
});

describe('visible_documents: who cannot', () => {
  // Each test also checks that someone CAN see the document. Without that, a rule
  // that returns nothing at all would pass.

  it('hides a restricted document from other members, including the owner', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const owner = await addMember(db, workspaceId, 'owner');
      const editor = await addMember(db, workspaceId, 'editor');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'restricted' });

      expect(await visibleTo(db, uploadedBy)).toEqual([doc]);
      expect(await visibleTo(db, owner)).toEqual([]);
      expect(await visibleTo(db, editor)).toEqual([]);
    }));

  it('shares a document only with the person named, not with everyone', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const guest = await addMember(db, workspaceId, 'viewer');
      const other = await addMember(db, workspaceId, 'viewer');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'restricted' });
      await grant(db, doc, workspaceId, guest);

      expect(await visibleTo(db, guest)).toEqual([doc]);
      expect(await visibleTo(db, other)).toEqual([]);
    }));

  it('hides everything from people outside the workspace', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'workspace' });
      const stranger = await addUser(db);
      const otherOwner = await addMember(db, await addWorkspace(db), 'owner');

      expect(await visibleTo(db, uploadedBy)).toEqual([doc]);
      expect(await visibleTo(db, stranger)).toEqual([]);
      expect(await visibleTo(db, otherOwner)).toEqual([]);
    }));

  it('hides a document from its uploader once they leave the workspace', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      await addDocument(db, { workspaceId, uploadedBy, visibility: 'restricted' });
      await addDocument(db, { workspaceId, uploadedBy, visibility: 'workspace' });

      expect(await visibleTo(db, uploadedBy)).toHaveLength(2);
      await removeMember(db, workspaceId, uploadedBy);
      expect(await visibleTo(db, uploadedBy)).toEqual([]);
    }));

  it('does not restore an old share when someone leaves and rejoins', () =>
    inRollback(pool, async (db) => {
      const workspaceId = await addWorkspace(db);
      const uploadedBy = await addMember(db, workspaceId, 'editor');
      const guest = await addMember(db, workspaceId, 'viewer');
      const doc = await addDocument(db, { workspaceId, uploadedBy, visibility: 'restricted' });
      await grant(db, doc, workspaceId, guest);

      expect(await visibleTo(db, guest)).toEqual([doc]);
      await removeMember(db, workspaceId, guest);
      await db.query(
        `insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'viewer')`,
        [workspaceId, guest],
      );
      expect(await visibleTo(db, guest)).toEqual([]);
    }));
});
