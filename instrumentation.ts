/**
 * Next.js instrumentation — called once per Node.js runtime startup (CV-03).
 * Validates the vault configuration before any request is handled, so a
 * malformed ENCRYPTION_KEYS_PREVIOUS fails at cold start, not on first open().
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // CV-03: validate vault key configuration before any request is handled.
    // Catches malformed ENCRYPTION_KEYS_PREVIOUS at cold start rather than on
    // first open() with a historical key (the only silent-failure scenario).
    const { validateVaultConfig } = await import('./lib/server/vault');
    validateVaultConfig();
  }
}
