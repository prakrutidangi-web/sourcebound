import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { json } from 'node:stream/consumers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, signUp, type TestUser } from './client.ts';
import { createTestPool } from './database.ts';

// Who can find which passage is tested in apps/ai/tests/test_search.py, against the real
// queries. These tests cover what the API adds: who may ask, and what gets passed on.
const pool = createTestPool();
let fakeAi: Server;
let app: ReturnType<typeof createTestApp>;
let received: unknown[] = [];
let reply: unknown;
let user: TestUser;
let workspaceId: string;

beforeAll(async () => {
  fakeAi = createServer((req, res) => {
    void json(req).then((body) => {
      received.push(body);
      res.writeHead(reply ? 200 : 500).end(JSON.stringify(reply ?? {}));
    });
  });
  await new Promise<void>((resolve) => fakeAi.listen(0, '127.0.0.1', resolve));
  const { port } = fakeAi.address() as AddressInfo;
  app = createTestApp(pool, { aiServiceUrl: `http://127.0.0.1:${port}` });
  user = await signUp(app);
  const res = await user.agent.post('/api/workspaces').send({ name: 'Test' }).expect(201);
  workspaceId = (res.body as { workspace: { id: string } }).workspace.id;
});
beforeEach(() => {
  received = [];
  reply = { results: [] };
});
afterAll(async () => {
  fakeAi.close();
  await pool.end();
});

const search = (who: TestUser, body: object) =>
  who.agent.post(`/api/workspaces/${workspaceId}/search`).send(body);

describe('POST /api/workspaces/:id/search', () => {
  it('returns passages from the AI service', async () => {
    const passage = { id: 1, title: 'Handbook', content: 'Text', page: 2 };
    reply = { results: [{ ...passage, document_id: 'd', start_char: 5, end_char: 9 }] };
    const res = await search(user, { question: ' leave ' }).expect(200);
    expect(res.body).toEqual({ results: [{ ...passage, documentId: 'd', start: 5, end: 9 }] });
  });

  it('searches as the signed-in person, whatever the request claims', async () => {
    const claims = { user_id: 'someone-else', userId: 'someone-else', workspace_id: 'other' };
    await search(user, { question: 'leave', ...claims }).expect(200);
    expect(received).toEqual([{ user_id: user.id, workspace_id: workspaceId, question: 'leave' }]);
  });

  it('gives outsiders a 404 without searching', async () => {
    await search(await signUp(app), { question: 'leave' }).expect(404);
    expect(received).toEqual([]);
  });

  it('rejects an empty or very long question', async () => {
    await search(user, { question: '  ' }).expect(400);
    await search(user, { question: 'x'.repeat(2001) }).expect(400);
    expect(received).toEqual([]);
  });

  it('explains when search is down, without internal details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    reply = undefined;
    const res = await search(user, { question: 'leave' }).expect(503);
    expect((res.body as { error: string }).error).toMatch(/not available/);
    log.mockRestore();
  });
});
