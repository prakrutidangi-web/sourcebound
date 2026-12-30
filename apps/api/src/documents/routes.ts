import { createHash } from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { currentUser, type Sessions } from '../auth/sessions.ts';
import { withTransaction } from '../db/transaction.ts';
import { HttpError } from '../errors.ts';
import { requireUuidParams } from '../params.ts';
import { requireRole } from '../workspaces/roles.ts';
import { getDocument, getManagedDocument, listDocuments } from './access.ts';
import { replaceGrants, sharingInput } from './sharing.ts';
import { detectMediaType, readUpload } from './upload.ts';

const EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'text/markdown': '.md',
  'text/plain': '.txt',
};

const uploadFields = z.object({
  title: z.string().trim().min(1, 'Enter a title.').max(300),
  visibility: sharingInput.shape.visibility,
  // A form sends one name as text and several as a list.
  sharedWith: z.preprocess(
    (value) => (typeof value === 'string' ? [value] : value),
    sharingInput.shape.sharedWith,
  ),
});

/** /api/workspaces/:workspaceId/documents */
export function workspaceDocumentRoutes(pool: pg.Pool, sessions: Sessions): Router {
  const router = Router();
  const path = '/:workspaceId/documents';
  requireUuidParams(router, 'workspaceId');

  router.get(path, sessions.require, requireRole(pool, 'viewer'), async (req, res) => {
    const workspaceId = req.params.workspaceId as string;
    res.json({ documents: await listDocuments(pool, currentUser(res).id, workspaceId) });
  });

  // The role check runs before readUpload, so outsiders cannot make us hold large files.
  router.post(path, sessions.require, requireRole(pool, 'editor'), readUpload, async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Choose a file to upload.');
    const input = uploadFields.parse(req.body);
    const content = req.file.buffer;
    const mediaType = detectMediaType(req.file.originalname, content);
    const workspaceId = req.params.workspaceId as string;

    // The record, file, sharing and job are saved together, so an upload can never be
    // left without a job, or be visible to the wrong people for a moment.
    const id = await withTransaction(pool, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `insert into documents (workspace_id, uploaded_by, title, visibility)
         values ($1, $2, $3, $4) returning id`,
        [workspaceId, currentUser(res).id, input.title, input.visibility],
      );
      const documentId = rows[0]!.id;
      await db.query(
        `insert into document_files (document_id, media_type, sha256, content)
         values ($1, $2, $3, $4)`,
        [documentId, mediaType, createHash('sha256').update(content).digest(), content],
      );
      await replaceGrants(db, documentId, workspaceId, input);
      await db.query(`insert into jobs (kind, document_id) values ('ingest_document', $1)`, [
        documentId,
      ]);
      return documentId;
    });
    res.status(201).json({ document: await getDocument(pool, currentUser(res).id, id) });
  });

  return router;
}

/** /api/documents/:documentId */
export function documentRoutes(pool: pg.Pool, sessions: Sessions): Router {
  const router = Router();
  router.use(sessions.require);
  requireUuidParams(router, 'documentId');

  router.get('/:documentId', async (req, res) => {
    const document = await getDocument(pool, currentUser(res).id, req.params.documentId);
    if (!document.canManage) {
      res.json({ document });
      return;
    }
    // Only the person who controls sharing sees who it is shared with.
    const { rows } = await pool.query<{ user_id: string }>(
      'select user_id from document_grants where document_id = $1',
      [document.id],
    );
    res.json({ document, sharedWith: rows.map((row) => row.user_id) });
  });

  router.get('/:documentId/text', async (req, res) => {
    const document = await getDocument(pool, currentUser(res).id, req.params.documentId);
    const text = await pool.query<{ content: string }>(
      'select content from document_texts where document_id = $1',
      [document.id],
    );
    if (!text.rows[0]) throw new HttpError(409, 'This document has not been processed yet.');
    const pages = await pool.query(
      `select page_number as "number", start_char as "start", end_char as "end"
       from document_pages where document_id = $1 order by page_number`,
      [document.id],
    );
    res.json({ content: text.rows[0].content, pages: pages.rows });
  });

  router.get('/:documentId/file', async (req, res) => {
    const document = await getDocument(pool, currentUser(res).id, req.params.documentId);
    const { rows } = await pool.query<{ content: Buffer }>(
      'select content from document_files where document_id = $1',
      [document.id],
    );
    const extension = EXTENSIONS[document.mediaType] ?? '';
    const name = document.title.toLowerCase().endsWith(extension)
      ? document.title
      : document.title + extension;
    res.attachment(name); // download it; never open it as a page on our own site
    res.set({
      'Content-Type': document.mediaType,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.send(rows[0]?.content);
  });

  router.put('/:documentId/sharing', async (req, res) => {
    const sharing = sharingInput.parse(req.body);
    const document = await getManagedDocument(pool, currentUser(res).id, req.params.documentId);
    await withTransaction(pool, async (db) => {
      await db.query('update documents set visibility = $2 where id = $1', [
        document.id,
        sharing.visibility,
      ]);
      await replaceGrants(db, document.id, document.workspaceId, sharing);
    });
    res.status(204).end();
  });

  router.delete('/:documentId', async (req, res) => {
    const document = await getManagedDocument(pool, currentUser(res).id, req.params.documentId);
    await pool.query('delete from documents where id = $1', [document.id]);
    res.status(204).end();
  });

  return router;
}
