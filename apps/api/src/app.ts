import express, { type Express } from 'express';
import type pg from 'pg';

export interface AppDependencies {
  pool: pg.Pool;
  aiServiceUrl: string;
}

type CheckResult = 'ok' | 'unavailable';

async function check(name: string, probe: () => Promise<unknown>): Promise<CheckResult> {
  try {
    await probe();
    return 'ok';
  } catch (error) {
    // The reason goes to our logs. The caller only learns that it is down.
    console.error(`health check failed: ${name}`, error);
    return 'unavailable';
  }
}

/** Builds the app without starting it, so tests can pass in their own database. */
export function createApp({ pool, aiServiceUrl }: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');

  // "Is this process running?" Used by Docker.
  app.get('/api/live', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // "Can it do its job?" Checks the services it depends on.
  app.get('/api/health', async (_req, res) => {
    const [database, ai] = await Promise.all([
      check('database', () => pool.query('select 1')),
      check('ai', async () => {
        const response = await fetch(new URL('/health', aiServiceUrl), {
          signal: AbortSignal.timeout(2000),
        });
        if (!response.ok) throw new Error(`AI service returned ${response.status}`);
      }),
    ]);
    const healthy = database === 'ok' && ai === 'ok';
    res
      .status(healthy ? 200 : 503)
      .json({ status: healthy ? 'ok' : 'degraded', checks: { database, ai } });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  return app;
}
