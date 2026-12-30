import type pg from 'pg';
import { HttpError } from '../errors.ts';

export const WINDOW_MINUTES = 15;

// Failed attempts allowed per window. Limiting an email from every address would let
// a stranger lock its owner out, so that limit is much higher than the first one.
export const LIMITS = { emailAndIp: 5, ip: 30, email: 100 };

/**
 * Records a login attempt and returns its ID, or throws 429 when there are too many.
 *
 * The attempt is saved as failed BEFORE counting. If we counted first, a hundred
 * simultaneous guesses would all see "no failures yet" and all get through.
 */
export async function startLoginAttempt(pool: pg.Pool, email: string, ip: string): Promise<string> {
  const inserted = await pool.query<{ id: string }>(
    'insert into login_attempts (email, ip, succeeded) values ($1, $2, false) returning id',
    [email, ip],
  );
  const id = inserted.rows[0]!.id;

  // The email and ip conditions are separate so that each can use its own index.
  const { rows } = await pool.query<{ blocked: boolean }>(
    `select count(*) filter (where email = $1 and ip = $2) > $4
         or count(*) filter (where ip = $2) > $5
         or count(*) filter (where email = $1) > $6 as blocked
     from login_attempts
     where (email = $1 or ip = $2)
       and not succeeded
       and attempted_at > now() - make_interval(mins => $3)`,
    [email, ip, WINDOW_MINUTES, LIMITS.emailAndIp, LIMITS.ip, LIMITS.email],
  );
  if (rows[0]!.blocked) {
    // Forget refused attempts. Otherwise retrying while blocked would extend the block.
    await pool.query('delete from login_attempts where id = $1', [id]);
    throw new HttpError(429, `Too many attempts. Try again in ${WINDOW_MINUTES} minutes.`);
  }
  return id;
}

export async function markLoginSucceeded(pool: pg.Pool, attemptId: string): Promise<void> {
  await pool.query('update login_attempts set succeeded = true where id = $1', [attemptId]);
}
