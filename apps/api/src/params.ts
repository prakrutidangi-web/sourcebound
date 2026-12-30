import type { Router } from 'express';
import { z } from 'zod';
import { notFound } from './errors.ts';

/** Answers 404 for malformed IDs. They cannot match anything, and PostgreSQL would reject them. */
export function requireUuidParams(router: Router, ...names: string[]): void {
  for (const name of names) {
    router.param(name, (_req, _res, next, value) =>
      next(z.uuid().safeParse(value).success ? undefined : notFound()),
    );
  }
}
