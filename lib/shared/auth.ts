// Client-safe auth helpers. No secrets, no server imports.

/**
 * Maps a login response to a user-facing message that is truthful about the
 * failure class WITHOUT enumerating accounts: 401 never reveals whether the
 * email exists. Distinguishes auth failure / throttling / server / network.
 */
export function loginErrorMessage(status: number | undefined): string {
  if (status === 401) return 'Invalid email or password.';
  if (status === 429) return 'Too many attempts. Please wait a moment and try again.';
  if (status === undefined) return 'Could not reach the server. Check your connection and try again.';
  return 'Sign-in is temporarily unavailable. Please try again shortly.';
}

/** Minimum length for an owner recovery/change password (P0 security policy). */
export const MIN_OWNER_PASSWORD_LENGTH = 20;

/** Returns an error string if the new owner password is unacceptable, else null. */
export function ownerPasswordError(pw: string): string | null {
  if (pw.length < MIN_OWNER_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_OWNER_PASSWORD_LENGTH} characters.`;
  }
  return null;
}
