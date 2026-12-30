import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { currentUser, type Sessions } from '../auth/sessions.ts';
import { HttpError, isUniqueViolation, notFound } from '../errors.ts';
import { withTransaction } from '../db/transaction.ts';
import { currentRole, requireRole, roleSchema, type Role } from './roles.ts';

const workspaceInput = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(100, 'Use at most 100 characters.'),
});
const newMember = z.object({
  email: z.string().trim().max(254).pipe(z.email('Enter a valid email address.')),
  role: roleSchema,
});
const roleChange = z.object({ role: roleSchema });

const isUuid = (value: unknown) => z.uuid().safeParse(value).success;

export function workspaceRoutes(pool: pg.Pool, sessions: Sessions): Router {
  const router = Router();
  router.use(sessions.require);

  // A malformed ID cannot match anything. Stop here, before PostgreSQL rejects it.
  for (const name of ['workspaceId', 'userId']) {
    router.param(name, (_req, _res, next, value) => next(isUuid(value) ? undefined : notFound()));
  }

  router.get('/', async (_req, res) => {
    const { rows } = await pool.query(
      `select w.id, w.name, m.role,
              (select count(*)::int from workspace_members c where c.workspace_id = w.id)
                as "memberCount"
       from workspace_members m join workspaces w on w.id = m.workspace_id
       where m.user_id = $1
       order by w.name, w.id`,
      [currentUser(res).id],
    );
    res.json({ workspaces: rows });
  });

  // Whoever creates a workspace becomes its owner.
  router.post('/', async (req, res) => {
    const { name } = workspaceInput.parse(req.body);
    const workspace = await withTransaction(pool, async (db) => {
      const { rows } = await db.query<{ id: string; name: string }>(
        'insert into workspaces (name) values ($1) returning id, name',
        [name],
      );
      await db.query(
        `insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')`,
        [rows[0]!.id, currentUser(res).id],
      );
      return rows[0]!;
    });
    res.status(201).json({ workspace: { ...workspace, role: 'owner', memberCount: 1 } });
  });

  router.get('/:workspaceId', requireRole(pool, 'viewer'), async (req, res) => {
    const { rows } = await pool.query<{ id: string; name: string }>(
      'select id, name from workspaces where id = $1',
      [req.params.workspaceId],
    );
    if (!rows[0]) throw notFound();
    res.json({ workspace: { ...rows[0], role: currentRole(res) } });
  });

  router.get('/:workspaceId/members', requireRole(pool, 'viewer'), async (req, res) => {
    const { rows } = await pool.query(
      `select u.id, u.email, u.display_name as "displayName", m.role
       from workspace_members m join users u on u.id = m.user_id
       where m.workspace_id = $1
       order by m.role, u.display_name, u.id`, // the enum lists owner first
      [req.params.workspaceId],
    );
    res.json({ members: rows });
  });

  router.post('/:workspaceId/members', requireRole(pool, 'owner'), async (req, res) => {
    const input = newMember.parse(req.body);
    const { rows } = await pool.query<{ id: string; email: string; displayName: string }>(
      'select id, email, display_name as "displayName" from users where email = $1',
      [input.email],
    );
    const user = rows[0];
    if (!user) throw notFound('No account uses that email. Ask them to sign up first.');
    try {
      await pool.query(
        'insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)',
        [req.params.workspaceId, user.id, input.role],
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new HttpError(409, 'They are already a member.');
      throw error;
    }
    res.status(201).json({ member: { ...user, role: input.role } });
  });

  router.patch('/:workspaceId/members/:userId', requireRole(pool, 'owner'), async (req, res) => {
    const { role } = roleChange.parse(req.body);
    const { workspaceId, userId } = req.params as { workspaceId: string; userId: string };
    await changeMembers(pool, workspaceId, (db) =>
      db.query('update workspace_members set role = $3 where workspace_id = $1 and user_id = $2', [
        workspaceId,
        userId,
        role,
      ]),
    );
    res.status(204).end();
  });

  // Owners can remove anyone. Everyone else can only remove themselves.
  router.delete('/:workspaceId/members/:userId', requireRole(pool, 'viewer'), async (req, res) => {
    const { workspaceId, userId } = req.params as { workspaceId: string; userId: string };
    const callerRole: Role = currentRole(res);
    if (callerRole !== 'owner' && userId !== currentUser(res).id) {
      throw new HttpError(403, 'Only an owner can remove other people.');
    }
    await changeMembers(pool, workspaceId, (db) =>
      db.query('delete from workspace_members where workspace_id = $1 and user_id = $2', [
        workspaceId,
        userId,
      ]),
    );
    res.status(204).end();
  });

  return router;
}

/**
 * Applies a change to one member, then undoes it if no owner is left.
 *
 * Locking the workspace row makes changes to the same workspace take turns. Without
 * it, two owners could step down at the same moment, each seeing the other as the
 * remaining owner.
 */
async function changeMembers(
  pool: pg.Pool,
  workspaceId: string,
  change: (db: pg.PoolClient) => Promise<pg.QueryResult>,
): Promise<void> {
  await withTransaction(pool, async (db) => {
    await db.query('select 1 from workspaces where id = $1 for update', [workspaceId]);
    const { rowCount } = await change(db);
    if (rowCount === 0) throw notFound('That person is not a member.');
    const owners = await db.query(
      `select 1 from workspace_members where workspace_id = $1 and role = 'owner' limit 1`,
      [workspaceId],
    );
    if (owners.rowCount === 0) {
      throw new HttpError(
        409,
        'A workspace needs at least one owner. Make someone else an owner first.',
      );
    }
  });
}
