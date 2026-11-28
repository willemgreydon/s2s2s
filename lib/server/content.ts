import type { PoolClient } from 'pg';
import { pool, logEvent } from './db';
import { sha256 } from './security';
import { PUBLISHABLE } from '../shared/providers';
import { validatePublishTarget } from '../shared/capabilities';

// Content domain service — the single place the content lifecycle lives, so
// route handlers, the importer and the worker never re-implement it. Every
// function below enforces the content-domain invariants; external callers must
// still pass through the Phase 02 authorization boundary (requirePermission)
// before reaching here. Typed error strings (INVALID_INPUT/NOT_FOUND) map to
// HTTP via responseError, matching the rest of the codebase.

/** Canonical publication-relevant payload digest for a revision (INV-03). */
export function payloadDigest(p: { title: string; caption: string; hashtags: string[]; media: string[] }): string {
  return sha256(JSON.stringify({ t: p.title, c: p.caption, h: p.hashtags, m: p.media }));
}
function variantDigest(provider: string, format: string, caption: string, hashtags: string[], link: string | null, media: string[]): string {
  return sha256(JSON.stringify({ provider, format, caption, hashtags, link, media }));
}

async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try { await client.query('BEGIN'); const out = await fn(client); await client.query('COMMIT'); return out; }
  catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
  finally { client.release(); }
}

type AssetRow = { id: string; content_digest: string | null; name: string };

/**
 * Create a new immutable revision from a working-draft payload and pin the
 * content's current assets (ordered by name) with their digests. Serialized per
 * content row (FOR UPDATE) so revision numbers are gap-safe and never collide;
 * UNIQUE(content_id, rev_no) is the database backstop. Also advances the mutable
 * working draft and current_revision_id. Returns the new revision id + number.
 */
