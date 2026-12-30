import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { currentUser, type Sessions } from './auth/sessions.ts';
import { HttpError } from './errors.ts';
import { requireUuidParams } from './params.ts';
import { requireRole } from './workspaces/roles.ts';

const searchInput = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Enter a question or some words.')
    .max(2000, 'Use at most 2,000 characters.')
    // PostgreSQL cannot store or compare this character.
    .refine((text) => !text.includes('\0'), 'Remove the unusual characters.'),
});

const searchReply = z.object({
  results: z.array(
    z
      .object({
        id: z.number(),
        document_id: z.string(),
        title: z.string(),
        start_char: z.number(),
        end_char: z.number(),
        content: z.string(),
        page: z.number().nullable(),
      })
      .transform(({ document_id, start_char, end_char, ...rest }) => ({
        ...rest,
        documentId: document_id,
        start: start_char,
        end: end_char,
      })),
  ),
});

/** /api/workspaces/:workspaceId/search */
export function searchRoutes(pool: pg.Pool, sessions: Sessions, aiServiceUrl: string): Router {
  const router = Router();
  requireUuidParams(router, 'workspaceId');

  // POST, so questions stay out of browser history and server logs.
  router.post(
    '/:workspaceId/search',
    sessions.require,
    requireRole(pool, 'viewer'),
    async (req, res) => {
      const { question } = searchInput.parse(req.body);
      let reply: z.infer<typeof searchReply>;
      try {
        const response = await fetch(new URL('/search', aiServiceUrl), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user_id: currentUser(res).id, // from the session, never from the request
            workspace_id: req.params.workspaceId,
            question,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error(`AI service returned ${response.status}`);
        reply = searchReply.parse(await response.json());
      } catch (error) {
        console.error('search failed', error);
        throw new HttpError(503, 'Search is not available right now. Please try again.');
      }
      res.json(reply);
    },
  );

  return router;
}
