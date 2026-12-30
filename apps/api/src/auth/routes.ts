import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { HttpError, isUniqueViolation } from '../errors.ts';
import { markLoginSucceeded, startLoginAttempt } from './login-limit.ts';
import { checkPassword, hashPassword } from './passwords.ts';
import { currentUser, type Sessions, type User } from './sessions.ts';

const email = z.string().trim().max(254).pipe(z.email('Enter a valid email address.'));

const registration = z.object({
  email,
  displayName: z.string().trim().min(1, 'Enter your name.').max(100),
  password: z
    .string()
    .min(12, 'Use at least 12 characters.')
    .max(128, 'Use at most 128 characters.'),
});

// No length rules here: "too short" would say something about the real password.
const credentials = z.object({
  email,
  password: z.string().min(1, 'Enter your password.').max(128),
});

export function authRoutes(pool: pg.Pool, sessions: Sessions): Router {
  const router = Router();

  router.post('/register', async (req, res) => {
    const input = registration.parse(req.body);
    const passwordHash = await hashPassword(input.password);
    let user: User;
    try {
      const { rows } = await pool.query<User>(
        `insert into users (email, display_name, password_hash) values ($1, $2, $3)
         returning id, email, display_name as "displayName"`,
        [input.email, input.displayName, passwordHash],
      );
      user = rows[0]!;
    } catch (error) {
      if (isUniqueViolation(error)) throw new HttpError(409, 'That email already has an account.');
      throw error;
    }
    await sessions.start(res, user.id);
    res.status(201).json({ user });
  });

  router.post('/login', async (req, res) => {
    const input = credentials.parse(req.body);
    const attemptId = await startLoginAttempt(pool, input.email, req.ip ?? '0.0.0.0');

    const { rows } = await pool.query<User & { passwordHash: string }>(
      `select id, email, display_name as "displayName", password_hash as "passwordHash"
       from users where email = $1`,
      [input.email],
    );
    const account = rows[0];
    if (!(await checkPassword(account?.passwordHash, input.password)) || !account) {
      // The same message either way, so it does not reveal which emails have accounts.
      throw new HttpError(401, 'That email and password do not match.');
    }

    await markLoginSucceeded(pool, attemptId);
    await sessions.start(res, account.id);
    const { id, displayName } = account;
    res.json({ user: { id, email: account.email, displayName } });
  });

  router.post('/logout', async (req, res) => {
    await sessions.end(req, res);
    res.status(204).end();
  });

  router.get('/me', sessions.require, (_req, res) => {
    res.json({ user: currentUser(res) });
  });

  return router;
}
