// Erases the local development database and rebuilds it from the migrations.
import { loadConfig } from '../config.ts';
import { runMigrations } from './migrations.ts';
import { recreateDatabase } from './recreate.ts';

const { DATABASE_URL } = loadConfig();
await recreateDatabase(DATABASE_URL);
const applied = await runMigrations(DATABASE_URL);
console.log(`Database erased and rebuilt with ${applied.length} migrations.`);
