import { createHash, randomBytes } from 'node:crypto';
import { parseCookie } from 'cookie';
import type { CookieOptions, Request, RequestHandler, Response } from 'express';
import type pg from 'pg';
import { HttpError } from '../errors.ts';

const SESSION_DAYS = 7;

export interface User {
  id: string;
  email: string;
  displayName: string;
}

interface Locals {
  user?: User;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest();

export class Sessions {
  readonly #pool: pg.Pool;
  readonly #secure: boolean;
  readonly #cookieName: string;

  constructor(pool: pg.Pool, secure: boolean) {
    this.#pool = pool;
    this.#secure = secure;
    // Browsers accept the __Host- prefix only over HTTPS and only from this exact
    // host, so another subdomain cannot plant a session cookie.
    this.#cookieName = secure ? '__Host-session' : 'session';
  }

  /**
   * Starts a session and sends its cookie. The token is 256 random bits, so a fast
   * hash is enough to store it. Passwords need a slow hash because people choose
   * guessable ones.
   */
  async start(res: Response, userId: string): Promise<void> {
    const token = randomBytes(32).toString('base64url');
    const { rows } = await this.#pool.query<{ expires_at: Date }>(
      `insert into sessions (token_hash, user_id, expires_at)
       values ($1, $2, now() + make_interval(days => $3)) returning expires_at`,
      [hashToken(token), userId, SESSION_DAYS],
    );
    res.cookie(this.#cookieName, token, { ...this.#cookieOptions(), expires: rows[0]?.expires_at });
  }

  /** Ends the session on the server, so a copied cookie stops working too. */
  async end(req: Request, res: Response): Promise<void> {
    const token = this.#readToken(req);
    if (token) {
      await this.#pool.query('delete from sessions where token_hash = $1', [hashToken(token)]);
    }
    res.clearCookie(this.#cookieName, this.#cookieOptions());
  }

  /** Lets only signed-in people through. The user always comes from the session. */
  readonly require: RequestHandler = async (req, res, next) => {
    const token = this.#readToken(req);
    if (token) {
      const { rows } = await this.#pool.query<User>(
        `select u.id, u.email, u.display_name as "displayName"
         from sessions s join users u on u.id = s.user_id
         where s.token_hash = $1 and s.expires_at > now()`,
        [hashToken(token)],
      );
      if (rows[0]) {
        (res.locals as Locals).user = rows[0];
        return next();
      }
    }
    throw new HttpError(401, 'Please sign in.');
  };

  #readToken(req: Request): string | undefined {
    return parseCookie(req.get('cookie') ?? '')[this.#cookieName];
  }

  #cookieOptions(): CookieOptions {
    return { httpOnly: true, secure: this.#secure, sameSite: 'lax', path: '/' };
  }
}

/** The signed-in user. Only valid after `sessions.require` has run. */
export function currentUser(res: Response): User {
  const { user } = res.locals as Locals;
  if (!user) throw new Error('currentUser() was used on a route without sessions.require');
  return user;
}
