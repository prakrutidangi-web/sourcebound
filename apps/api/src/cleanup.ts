import type pg from 'pg';

/** Deletes rows that no longer affect anything: expired sessions and old login attempts. */
export async function deleteExpiredRows(pool: pg.Pool): Promise<void> {
  await pool.query('delete from sessions where expires_at < now()');
  await pool.query(`delete from login_attempts where attempted_at < now() - interval '1 day'`);
}
