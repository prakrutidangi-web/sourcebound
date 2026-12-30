import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES } from '../src/documents/upload.ts';
import type { Role } from '../src/workspaces/roles.ts';
import { createTestApp, signUp, type TestUser } from './client.ts';
import { createTestPool } from './database.ts';

const pool = createTestPool();
const app = createTestApp(pool);
afterAll(() => pool.end());

let workspaceId: string;
let owner: TestUser;
let uploader: TestUser;
let member: TestUser;
let outsider: TestUser;

async function join(role: Role): Promise<TestUser> {
  const user = await signUp(app);
  await pool.query(
    'insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)',
    [workspaceId, user.id, role],
  );
  return user;
}

beforeAll(async () => {
  owner = await signUp(app);
  const res = await owner.agent.post('/api/workspaces').send({ name: 'Team' }).expect(201);
  workspaceId = (res.body as { workspace: { id: string } }).workspace.id;
  uploader = await join('editor');
  member = await join('viewer');
  outsider = await signUp(app);
});

interface UploadOptions {
  name?: string;
  content?: string | Buffer;
  visibility?: string;
  sharedWith?: string[];
}

function upload(user: TestUser, options: UploadOptions = {}) {
  const { name = 'notes.txt', content = 'Hello', visibility = 'workspace' } = options;
  const req = user.agent
    .post(`/api/workspaces/${workspaceId}/documents`)
    .field('title', 'Notes')
    .field('visibility', visibility);
  for (const id of options.sharedWith ?? []) void req.field('sharedWith', id);
  return req.attach('file', Buffer.from(content), name);
}

async function uploadId(options: UploadOptions = {}): Promise<string> {
  const res = await upload(uploader, options).expect(201);
  return (res.body as { document: { id: string } }).document.id;
}

/** Stands in for the worker, which has its own tests. */
async function addText(id: string, content = 'Secret text'): Promise<void> {
  await pool.query('insert into document_texts (document_id, content) values ($1, $2)', [
    id,
    content,
  ]);
}

async function listedIds(user: TestUser): Promise<string[]> {
  const res = await user.agent.get(`/api/workspaces/${workspaceId}/documents`).expect(200);
  return (res.body as { documents: { id: string }[] }).documents.map((d) => d.id);
}

/** Every way to read a document. New ones belong here, so the leak tests cover them. */
async function readStatuses(user: TestUser, id: string): Promise<number[]> {
  const paths = [`/api/documents/${id}`, `/api/documents/${id}/text`, `/api/documents/${id}/file`];
  return Promise.all(paths.map(async (path) => (await user.agent.get(path)).status));
}
const ALL_VISIBLE = [200, 200, 200];
const ALL_HIDDEN = [404, 404, 404];

describe('uploading', () => {
  it('saves the document, its file and a queued job', async () => {
    const res = await upload(uploader, { content: 'Launch 🚀' }).expect(201);
    const { document } = res.body as { document: { id: string } };
    expect(document).toMatchObject({
      title: 'Notes',
      status: 'pending',
      visibility: 'workspace',
      mediaType: 'text/plain',
      byteSize: 11,
      uploadedBy: 'Test User',
      canManage: true,
    });
    const jobs = await pool.query('select kind, status from jobs where document_id = $1', [
      document.id,
    ]);
    expect(jobs.rows).toEqual([{ kind: 'ingest_document', status: 'queued' }]);
  });

  it('is allowed for editors and owners only', async () => {
    await upload(owner).expect(201);
    await upload(member).expect(403);
    await upload(outsider).expect(404);
  });

  it('goes by what the file is, not what it claims to be', async () => {
    await upload(uploader, { name: 'a.pdf', content: '%PDF-1.7 ...' }).expect(201);
    await upload(uploader, { name: 'a.pdf', content: '<script>' }).expect(415);
    await upload(uploader, { name: 'page.html', content: '<p>Hi</p>' }).expect(415);
    await upload(uploader, { name: 'none', content: 'Hi' }).expect(415);
    await upload(uploader, { content: '' }).expect(400);
  });

  it('accepts 10 MB and refuses one byte more', async () => {
    await upload(uploader, { content: Buffer.alloc(MAX_FILE_BYTES, 'a') }).expect(201);
    await upload(uploader, { content: Buffer.alloc(MAX_FILE_BYTES + 1, 'a') }).expect(413);
  });

  it('must say who can see the document, and saves nothing otherwise', async () => {
    const before = await listedIds(uploader);
    await upload(uploader, { visibility: '' }).expect(400);
    await upload(uploader, { visibility: 'restricted', sharedWith: [outsider.id] }).expect(400);
    expect(await listedIds(uploader)).toEqual(before);
  });
});

