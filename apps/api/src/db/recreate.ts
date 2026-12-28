import pg from 'pg';

/**
 * Drops and recreates one database. Refuses to touch anything that is not a
 * Sourcebound database on this machine.
 */
export async function recreateDatabase(connectionString: string): Promise<void> {
  const url = new URL(connectionString);
  const name = url.pathname.slice(1);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
    throw new Error(`Refusing to erase a database on ${url.hostname}`);
  }
  if (!/^sourcebound(_[a-z]+)?$/.test(name)) {
    throw new Error(`Refusing to erase a database named "${name}"`);
  }

  url.pathname = '/postgres'; // a database cannot be dropped while connected to it
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    await client.query(`drop database if exists ${name} with (force)`);
    await client.query(`create database ${name}`);
  } finally {
    await client.end();
  }
}