export async function createRevision(
  input: { workspaceId: string; contentId: string; actorId?: string | null;
    title: string; caption: string; hashtags: string[]; provenance?: string; assetIds?: string[] },
  client?: PoolClient,
): Promise<{ id: string; revNo: number }> {
  const run = async (c: PoolClient) => {
    const content = (await c.query<{ id: string; current_revision_id: string | null }>(
      `SELECT id, current_revision_id FROM content WHERE id=$1 AND workspace_id=$2 FOR UPDATE`,
      [input.contentId, input.workspaceId])).rows[0];
    if (!content) throw new Error('NOT_FOUND');
    const assets = (await c.query<AssetRow>(
      input.assetIds?.length
        ? `SELECT id, content_digest, name FROM assets WHERE content_id=$1 AND id = ANY($2::uuid[]) ORDER BY name`
        : `SELECT id, content_digest, name FROM assets WHERE content_id=$1 ORDER BY name`,
      input.assetIds?.length ? [input.contentId, input.assetIds] : [input.contentId])).rows;
    const revNo = (await c.query<{ n: number }>(
      `SELECT COALESCE(MAX(rev_no),0)+1 AS n FROM content_revisions WHERE content_id=$1`, [input.contentId])).rows[0].n;
    const id = crypto.randomUUID();
    const digest = payloadDigest({ title: input.title, caption: input.caption, hashtags: input.hashtags,
      media: assets.map(a => a.content_digest ?? `unverified:${a.id}`) });
    await c.query(
      `INSERT INTO content_revisions(id,workspace_id,content_id,rev_no,predecessor_id,title,caption,hashtags,source_provenance,payload_digest,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, input.workspaceId, input.contentId, revNo, content.current_revision_id,
       input.title, input.caption, input.hashtags, input.provenance ?? 'manual', digest, input.actorId ?? null]);
    for (let i = 0; i < assets.length; i++)
      await c.query(`INSERT INTO revision_assets(workspace_id,revision_id,asset_id,position,digest) VALUES($1,$2,$3,$4,$5)`,
        [input.workspaceId, id, assets[i].id, i, assets[i].content_digest]);
    // New editorial change — advance the working draft and reset to draft so a
    // prior approval cannot carry over to the new revision (INV-05).
    await c.query(`UPDATE content SET title=$3,caption=$4,hashtags=$5,current_revision_id=$6,status='draft',updated_at=now()
                   WHERE id=$1 AND workspace_id=$2`,
      [input.contentId, input.workspaceId, input.title, input.caption, input.hashtags, id]);
    await logEvent(input.workspaceId, 'content.revision.created', `Revision ${revNo}`, input.contentId);
    return { id, revNo };
  };
  return client ? run(client) : tx(run);
}

/** Create a content item and its first immutable revision atomically. */
export async function createContent(
  input: { workspaceId: string; actorId?: string | null; title: string; caption: string; hashtags: string[];
    campaignId?: string | null; externalRef?: string | null; provenance?: string; },
): Promise<{ id: string; revisionId: string }> {
  return tx(async c => {
    const id = crypto.randomUUID();
    await c.query(`INSERT INTO content(id,workspace_id,title,caption,hashtags,status,created_by,campaign_id,external_ref)
                   VALUES($1,$2,$3,$4,$5,'draft',$6,$7,$8)`,
      [id, input.workspaceId, input.title, input.caption, input.hashtags, input.actorId ?? null,
       input.campaignId ?? null, input.externalRef ?? null]);
    await logEvent(input.workspaceId, 'content.created', `Created: ${input.title}`, id);
    const rev = await createRevision({ ...input, contentId: id, provenance: input.provenance ?? 'manual' }, c);
    return { id, revisionId: rev.id };
  });
}

/** Create an immutable channel variant pinned to a specific revision (INV-04). */
export async function createVariant(
  input: { workspaceId: string; revisionId: string; provider: string; format?: string;
    captionOverride?: string | null; hashtagsOverride?: string[] | null; linkUrl?: string | null;
    providerOptions?: Record<string, unknown>; predecessorId?: string | null; actorId?: string | null },
  client?: PoolClient,
): Promise<{ id: string }> {
  const run = async (c: PoolClient) => {
    const rev = (await c.query<{ caption: string; hashtags: string[] }>(
      `SELECT caption, hashtags FROM content_revisions WHERE id=$1 AND workspace_id=$2`,
      [input.revisionId, input.workspaceId])).rows[0];
    if (!rev) throw new Error('NOT_FOUND');
    const media = (await c.query<{ digest: string | null; asset_id: string }>(
      `SELECT digest, asset_id FROM revision_assets WHERE revision_id=$1 ORDER BY position`, [input.revisionId])).rows
      .map(m => m.digest ?? `unverified:${m.asset_id}`);
    const id = crypto.randomUUID();
    const format = input.format ?? 'feed';
    const caption = input.captionOverride ?? rev.caption;
    const hashtags = input.hashtagsOverride ?? rev.hashtags;
    const digest = variantDigest(input.provider, format, caption, hashtags, input.linkUrl ?? null, media);
    await c.query(
      `INSERT INTO content_variants(id,workspace_id,revision_id,provider,format,caption_override,hashtags_override,link_url,provider_options,predecessor_id,artifact_digest,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [id, input.workspaceId, input.revisionId, input.provider, format,
       input.captionOverride ?? null, input.hashtagsOverride ?? null, input.linkUrl ?? null,
       input.providerOptions ?? {}, input.predecessorId ?? null, digest, input.actorId ?? null]);
    await logEvent(input.workspaceId, 'content.variant.created', `${input.provider} variant`, input.revisionId);
    return { id };
  };
  return client ? run(client) : tx(run);
}

/** Submit a review request bound to an exact revision (+ optional variant) and scope. */
export async function submitReview(
  input: { workspaceId: string; contentId: string; revisionId: string; variantId?: string | null;
    destinationAccountIds: string[]; actorId?: string | null; notes?: string | null },
  client?: PoolClient,
): Promise<{ id: string }> {
  const run = async (c: PoolClient) => {
    const rev = (await c.query(`SELECT 1 FROM content_revisions WHERE id=$1 AND workspace_id=$2 AND content_id=$3`,
      [input.revisionId, input.workspaceId, input.contentId])).rowCount;
    if (!rev) throw new Error('INVALID_INPUT');
    const id = crypto.randomUUID();
    await c.query(
      `INSERT INTO review_requests(id,workspace_id,content_id,revision_id,variant_id,destination_account_ids,submitted_by,notes)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, input.workspaceId, input.contentId, input.revisionId, input.variantId ?? null,
       input.destinationAccountIds, input.actorId ?? null, input.notes ?? null]);
    await c.query(`UPDATE content SET status='in_review',updated_at=now() WHERE id=$1 AND workspace_id=$2`,
      [input.contentId, input.workspaceId]);
    await logEvent(input.workspaceId, 'review.requested', `Review for revision`, input.contentId);
    return { id };
  };
  return client ? run(client) : tx(run);
}

/**
 * Record a durable, append-only editorial decision bound to the review's exact
 * revision + variant + destination accounts. APPROVED writes the approved
 * account scope (INV-05). Never rewrites a prior decision.
 */
export async function recordDecision(
  input: { workspaceId: string; reviewRequestId: string; decision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';
    actorId?: string | null; reason?: string | null; policy?: string },
  client?: PoolClient,
): Promise<{ id: string }> {
  const run = async (c: PoolClient) => {
    const rr = (await c.query<{ content_id: string; revision_id: string; variant_id: string | null;
      destination_account_ids: string[]; status: string }>(
      `SELECT content_id,revision_id,variant_id,destination_account_ids,status
         FROM review_requests WHERE id=$1 AND workspace_id=$2 FOR UPDATE`,
      [input.reviewRequestId, input.workspaceId])).rows[0];
    if (!rr) throw new Error('NOT_FOUND');
    if (rr.status !== 'PENDING') throw new Error('INVALID_INPUT');
    const id = crypto.randomUUID();
    await c.query(
      `INSERT INTO approval_decisions(id,workspace_id,review_request_id,revision_id,variant_id,decision,decided_by,reason,policy)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, input.workspaceId, input.reviewRequestId, rr.revision_id, rr.variant_id, input.decision,
       input.actorId ?? null, input.reason ?? null, input.policy ?? 'manual']);
    if (input.decision === 'APPROVED')
      for (const acc of [...new Set(rr.destination_account_ids)])
        await c.query(`INSERT INTO approval_accounts(workspace_id,approval_id,account_id) VALUES($1,$2,$3)`,
          [input.workspaceId, id, acc]);
    const rrStatus = input.decision === 'APPROVED' ? 'APPROVED'
      : input.decision === 'CHANGES_REQUESTED' ? 'CHANGES_REQUESTED' : 'REJECTED';
    const contentStatus = input.decision === 'APPROVED' ? 'approved'
      : input.decision === 'CHANGES_REQUESTED' ? 'changes_requested' : 'draft';
    await c.query(`UPDATE review_requests SET status=$3,updated_at=now() WHERE id=$1 AND workspace_id=$2`,
      [input.reviewRequestId, input.workspaceId, rrStatus]);
    await c.query(`UPDATE content SET status=$3,updated_at=now() WHERE id=$1 AND workspace_id=$2`,
      [rr.content_id, input.workspaceId, contentStatus]);
    const event = input.decision === 'APPROVED' ? 'review.approved'
      : input.decision === 'CHANGES_REQUESTED' ? 'review.changes_requested' : 'review.rejected';
    await logEvent(input.workspaceId, event, `Decision: ${input.decision}`, rr.content_id);
    return { id };
  };
  return client ? run(client) : tx(run);
}

