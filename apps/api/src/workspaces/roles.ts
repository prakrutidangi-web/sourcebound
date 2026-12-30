import type { RequestHandler, Response } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { currentUser } from '../auth/sessions.ts';
import { HttpError, notFound } from '../errors.ts';

/** Weakest first. Each role can do everything the roles before it can. */
export const ROLES = ['viewer', 'editor', 'owner'] as const;
export type Role = (typeof ROLES)[number];
export const roleSchema = z.enum(ROLES);

interface Locals {
  role?: Role;
}

/** Saves the caller's role for the route handler to read with `currentRole`. */
export function setCurrentRole(res: Response, role: Role): void {
  (res.locals as Locals).role = role;
}

export function currentRole(res: Response): Role {
  const { role } = res.locals as Locals;
  if (!role) throw new Error('currentRole() was used on a route without requireRole');
  return role;
}

/**
 * Lets a request through only if the signed-in user has at least `minimum` role in
 * the workspace named in the URL.
 *
 *   router.post('/:workspaceId/members', requireRole(pool, 'owner'), handler)
 *
 * - Not a member:            404, exactly as if the workspace did not exist
 * - Member, role too weak:   403
 * - Role strong enough:      call setCurrentRole(res, role), then next()
 */
export function requireRole(pool: pg.Pool, minimum: Role): RequestHandler {
  return async (req, res, next) => {
    const { rows } = await pool.query<{ role: Role }>(
      'select role from workspace_members where workspace_id = $1 and user_id = $2',
      [req.params.workspaceId, currentUser(res).id],
    );
    const role = rows[0]?.role;
    if (!role) throw notFound();

    if (ROLES.indexOf(role) < ROLES.indexOf(minimum)) {
      throw new HttpError(403, `You need the ${minimum} role to do this.`);
    }

    setCurrentRole(res, role);
    next();
  };
}
