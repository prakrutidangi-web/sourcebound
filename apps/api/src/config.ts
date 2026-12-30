import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  AI_SERVICE_URL: z.url({ protocol: /^https?$/ }).default('http://127.0.0.1:8100'),
  // Secure unless someone deliberately turns it off.
  COOKIE_SECURE: z.stringbool().default(true),
  TRUSTED_PROXIES: z.coerce.number().int().min(0).default(0),
});

export type Config = z.infer<typeof schema>;

/** Reads settings once at startup, so a bad value stops the server immediately. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    // List names and reasons only. Printing the values could put a password in the logs.
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration (is .env set up?)\n${problems.join('\n')}`);
  }
  return result.data;
}