/**
 * Revoke an approval and block any still-schedulable publication targets bound
 * to it (already-completed remote publications are untouched — they cannot be
 * undone internally). Append-only: records revoked_at/revoked_by, never deletes.
 */
export async function revokeApproval(
  input: { workspaceId: string; approvalId: string; actorId?: string | null },
): Promise<void> {
  await tx(async c => {
    const r = await c.query(`UPDATE approval_decisions SET revoked_at=now(),revoked_by=$3
      WHERE id=$1 AND workspace_id=$2 AND revoked_at IS NULL`,
      [input.approvalId, input.workspaceId, input.actorId ?? null]);
    if (!r.rowCount) throw new Error('NOT_FOUND');
    await c.query(`UPDATE publication_targets SET status='blocked',
        error_message='Approval revoked before publication' WHERE workspace_id=$1 AND approval_id=$2 AND status='scheduled'`,
      [input.workspaceId, input.approvalId]);
    await logEvent(input.workspaceId, 'review.approval_revoked', `Approval revoked`, input.approvalId);
  });
}

/**
 * Convenience single-owner approval used by the UI: submit a review for the
 * content's CURRENT revision and immediately approve it for the currently
 * connected publishable accounts (an explicit, enumerated scope — a new account
 * or a later revision is never implicitly covered). Auto-creates one immutable
 * variant per provider pinned to that revision.
 */
