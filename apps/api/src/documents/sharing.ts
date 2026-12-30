import type pg from 'pg';
import { z } from 'zod';
import { HttpError } from '../errors.ts';

export const sharingInput = z.object({
  visibility: z.enum(['workspace', 'restricted'], 'Choose who can see this document.'),
  /** The chosen people. Only meaningful when restricted. */
  sharedWith: z.array(z.uuid()).max(200).default([]),
});
export type Sharing = z.infer<typeof sharingInput>;

/** Replaces the list of people a document is shared with. */
export async function replaceGrants(
  db: pg.PoolClient,
  documentId: string,
  workspaceId: string,
  sharing: Sharing,
): Promise<void> {
  await db.query('delete from document_grants where document_id = $1', [documentId]);
  // Shared with everyone: keep no names, so restricting it later starts from nobody.
  if (sharing.visibility === 'workspace') return;

  const people = [...new Set(sharing.sharedWith)];
  const { rowCount } = await db.query(
    `insert into document_grants (document_id, workspace_id, user_id)
     select $1, workspace_id, user_id from workspace_members
     where workspace_id = $2 and user_id = any($3::uuid[])`,
    [documentId, workspaceId, people],
  );
  if (rowCount !== people.length) {
    throw new HttpError(400, 'Someone you chose is no longer in this workspace.');
  }
}
