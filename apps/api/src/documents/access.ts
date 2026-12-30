import type pg from 'pg';
import { HttpError, notFound } from '../errors.ts';

export interface DocumentDetails {
  id: string;
  workspaceId: string;
  title: string;
  visibility: 'workspace' | 'restricted';
  status: 'pending' | 'processing' | 'ready' | 'failed';
  errorMessage: string | null;
  mediaType: string;
  byteSize: number;
  createdAt: Date;
  uploadedBy: string | null;
  canManage: boolean;
}

/**
 * The one query behind every list and page of documents. It joins to
 * visible_documents, so a caller cannot forget the permission rule.
 *
 * canManage: the uploader, while they are still an editor or owner
 * (docs/decisions/0010).
 */
const VISIBLE_DOCUMENTS = `
  select d.id, d.workspace_id as "workspaceId", d.title, d.visibility, d.status,
         d.error_message as "errorMessage", f.media_type as "mediaType",
         octet_length(f.content) as "byteSize", d.created_at as "createdAt",
         u.display_name as "uploadedBy",
         coalesce(d.uploaded_by = $1, false) and m.role in ('owner', 'editor') as "canManage"
  from visible_documents($1) v
  join documents d on d.id = v.document_id
  join document_files f on f.document_id = d.id
  join workspace_members m on m.workspace_id = d.workspace_id and m.user_id = $1
  left join users u on u.id = d.uploaded_by`;

export async function listDocuments(
  pool: pg.Pool,
  userId: string,
  workspaceId: string,
): Promise<DocumentDetails[]> {
  const { rows } = await pool.query<DocumentDetails>(
    `${VISIBLE_DOCUMENTS} where d.workspace_id = $2 order by d.created_at desc, d.id`,
    [userId, workspaceId],
  );
  return rows;
}

/** Throws the same 404 whether the document is hidden or does not exist. */
export async function getDocument(
  pool: pg.Pool,
  userId: string,
  documentId: string,
): Promise<DocumentDetails> {
  const { rows } = await pool.query<DocumentDetails>(`${VISIBLE_DOCUMENTS} where d.id = $2`, [
    userId,
    documentId,
  ]);
  if (!rows[0]) throw notFound('Document not found');
  return rows[0];
}

export async function getManagedDocument(
  pool: pg.Pool,
  userId: string,
  documentId: string,
): Promise<DocumentDetails> {
  const document = await getDocument(pool, userId, documentId);
  if (!document.canManage) {
    throw new HttpError(403, 'Only the person who uploaded this document can do that.');
  }
  return document;
}