export async function approveCurrentRevision(
  input: { workspaceId: string; contentId: string; actorId?: string | null; policy?: string },
): Promise<{ approvalId: string; accountIds: string[] }> {
  return tx(async c => {
    const content = (await c.query<{ current_revision_id: string | null }>(
      `SELECT current_revision_id FROM content WHERE id=$1 AND workspace_id=$2 FOR UPDATE`,
      [input.contentId, input.workspaceId])).rows[0];
    if (!content?.current_revision_id) throw new Error('NOT_FOUND');
    const accounts = (await c.query<{ id: string; provider: string }>(
      `SELECT id, provider FROM accounts WHERE workspace_id=$1 AND status='connected'`, [input.workspaceId])).rows
      .filter(a => PUBLISHABLE.has(a.provider));
    if (!accounts.length) throw new Error('INVALID_INPUT'); // nothing publishable to approve for
    for (const provider of [...new Set(accounts.map(a => a.provider))])
      await createVariant({ workspaceId: input.workspaceId, revisionId: content.current_revision_id, provider,
        actorId: input.actorId }, c);
    const accountIds = accounts.map(a => a.id);
    const review = await submitReview({ workspaceId: input.workspaceId, contentId: input.contentId,
      revisionId: content.current_revision_id, destinationAccountIds: accountIds, actorId: input.actorId,
      notes: 'single-owner approval' }, c);
    const decision = await recordDecision({ workspaceId: input.workspaceId, reviewRequestId: review.id,
      decision: 'APPROVED', actorId: input.actorId, policy: input.policy ?? 'manual-owner' }, c);
    return { approvalId: decision.id, accountIds };
  });
}

/**
 * Cancel a publication. Semantics depend on how far execution has gone:
 *   • not yet claimed (scheduled/retry_wait/blocked) → 'canceled' — never dispatched.
 *   • in flight (publishing) → records a cancel request honored at the engine's
 *     preflight; may be too late if the provider request was already sent.
 *   • terminal or uncertain (published/failed/needs_reconcile/needs_reauth/canceled)
 *     → refused: a confirmed/ambiguous outcome must not be masked as canceled.
 * The caller enforces `publications.cancel` + workspace scope before reaching here.
 */
export async function cancelPublication(
  input: { workspaceId: string; targetId: string; actorId?: string | null },
): Promise<{ status: 'canceled' | 'cancel_requested' }> {
  return tx(async c => {
    const t = (await c.query<{ status: string }>(
      `SELECT status FROM publication_targets WHERE id=$1 AND workspace_id=$2 FOR UPDATE`,
      [input.targetId, input.workspaceId])).rows[0];
    if (!t) throw new Error('NOT_FOUND');
    let result: 'canceled' | 'cancel_requested';
    if (['scheduled', 'retry_wait', 'blocked'].includes(t.status)) {
      await c.query(`UPDATE publication_targets SET status='canceled',cancel_requested_at=now(),completed_at=now() WHERE id=$1 AND workspace_id=$2`,
        [input.targetId, input.workspaceId]);
      result = 'canceled';
    } else if (t.status === 'publishing') {
      await c.query(`UPDATE publication_targets SET cancel_requested_at=now() WHERE id=$1 AND workspace_id=$2`,
        [input.targetId, input.workspaceId]);
      result = 'cancel_requested';
    } else {
      throw new Error('INVALID_INPUT'); // terminal/uncertain — cannot be canceled
    }
    await c.query(`INSERT INTO outbox_events(id,workspace_id,aggregate_id,type,correlation_id,payload) VALUES($1,$2,$3,'publication.canceled',$4,$5)`,
      [crypto.randomUUID(), input.workspaceId, input.targetId, crypto.randomUUID(), JSON.stringify({ result })]);
    await logEvent(input.workspaceId, 'publication.canceled', `Cancel: ${result}`, input.targetId);
    return { status: result };
  });
}

/**
 * Schedule publications for the content's CURRENT revision to approved accounts.
 * Binds each target to (revision, provider variant, applicable non-revoked
 * approval) — the deterministic artifact the worker will publish (INV-05/06).
 * Idempotent per (workspace, idempotencyKey:account).
 */
