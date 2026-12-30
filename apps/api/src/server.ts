import pg from 'pg';
import { createApp } from './app.ts';
import { deleteExpiredRows } from './cleanup.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 3000,
});

// Without this, losing an idle connection (a database restart, say) would crash the process.
pool.on('error', (error) => console.error('idle database connection failed', error));

const app = createApp({
  pool,
  aiServiceUrl: config.AI_SERVICE_URL,
  secureCookies: config.COOKIE_SECURE,
  trustedProxies: config.TRUSTED_PROXIES,
});
const server = app.listen(config.API_PORT, config.API_HOST, (error) => {
  if (error) throw error;
  console.log(`API listening on http://${config.API_HOST}:${config.API_PORT}`);
});

const cleanup = setInterval(
  () => {
    deleteExpiredRows(pool).catch((error: unknown) => console.error('cleanup failed', error));
  },
  60 * 60 * 1000,
);

// Finish the requests in progress before exiting.
function shutDown() {
  clearInterval(cleanup);
  server.close(() => void pool.end());
}
process.once('SIGTERM', shutDown);
process.once('SIGINT', shutDown);
