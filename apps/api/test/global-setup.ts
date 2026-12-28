import { runMigrations } from '../src/db/migrations.ts';
import { recreateDatabase } from '../src/db/recreate.ts';
import { testDatabaseUrl } from './database.ts';

/** Every test run starts from an empty database built by the real migrations. */
export default async function setup() {
  await recreateDatabase(testDatabaseUrl());
  await runMigrations(testDatabaseUrl());
}
