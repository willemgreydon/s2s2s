import { z } from 'zod';
import { validateVaultConfig } from './vault';

/**
 * Server-only environment validation. NEVER import this from a client component
 * (no "use client" file may import it) — it reads secrets that must not enter a
 * browser bundle. There are intentionally no NEXT_PUBLIC_* values here.
 */

const isProd = () => process.env.NODE_ENV === 'production';

/**
 * Publishing is FAIL-CLOSED. Real provider side effects are only permitted when
 * PUBLISHING_ENABLED === 'true'. Unset/any-other value => disabled, in every
 * environment (development, test, CI and production). This is the single gate
 * enforced at the worker/provider execution boundary — see worker/index.ts and
 * lib/server/publisher.ts.
 */
export function publishingEnabled(): boolean {
  return process.env.PUBLISHING_ENABLED === 'true';
}

export function assertPublishingEnabled(): void {
  if (!publishingEnabled())
    throw new Error(
      'PUBLISHING_DISABLED: real provider publishing is turned off. Set PUBLISHING_ENABLED=true (with verified provider config) to allow live posting.'
    );
}

const serverSchema = z.object({
  DATABASE_URL: z.string().url().refine(v => v.startsWith('postgres'), 'must be a postgres:// URL'),
  APP_URL: z.string().url(),
  ENCRYPTION_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/, 'must be 32 bytes as 64 hex chars'),
  // Production must not fall back to insecure session cookies.
  SESSION_COOKIE_SECURE: z.string().optional(),
});

export type ServerEnv = z.infer<typeof serverSchema>;

/**
 * Validate the configuration a server process needs before it does DB work.
 * Call once at process startup (worker, migrate, seed). Throws a clear,
 * non-sensitive error naming the offending variables (never their values).
 */
export function loadServerEnv(): ServerEnv {
  const parsed = serverSchema.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid server environment — ${fields}`);
  }
  if (isProd() && parsed.data.SESSION_COOKIE_SECURE !== 'true')
    throw new Error('Invalid server environment — SESSION_COOKIE_SECURE must be "true" in production');
  validateVaultConfig(); // CV-03: fail closed on malformed ENCRYPTION_KEYS_PREVIOUS at startup
  return parsed.data;
}
