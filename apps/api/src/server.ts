import pg from 'pg';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 3000,
});

// Without this, losing an idle connection (a database restart, say) would crash the process.
pool.on('error', (error) => console.error('idle database connection failed', error));

const server = createApp({ pool, aiServiceUrl: config.AI_SERVICE_URL }).listen(
  config.API_PORT,
  config.API_HOST,
  (error) => {
    if (error) throw error;
    console.log(`API listening on http://${config.API_HOST}:${config.API_PORT}`);
  },
);

// Finish the requests in progress before exiting.
function shutDown() {
  server.close(() => void pool.end());
}
process.once('SIGTERM', shutDown);
process.once('SIGINT', shutDown);
