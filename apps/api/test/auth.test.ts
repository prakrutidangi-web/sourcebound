import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { LIMITS } from '../src/auth/login-limit.ts';
import { deleteExpiredRows } from '../src/cleanup.ts';
import { createTestApp, PASSWORD, signUp, uniqueEmail, uniqueIp } from './client.ts';
import { createTestPool } from './database.ts';

const pool = createTestPool();
const app = createTestApp(pool);
afterAll(() => pool.end());

function logIn(email: string, password: string, ip = uniqueIp()) {
  return request(app).post('/api/auth/login').set('X-Forwarded-For', ip).send({ email, password });
}

/** The "name=value" part of the first cookie a response sets. */
function cookieFrom(res: request.Response): string {
  const header = res.get('Set-Cookie')?.[0];
  if (!header) throw new Error('no cookie was set');
  return header.split(';')[0]!;
}

const me = (cookie: string) => request(app).get('/api/auth/me').set('Cookie', cookie);

describe('signing up', () => {
  it('creates the account, signs in, and stores only an Argon2id hash', async () => {
    const user = await signUp(app);
    const res = await user.agent.get('/api/auth/me').expect(200);
    expect(res.body).toEqual({
      user: { id: user.id, email: user.email, displayName: 'Test User' },
    });

    const { rows } = await pool.query<{ password_hash: string }>(
      'select password_hash from users where id = $1',
      [user.id],
    );
    expect(rows[0]?.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('rejects an email that is taken, whatever its capitalisation', async () => {
    const { email } = await signUp(app);
    await request(app)
      .post('/api/auth/register')
      .send({ email: email.toUpperCase(), displayName: 'Copy', password: PASSWORD })
      .expect(409);
  });

  it('says which fields are wrong', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'nope', displayName: ' ', password: 'short' })
      .expect(400);
    expect(Object.keys((res.body as { fields: object }).fields).sort()).toEqual([
      'displayName',
      'email',
      'password',
    ]);
  });
});

describe('signing in', () => {
  it('gives the same reply for a wrong password and an unknown email', async () => {
    const { email } = await signUp(app);
    const wrongPassword = await logIn(email, 'not the password').expect(401);
    const unknownEmail = await logIn(uniqueEmail(), PASSWORD).expect(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
  });

  it('stops guessing after too many failures, even with the right password', async () => {
    const { email } = await signUp(app);
    const ip = uniqueIp();
    for (let i = 0; i < LIMITS.emailAndIp; i++) await logIn(email, 'wrong', ip).expect(401);
    await logIn(email, PASSWORD, ip).expect(429);
    // The account's owner, at another address, is not locked out.
    await logIn(email, PASSWORD).expect(200);
  });

  it('cannot be dodged by sending all the guesses at once', async () => {
    const { email } = await signUp(app);
    const ip = uniqueIp();
    const replies = await Promise.all(Array.from({ length: 20 }, () => logIn(email, 'wrong', ip)));
    const checked = replies.filter((r) => r.status === 401).length;
    expect(checked).toBeLessThanOrEqual(LIMITS.emailAndIp);
    expect(replies.every((r) => r.status === 401 || r.status === 429)).toBe(true);
  });

  it('limits one address that tries many different emails', async () => {
    const ip = uniqueIp();
    const replies = await Promise.all(
      Array.from({ length: LIMITS.ip + 5 }, () => logIn(uniqueEmail(), 'wrong', ip)),
    );
    expect(replies.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(5);
  });
});

describe('sessions', () => {
  it('uses a cookie that scripts and other sites cannot use', async () => {
    const { email } = await signUp(app);
    const res = await logIn(email, PASSWORD).expect(200);
    const cookie = res.get('Set-Cookie')?.[0];
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');

    const overHttps = await request(createTestApp(pool, { secureCookies: true }))
      .post('/api/auth/login')
      .set('X-Forwarded-For', uniqueIp())
      .send({ email, password: PASSWORD })
      .expect(200);
    expect(overHttps.get('Set-Cookie')?.[0]).toMatch(/^__Host-session=.*; Secure/);
  });

  it('stores a hash of the token, and the hash does not work as a token', async () => {
    const { id, email } = await signUp(app);
    const cookie = cookieFrom(await logIn(email, PASSWORD));
    const token = cookie.slice('session='.length);
    const hash = createHash('sha256').update(token).digest();

    const stored = await pool.query(
      'select 1 from sessions where token_hash = $1 and user_id = $2',
      [hash, id],
    );
    expect(stored.rowCount).toBe(1);
    await me(`session=${hash.toString('base64url')}`).expect(401);
    await me(`session=${hash.toString('hex')}`).expect(401);
  });

  it('signing out ends the session on the server, so a copied cookie stops working', async () => {
    const { email } = await signUp(app);
    const cookie = cookieFrom(await logIn(email, PASSWORD));
    await me(cookie).expect(200);
    await request(app).post('/api/auth/logout').set('Cookie', cookie).expect(204);
    await me(cookie).expect(401);
  });

  it('rejects an expired session, and cleanup deletes it', async () => {
    const { id, email } = await signUp(app);
    const cookie = cookieFrom(await logIn(email, PASSWORD));
    await pool.query(
      `update sessions set created_at = now() - interval '8 days',
                           expires_at = now() - interval '1 day' where user_id = $1`,
      [id],
    );
    await me(cookie).expect(401);
    await deleteExpiredRows(pool);
    const left = await pool.query('select 1 from sessions where user_id = $1', [id]);
    expect(left.rowCount).toBe(0);
  });

  it('ignores user IDs sent by the browser', async () => {
    const victim = await signUp(app);
    const attacker = await signUp(app);
    const res = await attacker.agent
      .get('/api/auth/me')
      .query({ userId: victim.id })
      .set('X-User-Id', victim.id)
      .expect(200);
    expect((res.body as { user: { id: string } }).user.id).toBe(attacker.id);

    await attacker.agent
      .post('/api/workspaces')
      .send({ name: 'Mine', userId: victim.id })
      .expect(201);
    const list = await victim.agent.get('/api/workspaces').expect(200);
    expect(list.body).toEqual({ workspaces: [] });
  });
});

describe('requests from other websites', () => {
  const send = (headers: Record<string, string>) =>
    request(app).post('/api/auth/logout').set(headers);

  it('refuses them', async () => {
    await send({ 'Sec-Fetch-Site': 'cross-site' }).expect(403);
    await send({ 'Sec-Fetch-Site': 'same-site' }).expect(403);
    await send({ Origin: 'https://evil.example', Host: 'app.example' }).expect(403);
    await send({ Origin: 'null', Host: 'app.example' }).expect(403);
  });

  it('allows our own pages', async () => {
    await send({ 'Sec-Fetch-Site': 'same-origin' }).expect(204);
    await send({ Origin: 'https://app.example', Host: 'app.example' }).expect(204);
  });
});

describe('unreadable requests', () => {
  it('returns 400 for broken JSON and 404 for unknown routes, as JSON', async () => {
    const broken = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":')
      .expect(400);
    expect(broken.body).toEqual({ error: 'The request body could not be read.' });
    await request(app).post('/api/auth/login').expect(400); // no body at all
    await request(app).get('/api/nope').expect(404, { error: 'Not found' });
  });
});
