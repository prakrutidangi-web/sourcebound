import pg from 'pg';
import { loadConfig } from '../src/config.ts';

/** Same server as development, but always a separate database that tests may erase. */
export function testDatabaseUrl(name = 'sourcebound_test'): string {
  const url = new URL(loadConfig().DATABASE_URL);
  url.pathname = `/${name}`;
  return url.href;
}

export function createTestPool(): pg.Pool {
  return new pg.Pool({ connectionString: testDatabaseUrl(), max: 4 });
}

/** Runs a test inside a transaction that is always undone, so tests cannot affect each other. */
export async function inRollback(
  pool: pg.Pool,
  run: (db: pg.PoolClient) => Promise<void>,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await run(client);
  } finally {
    await client.query('rollback');
    client.release();
  }
}