describe('who can read a document', () => {
  it('shows a workspace document to members, and nothing to outsiders', async () => {
    const id = await uploadId();
    await addText(id);
    expect(await readStatuses(member, id)).toEqual(ALL_VISIBLE);
    expect(await listedIds(member)).toContain(id);
    expect(await readStatuses(outsider, id)).toEqual(ALL_HIDDEN);
    await outsider.agent.get(`/api/workspaces/${workspaceId}/documents`).expect(404);
  });

  it('shows a restricted document only to the uploader and the chosen people', async () => {
    const id = await uploadId({ visibility: 'restricted', sharedWith: [member.id] });
    await addText(id);
    const other = await join('editor');
    for (const user of [uploader, member]) {
      expect(await readStatuses(user, id)).toEqual(ALL_VISIBLE);
      expect(await listedIds(user)).toContain(id);
    }
    for (const user of [owner, other]) {
      expect(await readStatuses(user, id)).toEqual(ALL_HIDDEN);
      expect(await listedIds(user)).not.toContain(id);
    }
  });

  it('gives a hidden document the same reply as one that does not exist', async () => {
    const id = await uploadId({ visibility: 'restricted' });
    const hidden = await owner.agent.get(`/api/documents/${id}`).expect(404);
    const missing = await owner.agent.get(`/api/documents/${randomUUID()}`).expect(404);
    expect(hidden.body).toEqual(missing.body);
  });

  it('stops at once when access is taken away', async () => {
    const id = await uploadId({ visibility: 'restricted', sharedWith: [member.id] });
    await addText(id);
    expect(await readStatuses(member, id)).toEqual(ALL_VISIBLE);
    await uploader.agent
      .put(`/api/documents/${id}/sharing`)
      .send({ visibility: 'restricted', sharedWith: [] })
      .expect(204);
    expect(await readStatuses(member, id)).toEqual(ALL_HIDDEN);
  });

  it('does not bring back old shares after a document was open to everyone', async () => {
    const id = await uploadId({ visibility: 'restricted', sharedWith: [member.id] });
    const share = (visibility: string) =>
      uploader.agent.put(`/api/documents/${id}/sharing`).send({ visibility }).expect(204);
    await share('workspace');
    await share('restricted');
    expect(await listedIds(member)).not.toContain(id);
  });

  it('shows who a document is shared with only to its uploader', async () => {
    const id = await uploadId({ visibility: 'restricted', sharedWith: [member.id] });
    const mine = await uploader.agent.get(`/api/documents/${id}`).expect(200);
    expect(mine.body).toHaveProperty('sharedWith', [member.id]);
    const theirs = await member.agent.get(`/api/documents/${id}`).expect(200);
    expect(theirs.body).not.toHaveProperty('sharedWith');
  });
});

describe('managing a document', () => {
  const attempts = (user: TestUser, id: string) =>
    Promise.all([
      user.agent.put(`/api/documents/${id}/sharing`).send({ visibility: 'workspace' }),
      user.agent.delete(`/api/documents/${id}`),
    ]).then((replies) => replies.map((r) => r.status));

  it('is refused to everyone but the uploader', async () => {
    const id = await uploadId();
    expect(await attempts(owner, id)).toEqual([403, 403]);
    expect(await attempts(member, id)).toEqual([403, 403]);
    expect(await attempts(outsider, id)).toEqual([404, 404]);
    const secret = await uploadId({ visibility: 'restricted' });
    expect(await attempts(owner, secret)).toEqual([404, 404]);
  });

  it('is refused to an uploader who is now only a viewer', async () => {
    const editor = await join('editor');
    const res = await upload(editor).expect(201);
    const { id } = (res.body as { document: { id: string } }).document;
    await pool.query(`update workspace_members set role = 'viewer' where user_id = $1`, [
      editor.id,
    ]);
    expect(await attempts(editor, id)).toEqual([403, 403]);
  });

  it('deletes the document with its file, text and job', async () => {
    const id = await uploadId();
    await addText(id);
    await uploader.agent.delete(`/api/documents/${id}`).expect(204);
    expect(await readStatuses(uploader, id)).toEqual(ALL_HIDDEN);
    const { rows } = await pool.query(
      `select (select count(*)::int from document_files where document_id = $1) as files,
              (select count(*)::int from document_texts where document_id = $1) as texts,
              (select count(*)::int from jobs where document_id = $1) as jobs`,
      [id],
    );
    expect(rows).toEqual([{ files: 0, texts: 0, jobs: 0 }]);
  });
});

describe('reading a document', () => {
  it('sends the original as a download that cannot run on our site', async () => {
    const id = await uploadId({ name: 'a.md', content: '<script>alert(1)</script>' });
    const res = await member.agent.get(`/api/documents/${id}/file`).expect(200);
    expect(res.get('Content-Disposition')).toBe('attachment; filename=Notes.md');
    expect(res.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.get('Content-Security-Policy')).toContain('sandbox');
    expect(res.text).toBe('<script>alert(1)</script>');
  });

  it('explains when the text is not ready yet', async () => {
    const id = await uploadId();
    await member.agent.get(`/api/documents/${id}/text`).expect(409);
  });
});
