import { z } from 'zod';

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Connection used by the API and worker: the non-superuser `app_user`, so RLS applies. */
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters')
    .refine((s) => !/REPLACE_ME|change-me/i.test(s), 'JWT_ACCESS_SECRET is still a placeholder; run scripts/setup-env'),
  /** Access token lifetime, in a format jsonwebtoken accepts (e.g. 15m, 1h). */
  JWT_ACCESS_TTL: z.string().default('15m'),
  /** Mark the refresh cookie Secure. Turn on when served over HTTPS. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  WEB_ORIGIN: z.string().url().default('http://localhost:8080'),
  /** Serve Swagger UI at /api/docs. Turn off for a public deployment. */
  SWAGGER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Requests allowed per client IP per minute across the whole API. */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(1200),
  /** auto = OpenAI when OPENAI_API_KEY is set, otherwise the offline mock. */
  LLM_PROVIDER: z.enum(['auto', 'openai', 'mock']).default('auto'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_CHAT_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  /** Per-company daily cap on LLM tokens for summaries and replies. */
  AI_DAILY_TOKEN_BUDGET: z.coerce.number().int().positive().default(200_000),
});

export type Env = z.infer<typeof EnvSchema>;

/** Used by ConfigModule: fails fast at startup with a readable list of bad variables. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = EnvSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment variables:\n${issues}`);
  }
  return parsed.data;
}

/** ioredis/BullMQ connection options from a redis:// URL. */
export function redisOptionsFromUrl(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
    maxRetriesPerRequest: null,
  };
}
