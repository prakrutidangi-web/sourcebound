import { loadConfig } from '../config.ts';
import { runMigrations } from './migrations.ts';

const applied = await runMigrations(loadConfig().DATABASE_URL);
console.log(applied.length > 0 ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
