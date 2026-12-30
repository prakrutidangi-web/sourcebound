import express, { type Express } from 'express';
import type pg from 'pg';
import { authRoutes } from './auth/routes.ts';
import { Sessions } from './auth/sessions.ts';
import { documentRoutes, workspaceDocumentRoutes } from './documents/routes.ts';
import { handleErrors, notFound } from './errors.ts';
import { requireSameOrigin } from './same-origin.ts';
import { searchRoutes } from './search.ts';
import { workspaceRoutes } from './workspaces/routes.ts';

export interface AppDependencies {
  pool: pg.Pool;
  aiServiceUrl: string;
  /** Send cookies over HTTPS only. Off for local development, which uses plain HTTP. */
  secureCookies: boolean;
  /**
   * How many proxies sit in front of the API. Express trusts that many
   * X-Forwarded-For entries when working out the caller's address. Too high, and
   * callers can fake their address to dodge the login limit.
   */
  trustedProxies: number;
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
export function createApp({
  pool,
  aiServiceUrl,
  secureCookies,
  trustedProxies,
}: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustedProxies);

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

  const sessions = new Sessions(pool, secureCookies);
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store'); // responses are personal, so nothing may keep copies
    next();
  });
  app.use(requireSameOrigin);
  app.use(express.json({ limit: '100kb' }));
  app.use('/api/auth', authRoutes(pool, sessions));
  app.use('/api/workspaces', workspaceDocumentRoutes(pool, sessions));
  app.use('/api/workspaces', searchRoutes(pool, sessions, aiServiceUrl));
  app.use('/api/workspaces', workspaceRoutes(pool, sessions));
  app.use('/api/documents', documentRoutes(pool, sessions));

  app.use(() => {
    throw notFound();
  });
  app.use(handleErrors);

  return app;
}