export async function scheduleApprovedPublication(
  input: { workspaceId: string; contentId: string; accountIds: string[]; scheduledAt: string;
    idempotencyKey: string; actorId?: string | null; mediaAccessible: boolean },
): Promise<{ ids: string[] }> {
  if (new Date(input.scheduledAt).getTime() < Date.now() + 10000) throw new Error('INVALID_INPUT');
  const wanted = [...new Set(input.accountIds)];
  if (!wanted.length || wanted.length > 12) throw new Error('INVALID_INPUT');
  return tx(async c => {
    const content = (await c.query<{ current_revision_id: string | null }>(
      `SELECT current_revision_id FROM content WHERE id=$1 AND workspace_id=$2 FOR UPDATE`,
      [input.contentId, input.workspaceId])).rows[0];
    if (!content?.current_revision_id) throw new Error('NOT_FOUND');
    const revisionId = content.current_revision_id;
    const rev = (await c.query<{ caption: string; hashtags: string[] }>(
      `SELECT caption, hashtags FROM content_revisions WHERE id=$1`, [revisionId])).rows[0];
    const accounts = (await c.query<{ id: string; provider: string }>(
      `SELECT id, provider FROM accounts WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND status='connected'`,
      [input.workspaceId, wanted])).rows;
    if (accounts.length !== wanted.length || accounts.some(a => !PUBLISHABLE.has(a.provider))) throw new Error('INVALID_INPUT');
    // An applicable, non-revoked APPROVED decision for THIS revision covering ALL requested accounts.
    const approval = (await c.query<{ id: string }>(
      `SELECT d.id FROM approval_decisions d
        WHERE d.workspace_id=$1 AND d.revision_id=$2 AND d.decision='APPROVED' AND d.revoked_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM unnest($3::uuid[]) acc
                           WHERE acc NOT IN (SELECT account_id FROM approval_accounts WHERE approval_id=d.id))
        ORDER BY d.created_at DESC LIMIT 1`,
      [input.workspaceId, revisionId, wanted])).rows[0];
    if (!approval) throw new Error('INVALID_INPUT'); // no approval binds these accounts to this revision
    const mimes = (await c.query<{ digest: string | null; asset_id: string }>(
      `SELECT ra.digest, ra.asset_id, a.mime_type FROM revision_assets ra JOIN assets a ON a.id=ra.asset_id
        WHERE ra.revision_id=$1 ORDER BY ra.position`, [revisionId])).rows;
    const assetMimes = (mimes as unknown as { mime_type: string }[]).map(m => m.mime_type);
    const ids: string[] = [];
    for (const account of accounts) {
      const validation = validatePublishTarget(account.provider, rev.caption, rev.hashtags, assetMimes, input.mediaAccessible);
      if (validation) throw new Error('INVALID_INPUT');
      const variant = (await c.query<{ id: string }>(
        `SELECT id FROM content_variants WHERE workspace_id=$1 AND revision_id=$2 AND provider=$3 ORDER BY created_at DESC LIMIT 1`,
        [input.workspaceId, revisionId, account.provider])).rows[0];
      if (!variant) throw new Error('INVALID_INPUT'); // no pinned variant for this channel
      const key = `${input.idempotencyKey}:${account.id}`;
      const inserted = (await c.query<{ id: string }>(
        `INSERT INTO publication_targets(id,workspace_id,content_id,account_id,revision_id,variant_id,approval_id,scheduled_at,idempotency_key)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (workspace_id,idempotency_key) DO NOTHING RETURNING id`,
        [crypto.randomUUID(), input.workspaceId, input.contentId, account.id, revisionId, variant.id, approval.id, input.scheduledAt, key])).rows[0];
      if (inserted) { ids.push(inserted.id); continue; }
      const existing = (await c.query<{ id: string; content_id: string; account_id: string; scheduled_at: string }>(
        `SELECT id,content_id,account_id,scheduled_at FROM publication_targets WHERE workspace_id=$1 AND idempotency_key=$2`,
        [input.workspaceId, key])).rows[0];
      if (!existing || existing.content_id !== input.contentId || existing.account_id !== account.id ||
          new Date(existing.scheduled_at).getTime() !== new Date(input.scheduledAt).getTime())
        throw new Error('CONFLICT');
      ids.push(existing.id);
    }
    await c.query(`UPDATE content SET status='scheduled',updated_at=now() WHERE id=$1 AND workspace_id=$2`,
      [input.contentId, input.workspaceId]);
    await logEvent(input.workspaceId, 'publication.scheduled', `Scheduled ${ids.length} target(s)`, input.contentId);
    return { ids };
  });
}
