import { randomUUID } from 'node:crypto';
import { q } from '../db';
import { signPublicAsset, safeCompareHex } from '../security';
import { loadMediaConfig } from '../storage/config';
import { loadObject } from './access';

// ─────────────────────────────────────────────────────────────────────────────
// Scoped provider media delivery (Task N). Some providers (e.g. Instagram) must
// FETCH the media from a public HTTPS URL. Each delivery is a bounded, revocable
// capability bound to ONE immutable object and — for a provider fetch — to a
// currently-executing publication + its destination account. The signed URL is a
// bearer token DERIVED from the grant id + expiry (HMAC); it is never stored, and
// never logged by callers. No unrestricted/public object URLs are ever minted.
// ─────────────────────────────────────────────────────────────────────────────

const OPS = ['provider_fetch', 'preview', 'download'] as const;
export type DeliveryOperation = (typeof OPS)[number];
export type DeliveryGrant = { id: string; url: string; expiresAt: string };

/** Mint a scoped delivery grant for one immutable object. A `provider_fetch`
 *  additionally requires a publication that is being executed right now and owns
 *  this object's workspace and the destination account — never an idle or foreign
 *  target. Requires PUBLIC_MEDIA_BASE_URL (https); throws otherwise. */
export async function authorizeProviderFetch(input: {
  workspaceId: string; objectId: string; publicationTargetId?: string; accountId?: string;
  operation?: DeliveryOperation; ttlSeconds?: number;
}): Promise<DeliveryGrant> {
  const cfg = loadMediaConfig();
  const base = cfg.publicMediaBaseUrl;
  if (!base || !base.startsWith('https://')) throw new Error('provider delivery requires PUBLIC_MEDIA_BASE_URL (https)');
  const operation = input.operation ?? 'provider_fetch';
  const obj = await loadObject(input.workspaceId, input.objectId);
  if (!obj || obj.status !== 'committed') throw new Error('delivery: object not found or not committed');
  if (operation === 'provider_fetch') {
    if (!input.publicationTargetId || !input.accountId) throw new Error('delivery: provider fetch requires a publication target + account');
    const ok = (await q(`SELECT 1 FROM publication_targets WHERE id=$1 AND workspace_id=$2 AND account_id=$3 AND status='publishing'`,
      [input.publicationTargetId, input.workspaceId, input.accountId])).rowCount;
    if (!ok) throw new Error('delivery: no currently-executing publication for this object/account');
  }
  const ttl = Math.min(input.ttlSeconds ?? cfg.signedUrlTtlSeconds, cfg.signedUrlTtlSeconds);
  const id = randomUUID();
  const epoch = Math.floor(Date.now() / 1000) + ttl;
  await q(`INSERT INTO media_delivery_authorizations(id,workspace_id,object_id,publication_target_id,account_id,operation,expires_at)
           VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7))`,
    [id, input.workspaceId, input.objectId, input.publicationTargetId ?? null, input.accountId ?? null, operation, epoch]);
  const url = `${base.replace(/\/$/, '')}/api/public/media/${id}?expires=${epoch}&signature=${signPublicAsset(id, epoch)}`;
  return { id, url, expiresAt: new Date(epoch * 1000).toISOString() };
}

export type ResolvedDelivery = { objectId: string; workspaceId: string; storageKey: string; mimeType: string; byteSize: string; contentDigest: string };

type DeliveryRow = { object_id: string; workspace_id: string; exp: string; revoked_at: string | null;
  storage_key: string; mime_type: string; byte_size: string; content_digest: string; status: string };

/** Validate a bearer delivery URL and resolve the exact immutable object to stream.
 *  Returns null on ANY failure: malformed input, bad/absent signature, expired or
 *  revoked grant, a signed expiry that does not match the stored window, a missing
 *  or non-committed object. A foreign object is impossible — the grant row binds
 *  object+workspace at mint time and the join re-checks the pairing. */
export async function resolveDelivery(id: string, expires: number, signature: string): Promise<ResolvedDelivery | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(expires)) return null;
  const now = Math.floor(Date.now() / 1000);
  if (expires <= now) return null;
  if (!safeCompareHex(signature, signPublicAsset(id, expires))) return null;
  const row = (await q<DeliveryRow>(
    `SELECT d.object_id,d.workspace_id,extract(epoch from d.expires_at)::bigint::text AS exp,d.revoked_at,
        o.storage_key,o.mime_type,o.byte_size::text AS byte_size,o.content_digest,o.status
       FROM media_delivery_authorizations d
       JOIN media_objects o ON o.id=d.object_id AND o.workspace_id=d.workspace_id
      WHERE d.id=$1`, [id])).rows[0];
  if (!row || row.revoked_at || Number(row.exp) <= now || Number(row.exp) !== expires || row.status !== 'committed') return null;
  return { objectId: row.object_id, workspaceId: row.workspace_id, storageKey: row.storage_key, mimeType: row.mime_type, byteSize: row.byte_size, contentDigest: row.content_digest };
}
