import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Credential vault (Phase 05). Server-only. The single place provider secrets are
 * sealed and opened. See docs/engineering/CREDENTIAL-VAULT.md.
 *
 * Envelope format (versioned, authenticated):
 *   v2:<kid>:<iv_hex>:<tag_hex>:<ciphertext_hex>
 * AES-256-GCM with the authentication tag over the ciphertext AND the associated
 * data (AAD) derived from the credential's stable context — so a valid envelope
 * copied into a different workspace/provider/account row fails to open (AUTH-07).
 *
 * Key versioning: the <kid> names which key sealed the envelope. The ACTIVE key
 * (ENCRYPTION_KEY, id ENCRYPTION_KEY_ID) seals new envelopes; historical keys
 * (ENCRYPTION_KEYS_PREVIOUS, a JSON { "<kid>": "<64hex>" } map) decrypt old ones
 * so a key rotation never has to be atomic with re-encryption (Task H).
 *
 * Legacy: a 'v1:' envelope (Phase 01–04 security.encrypt, single key, no AAD) is
 * still readable via openLegacyOrContext — flagged `legacy` so callers can require
 * re-encryption/reauthorization. v1 is never produced here.
 */

export type CredentialContext = {
  workspaceId: string;
  provider: string;
  category: string;       // user_grant | account_token | refresh_token | pkce | …
  credentialId: string;   // the row id the envelope belongs to (or account id)
  grantId?: string | null;
  accountId?: string | null;
};

function hexKey(raw: string | undefined, name: string): Buffer {
  if (!raw || !/^[a-fA-F0-9]{64}$/.test(raw)) throw new Error(`${name} must be 32 bytes as 64 hex chars`);
  return Buffer.from(raw, 'hex');
}

/** The active sealing key and its id. */
export function activeKey(): { kid: string; key: Buffer } {
  return { kid: process.env.ENCRYPTION_KEY_ID || 'k1', key: hexKey(process.env.ENCRYPTION_KEY, 'ENCRYPTION_KEY') };
}

/** Resolve a key by id across the active key and the historical-key map. */
function keyById(kid: string): Buffer {
  const active = activeKey();
  if (kid === active.kid) return active.key;
  let previous: Record<string, string> = {};
  if (process.env.ENCRYPTION_KEYS_PREVIOUS) {
    try { previous = JSON.parse(process.env.ENCRYPTION_KEYS_PREVIOUS); }
    catch { throw new Error('ENCRYPTION_KEYS_PREVIOUS must be JSON { kid: hex }'); }
  }
  if (!previous[kid]) throw new Error(`No decryption key available for key id "${kid}" (missing historical key)`);
  return hexKey(previous[kid], `ENCRYPTION_KEYS_PREVIOUS[${kid}]`);
}

/** Canonical AAD: deterministic, order-independent, binds the context fields. */
function aad(ctx: CredentialContext): Buffer {
  const canonical = JSON.stringify({
    a: ctx.accountId ?? '', c: ctx.category, g: ctx.grantId ?? '',
    i: ctx.credentialId, p: ctx.provider, w: ctx.workspaceId,
  });
  return Buffer.from(canonical, 'utf8');
}

/** Seal plaintext into a v2 envelope under the active key, bound to `ctx`. */
export function seal(plaintext: string, ctx: CredentialContext): string {
  const { kid, key } = activeKey();
  const iv = randomBytes(12);                              // unique per envelope; never reused with a key
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(ctx));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ['v2', kid, iv.toString('hex'), cipher.getAuthTag().toString('hex'), ct.toString('hex')].join(':');
}

/** Open a v2 envelope; throws if the key, tag or context (AAD) does not match. */
export function open(envelope: string, ctx: CredentialContext): string {
  const [version, kid, iv, tag, ct] = envelope.split(':');
  if (version !== 'v2' || !kid || !iv || !tag || !ct) throw new Error('Not a v2 credential envelope');
  const decipher = createDecipheriv('aes-256-gcm', keyById(kid), Buffer.from(iv, 'hex'));
  decipher.setAAD(aad(ctx));
  decipher.setAuthTag(Buffer.from(tag, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'hex')), decipher.final()]).toString('utf8');
}

/** The key id that sealed an envelope (for rotation planning). */
export function envelopeKid(envelope: string): string | null {
  const [version, kid] = envelope.split(':');
  return version === 'v2' ? kid || null : null;
}

/**
 * Validate the full vault configuration at process startup. Call from loadServerEnv()
 * before any credential operations. Throws a non-secret diagnostic on misconfiguration
 * (CV-03). Never includes key material in error messages.
 */
export function validateVaultConfig(): void {
  const { kid: activeKid } = activeKey(); // throws if ENCRYPTION_KEY invalid or missing
  if (!process.env.ENCRYPTION_KEYS_PREVIOUS) return; // absent = no historical keys = valid
  let previous: unknown;
  try {
    previous = JSON.parse(process.env.ENCRYPTION_KEYS_PREVIOUS);
  } catch {
    throw new Error('ENCRYPTION_KEYS_PREVIOUS must be valid JSON (expected { "kid": "64hex", … })');
  }
  if (typeof previous !== 'object' || previous === null || Array.isArray(previous))
    throw new Error('ENCRYPTION_KEYS_PREVIOUS must be a JSON object { kid: hex }, not an array or primitive');
  const seen = new Set<string>();
  for (const [kid, hex] of Object.entries(previous as Record<string, unknown>)) {
    if (!kid)
      throw new Error('ENCRYPTION_KEYS_PREVIOUS: key identifiers must be non-empty strings');
    if (kid === activeKid)
      throw new Error(`ENCRYPTION_KEYS_PREVIOUS: key id "${kid}" conflicts with the active ENCRYPTION_KEY_ID — historical keys must have distinct ids`);
    if (seen.has(kid))
      throw new Error(`ENCRYPTION_KEYS_PREVIOUS: duplicate key id "${kid}"`);
    seen.add(kid);
    hexKey(hex as string | undefined, `ENCRYPTION_KEYS_PREVIOUS[${kid}]`); // validates 64-hex; never logs the value
  }
}

/**
 * Open a v2 envelope, or fall back to a legacy v1 envelope (single key, no AAD).
 * Returns `legacy: true` when it came from the pre-Phase-05 format so the caller
 * can require re-encryption or reauthorization. A v1 envelope's context cannot be
 * verified — only its confidentiality/integrity against the single key.
 */
export function openLegacyOrContext(envelope: string, ctx: CredentialContext): { value: string; legacy: boolean } {
  if (envelope.startsWith('v2:')) return { value: open(envelope, ctx), legacy: false };
  const [version, iv, tag, ct] = envelope.split(':');
  if (version !== 'v1' || !iv || !tag || !ct) throw new Error('Unrecognized credential envelope');
  const decipher = createDecipheriv('aes-256-gcm', activeKey().key, Buffer.from(iv, 'hex'));
  decipher.setAuthTag(Buffer.from(tag, 'hex'));
  return { value: Buffer.concat([decipher.update(Buffer.from(ct, 'hex')), decipher.final()]).toString('utf8'), legacy: true };
}
