import { randomInt, randomUUID } from 'node:crypto';
import type { Express } from 'express';
import type pg from 'pg';
import request from 'supertest';
import { createApp, type AppDependencies } from '../src/app.ts';

export const PASSWORD = 'correct horse battery';

export function createTestApp(pool: pg.Pool, overrides: Partial<AppDependencies> = {}): Express {
  return createApp({
    pool,
    aiServiceUrl: 'http://127.0.0.1:1', // nothing listens here
    secureCookies: false,
    trustedProxies: 1, // lets each test pretend to come from its own address
    ...overrides,
  });
}

export const uniqueEmail = () => `${randomUUID()}@example.test`;
export const uniqueIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`;

export interface TestUser {
  id: string;
  email: string;
  /** A client that keeps cookies, like one person's browser. */
  agent: ReturnType<typeof request.agent>;
}

export async function signUp(app: Express): Promise<TestUser> {
  const agent = request.agent(app);
  const email = uniqueEmail();
  const res = await agent
    .post('/api/auth/register')
    .send({ email, displayName: 'Test User', password: PASSWORD })
    .expect(201);
  return { id: (res.body as { user: { id: string } }).user.id, email, agent };
}
