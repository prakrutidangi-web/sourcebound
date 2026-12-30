import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { createTestApp } from './client.ts';
import { createTestPool } from './database.ts';

const pool = createTestPool();
let aiStatus = 200;
let fakeAi: Server;
let aiServiceUrl: string;

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); // failures below are expected
  fakeAi = createServer((_req, res) => res.writeHead(aiStatus).end());
  await new Promise<void>((resolve) => fakeAi.listen(0, '127.0.0.1', resolve));
  aiServiceUrl = `http://127.0.0.1:${(fakeAi.address() as AddressInfo).port}`;
});
afterEach(() => {
  aiStatus = 200;
});
afterAll(async () => {
  fakeAi.close();
  await pool.end();
});

describe('GET /api/health', () => {
  it('reports ok when the database and AI service respond', async () => {
    const res = await request(createTestApp(pool, { aiServiceUrl })).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', checks: { database: 'ok', ai: 'ok' } });
  });

  it('returns 503 and names the part that is down', async () => {
    aiStatus = 500;
    const res = await request(createTestApp(pool, { aiServiceUrl })).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'degraded',
      checks: { database: 'ok', ai: 'unavailable' },
    });
  });
});

describe('loadConfig', () => {
  it('names a bad setting without printing its value', () => {
    const load = () => loadConfig({ DATABASE_URL: 'hunter2' });
    expect(load).toThrow('DATABASE_URL');
    expect(load).not.toThrow('hunter2');
  });
});
