import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import type { Role } from '../src/workspaces/roles.ts';
import { createTestApp, signUp, uniqueEmail, type TestUser } from './client.ts';
import { createTestPool } from './database.ts';

const pool = createTestPool();
const app = createTestApp(pool);
afterAll(() => pool.end());

async function createWorkspace(owner: TestUser): Promise<string> {
  const res = await owner.agent.post('/api/workspaces').send({ name: 'Team' }).expect(201);
  return (res.body as { workspace: { id: string } }).workspace.id;
}

/** Added directly in the database, so these tests do not depend on the invite route. */
async function join(workspaceId: string, role: Role): Promise<TestUser> {
  const user = await signUp(app);
  await pool.query(
    'insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)',
    [workspaceId, user.id, role],
  );
  return user;
}

async function rolesIn(workspaceId: string): Promise<Record<string, Role>> {
  const { rows } = await pool.query<{ user_id: string; role: Role }>(
    'select user_id, role from workspace_members where workspace_id = $1',
    [workspaceId],
  );
  return Object.fromEntries(rows.map((r) => [r.user_id, r.role]));
}

describe('creating and listing workspaces', () => {
  it('makes the creator the owner, and lists only your own workspaces', async () => {
    const [ana, ben] = [await signUp(app), await signUp(app)];
    const id = await createWorkspace(ana);
    const mine = await ana.agent.get('/api/workspaces').expect(200);
    expect(mine.body).toEqual({
      workspaces: [{ id, name: 'Team', role: 'owner', memberCount: 1 }],
    });
    const theirs = await ben.agent.get('/api/workspaces').expect(200);
    expect(theirs.body).toEqual({ workspaces: [] });
  });

  it('requires signing in', async () => {
    await request(app).get('/api/workspaces').expect(401);
    await request(app).post('/api/workspaces').send({ name: 'X' }).expect(401);
    await request(app).get(`/api/workspaces/${randomUUID()}`).expect(401);
  });

  it('returns 404 for a malformed ID instead of a database error', async () => {
    const ana = await signUp(app);
    await ana.agent.get('/api/workspaces/not-an-id').expect(404);
  });
});

describe('requireRole', () => {
  it('lets every member read, and reports their own role', async () => {
    const owner = await signUp(app);
    const id = await createWorkspace(owner);
    const viewer = await join(id, 'viewer');
    const res = await viewer.agent.get(`/api/workspaces/${id}`).expect(200);
    expect(res.body).toEqual({ workspace: { id, name: 'Team', role: 'viewer' } });
    await viewer.agent.get(`/api/workspaces/${id}/members`).expect(200);
  });

  it('gives an outsider the same reply as for a workspace that does not exist', async () => {
    const id = await createWorkspace(await signUp(app));
    const outsider = await signUp(app);
    await createWorkspace(outsider); // being an owner somewhere else must not help
    const real = await outsider.agent.get(`/api/workspaces/${id}`).expect(404);
    const imaginary = await outsider.agent.get(`/api/workspaces/${randomUUID()}`).expect(404);
    expect(real.body).toEqual(imaginary.body);
    await outsider.agent
      .post(`/api/workspaces/${id}/members`)
      .send({ email: outsider.email, role: 'owner' })
      .expect(404);
  });

  it('gives viewers and editors 403 on owner-only actions', async () => {
    const owner = await signUp(app);
    const id = await createWorkspace(owner);
    for (const role of ['viewer', 'editor'] as const) {
      const member = await join(id, role);
      await member.agent.get(`/api/workspaces/${id}`).expect(200);
      const url = `/api/workspaces/${id}/members`;
      await member.agent.post(url).send({ email: uniqueEmail(), role: 'viewer' }).expect(403);
      await member.agent.patch(`${url}/${member.id}`).send({ role: 'owner' }).expect(403);
      await member.agent.delete(`${url}/${owner.id}`).expect(403);
      expect((await rolesIn(id))[member.id]).toBe(role);
    }
  });

  it('uses the role in this workspace, not one from another', async () => {
    const id = await createWorkspace(await signUp(app));
    const member = await join(id, 'viewer');
    await createWorkspace(member);
    await member.agent.get(`/api/workspaces/${id}`).expect(200);
    await member.agent
      .post(`/api/workspaces/${id}/members`)
      .send({ email: uniqueEmail(), role: 'viewer' })
      .expect(403);
  });

  it('notices a role change or removal on the very next request', async () => {
    const owner = await signUp(app);
    const id = await createWorkspace(owner);
    const member = await join(id, 'owner');
    const url = `/api/workspaces/${id}/members`;
    await member.agent.patch(`${url}/${member.id}`).send({ role: 'viewer' }).expect(204);
    await member.agent.patch(`${url}/${member.id}`).send({ role: 'owner' }).expect(403);
    await owner.agent.delete(`${url}/${member.id}`).expect(204);
    await member.agent.get(`/api/workspaces/${id}`).expect(404);
  });
});

describe('managing members', () => {
  it('adds an existing account, and explains why others cannot be added', async () => {
    const owner = await signUp(app);
    const id = await createWorkspace(owner);
    const ben = await signUp(app);
    const add = (email: string) =>
      owner.agent.post(`/api/workspaces/${id}/members`).send({ email, role: 'editor' });
    await add(ben.email).expect(201);
    await add(ben.email).expect(409);
    await add(uniqueEmail()).expect(404);
    expect((await rolesIn(id))[ben.id]).toBe('editor');
  });

  it('lets a member leave, but not remove others', async () => {
    const id = await createWorkspace(await signUp(app));
    const [viewer, other] = [await join(id, 'viewer'), await join(id, 'viewer')];
    await viewer.agent.delete(`/api/workspaces/${id}/members/${other.id}`).expect(403);
    await viewer.agent.delete(`/api/workspaces/${id}/members/${viewer.id}`).expect(204);
    expect(Object.keys(await rolesIn(id))).not.toContain(viewer.id);
  });

  it('never leaves a workspace without an owner', async () => {
    const owner = await signUp(app);
    const id = await createWorkspace(owner);
    const url = `/api/workspaces/${id}/members/${owner.id}`;
    await owner.agent.patch(url).send({ role: 'viewer' }).expect(409);
    await owner.agent.delete(url).expect(409);
    expect((await rolesIn(id))[owner.id]).toBe('owner');
  });

  it('keeps one owner even when two owners leave at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      const ana = await signUp(app);
      const id = await createWorkspace(ana);
      const ben = await join(id, 'owner');
      const replies = await Promise.all(
        [ana, ben].map((u) => u.agent.delete(`/api/workspaces/${id}/members/${u.id}`)),
      );
      expect(replies.map((r) => r.status).sort()).toEqual([204, 409]);
      expect(Object.values(await rolesIn(id))).toEqual(['owner']);
    }
  });
});
