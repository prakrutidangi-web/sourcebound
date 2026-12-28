import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

/** <repo>/db/migrations. The relative path is the same from src/db and dist/db. */
export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../../../db/migrations');

// Any fixed number works, as long as every migration runner uses the same one.
const LOCK_ID = 727_001;

/**
 * Applies every .sql file that has not run yet, in filename order, and returns
 * the names of the ones it applied.
 *
 * - Each file runs in a transaction with its history row: both save, or neither.
 * - An advisory lock makes a second runner wait instead of racing the first.
 * - A checksum catches files edited after they ran, which would otherwise leave
 *   two databases silently different.
 */
export async function runMigrations(
  connectionString: string,
  directory = MIGRATIONS_DIR,
): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`
      create table if not exists schema_migrations (
        name       text primary key,
        checksum   text not null,
        applied_at timestamptz not null default now()
      )`);
    const { rows } = await client.query<{ name: string; checksum: string }>(
      'select name, checksum from schema_migrations',
    );
    const history = new Map(rows.map((row) => [row.name, row.checksum]));

    const files = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
    const applied: string[] = [];
    for (const name of files) {
      const sql = await readFile(path.join(directory, name), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const previous = history.get(name);
      if (previous === checksum) continue;
      if (previous !== undefined) {
        throw new Error(
          `${name} changed after it was applied. Add a new migration instead, or run ` +
            '"npm run db:reset" if this is a development database you can erase.',
        );
      }
      try {
        await client.query('begin');
        await client.query(sql);
        await client.query('insert into schema_migrations (name, checksum) values ($1, $2)', [
          name,
          checksum,
        ]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw new Error(`Migration ${name} failed`, { cause: error });
      }
      applied.push(name);
    }
    return applied;
  } finally {
    await client.end(); // closing the connection also releases the lock
  }
}
