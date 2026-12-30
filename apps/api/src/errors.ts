import type { ErrorRequestHandler } from 'express';
import { z } from 'zod';

/** An error whose message is safe to show to the person using the app. */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const notFound = (message = 'Not found') => new HttpError(404, message);

/** PostgreSQL's code for "a row with this unique value already exists". */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === '23505';
}

/** Turns every thrown error into JSON. Express knows it by its four parameters. */
export const handleErrors: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);

  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
  } else if (error instanceof z.ZodError) {
    const fields = Object.fromEntries(error.issues.map((i) => [i.path.join('.'), i.message]));
    res.status(400).json({ error: 'Please check the highlighted fields.', fields });
  } else if (isBodyError(error)) {
    res.status(error.status).json({ error: 'The request body could not be read.' });
  } else {
    // Unexpected: the details go to our logs, never to the browser.
    console.error('unexpected error', error);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
};

/** express.json() throws these for malformed or oversized bodies. */
function isBodyError(error: unknown): error is { status: number } {
  return (
    error instanceof Error &&
    'type' in error &&
    'status' in error &&
    typeof error.status === 'number' &&
    error.status >= 400 &&
    error.status < 500
  );
}
