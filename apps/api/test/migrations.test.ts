import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/db/migrations.ts';
import { recreateDatabase } from '../src/db/recreate.ts';
import { testDatabaseUrl } from './database.ts';

const url = testDatabaseUrl('sourcebound_migrationtest');
let directory: string;

beforeEach(async () => {
  await recreateDatabase(url);
  directory = await mkdtemp(path.join(tmpdir(), 'sourcebound-'));
});
afterEach(() => rm(directory, { recursive: true }));

const write = (name: string, sql: string) => writeFile(path.join(directory, name), sql);

async function tableExists(name: string): Promise<boolean> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ found: boolean }>(
      'select to_regclass($1) is not null as found',
      [name],
    );
    return rows[0]?.found ?? false;
  } finally {
    await client.end();
  }
}

describe('runMigrations', () => {
  it('applies files in order, and only once', async () => {
    await write('0002_b.sql', 'alter table a add column b int;');
    await write('0001_a.sql', 'create table a (id int);');
    expect(await runMigrations(url, directory)).toEqual(['0001_a.sql', '0002_b.sql']);
    expect(await runMigrations(url, directory)).toEqual([]);
  });

  it('refuses to continue if an applied file was edited', async () => {
    await write('0001_a.sql', 'create table a (id int);');
    await runMigrations(url, directory);
    await write('0001_a.sql', 'create table a (id bigint);');
    await expect(runMigrations(url, directory)).rejects.toThrow('changed after it was applied');
  });

  it('undoes the whole file when one statement fails', async () => {
    await write('0001_a.sql', 'create table a (id int); select * from missing_table;');
    await expect(runMigrations(url, directory)).rejects.toThrow('0001_a.sql failed');
    expect(await tableExists('a')).toBe(false);
  });

  it('is safe when two runners start at the same time', async () => {
    await write('0001_a.sql', 'create table a (id int);');
    const results = await Promise.all([
      runMigrations(url, directory),
      runMigrations(url, directory),
    ]);
    expect(results.flat()).toEqual(['0001_a.sql']);
  });
});

describe('recreateDatabase', () => {
  it('refuses remote servers and unrelated databases', async () => {
    await expect(recreateDatabase('postgres://u@db.example.test/sourcebound')).rejects.toThrow(
      'Refusing',
    );
    await expect(recreateDatabase('postgres://u@127.0.0.1:5440/other')).rejects.toThrow('Refusing');
  });
});
