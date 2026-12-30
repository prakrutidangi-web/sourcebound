import type { RequestHandler } from 'express';
import { HttpError } from './errors.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Stops other websites from making a signed-in browser change something (CSRF).
 *
 * Browsers attach these headers themselves and page scripts cannot fake them.
 * Requests with neither header do not come from a modern browser, so there are no
 * browser cookies to abuse.
 */
export const requireSameOrigin: RequestHandler = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();

  const fetchSite = req.get('sec-fetch-site');
  const origin = req.get('origin');
  const allowed = fetchSite
    ? fetchSite === 'same-origin'
    : !origin || (URL.canParse(origin) && new URL(origin).host === req.get('host'));

  if (!allowed) throw new HttpError(403, 'Requests from other websites are not allowed.');
  next();
};
