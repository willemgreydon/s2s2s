-- 0003_content_domain: Phase 03 content domain. Stable content identity,
-- immutable revisions and channel variants, version-pinned media references,
-- campaigns, revision-bound review/approval governance, and approval-bound
-- publications. Forward-only; the runner wraps this file in its own transaction
-- (no BEGIN/COMMIT here). A RAISE below aborts and rolls back the whole file —
-- used to REPORT, never silently repair, invalid historical data.
--
-- Design (see docs/engineering/CONTENT-DOMAIN.md and DECISIONS D17–D24):
--   content          = durable editorial identity + mutable working draft
--   content_revisions= immutable point-in-time snapshots (append-only)
--   content_variants = immutable channel adaptations, pinned to a revision
--   revision_assets  = ordered, digest-pinned media references for a revision
--   review_requests / approval_decisions / approval_accounts = governance
--   publication_targets gains revision/variant/approval binding (INV-05/06)

CREATE EXTENSION IF NOT EXISTS pgcrypto; -- digest() for the legacy backfill below

-- ── Campaigns ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS campaigns (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  objective TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','COMPLETED','ARCHIVED')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at TIMESTAMPTZ,
  UNIQUE (workspace_id, id)            -- composite target for content.campaign_id
);
CREATE INDEX IF NOT EXISTS campaigns_ws_idx ON campaigns(workspace_id, created_at DESC);

-- ── Content: evolve into a stable identity + working draft ───────────────────
-- Editorial lifecycle is widened; the authoritative publication permission is an
-- approval_decision, NOT this status (see approval_decisions). Status stays for
-- editorial display and importer/UI compatibility.
ALTER TABLE content DROP CONSTRAINT IF EXISTS content_status_check;
ALTER TABLE content ADD CONSTRAINT content_status_check
  CHECK (status IN ('draft','in_review','changes_requested','approved','scheduled','published','failed','archived'));
ALTER TABLE content ADD COLUMN IF NOT EXISTS campaign_id UUID;
ALTER TABLE content ADD COLUMN IF NOT EXISTS external_ref TEXT;     -- workspace-scoped source id
ALTER TABLE content ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE content ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE content ADD COLUMN IF NOT EXISTS current_revision_id UUID; -- FK wired after content_revisions exists
ALTER TABLE content ADD CONSTRAINT content_campaign_ws_fk
  FOREIGN KEY (workspace_id, campaign_id) REFERENCES campaigns (workspace_id, id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS content_external_ref_uniq
  ON content (workspace_id, external_ref) WHERE external_ref IS NOT NULL;

-- ── Assets: workspace ownership + content digest (media integrity) ───────────
ALTER TABLE assets ADD COLUMN IF NOT EXISTS workspace_id UUID;
UPDATE assets a SET workspace_id = c.workspace_id FROM content c WHERE c.id = a.content_id AND a.workspace_id IS NULL;
ALTER TABLE assets ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE assets ADD CONSTRAINT assets_ws_id_uniq UNIQUE (workspace_id, id);
ALTER TABLE assets ADD CONSTRAINT assets_ws_content_fk
  FOREIGN KEY (workspace_id, content_id) REFERENCES content (workspace_id, id) ON DELETE CASCADE;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS content_digest TEXT;    -- sha256 of bytes; NULL = unverified legacy
-- Backfill digests for content-addressed legacy files (importer stored bytes at
-- storage/media/<sha256>.<ext>; the basename IS the real digest — not fabricated).
UPDATE assets SET content_digest = (regexp_match(split_part(storage_path,'/', -1), '^([a-f0-9]{64})'))[1]
  WHERE content_digest IS NULL;

-- ── Immutable content revisions ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS content_revisions (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL,
  content_id UUID NOT NULL,
  rev_no INT NOT NULL CHECK (rev_no >= 1),
  predecessor_id UUID REFERENCES content_revisions(id),
  title TEXT NOT NULL,
  caption TEXT NOT NULL,
  hashtags TEXT[] NOT NULL DEFAULT '{}',
  language TEXT NOT NULL DEFAULT 'und',
  accessibility JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_provenance TEXT,                       -- e.g. 'import:slug/folder', 'manual'
  payload_digest TEXT NOT NULL,                 -- sha256 of canonical payload
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (content_id, rev_no),                  -- no duplicate revision numbers
  UNIQUE (workspace_id, id),                    -- composite target for variants/pubs/approvals
  FOREIGN KEY (workspace_id, content_id) REFERENCES content (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS content_revisions_content_idx ON content_revisions(content_id, rev_no DESC);
ALTER TABLE content ADD CONSTRAINT content_current_rev_fk
  FOREIGN KEY (workspace_id, current_revision_id) REFERENCES content_revisions (workspace_id, id);

-- Ordered, digest-pinned media references captured AT revision time. A later
-- asset change cannot alter this list (INV-07); the worker re-verifies digests.
CREATE TABLE IF NOT EXISTS revision_assets (
  workspace_id UUID NOT NULL,
  revision_id UUID NOT NULL,
  asset_id UUID NOT NULL,
  position INT NOT NULL CHECK (position >= 0),
  digest TEXT,                                  -- pinned at revision time (NULL = unverified legacy)
  PRIMARY KEY (revision_id, position),
  UNIQUE (revision_id, asset_id),
  FOREIGN KEY (workspace_id, revision_id) REFERENCES content_revisions (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, asset_id)    REFERENCES assets (workspace_id, id) ON DELETE CASCADE
);

-- ── Immutable channel variants (pinned to a revision) ────────────────────────
CREATE TABLE IF NOT EXISTS content_variants (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL,
  revision_id UUID NOT NULL,
  provider TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'feed',
  caption_override TEXT,
  hashtags_override TEXT[],
  link_url TEXT,
  accessibility JSONB NOT NULL DEFAULT '{}'::jsonb,
  provider_options JSONB NOT NULL DEFAULT '{}'::jsonb,
  predecessor_id UUID REFERENCES content_variants(id),
  artifact_digest TEXT NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, revision_id) REFERENCES content_revisions (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS content_variants_rev_idx ON content_variants(revision_id, provider);

-- ── Review requests + durable approval decisions ─────────────────────────────
CREATE TABLE IF NOT EXISTS review_requests (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL,
  content_id UUID NOT NULL,
  revision_id UUID NOT NULL,
  variant_id UUID,                              -- NULL = revision-level (per-provider variants)
  destination_account_ids UUID[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','APPROVED','CHANGES_REQUESTED','REJECTED','CANCELED','SUPERSEDED')),
  submitted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, revision_id) REFERENCES content_revisions (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, variant_id)  REFERENCES content_variants  (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS review_requests_content_idx ON review_requests(content_id, created_at DESC);

CREATE TABLE IF NOT EXISTS approval_decisions (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL,
  review_request_id UUID NOT NULL REFERENCES review_requests(id) ON DELETE CASCADE,
  revision_id UUID NOT NULL,
  variant_id UUID,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVED','CHANGES_REQUESTED','REJECTED')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT,
  policy TEXT NOT NULL DEFAULT 'manual',
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  supersedes_id UUID REFERENCES approval_decisions(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),                    -- composite target for publications
  FOREIGN KEY (workspace_id, revision_id) REFERENCES content_revisions (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, variant_id)  REFERENCES content_variants  (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS approval_decisions_rev_idx ON approval_decisions(revision_id);

-- The exact approved destination scope: an approval authorizes ONLY these
-- accounts. A new destination is never implicitly inherited (INV-05).
CREATE TABLE IF NOT EXISTS approval_accounts (
  workspace_id UUID NOT NULL,
  approval_id UUID NOT NULL,
  account_id UUID NOT NULL,
  PRIMARY KEY (approval_id, account_id),
  FOREIGN KEY (workspace_id, approval_id) REFERENCES approval_decisions (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, account_id)  REFERENCES accounts (workspace_id, id) ON DELETE CASCADE
);

-- ── Append-only enforcement for immutable artifacts (INV-03/INV-04) ──────────
-- Blocks UPDATE only. DELETE is left to FK cascade (workspace/content teardown);
-- application policy never deletes approved artifacts. Schema changes (ALTER)
-- are unaffected, so migrations and maintenance remain possible.
CREATE OR REPLACE FUNCTION reject_row_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; UPDATE is forbidden (content-domain invariant)', TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER content_revisions_no_update BEFORE UPDATE ON content_revisions
  FOR EACH ROW EXECUTE FUNCTION reject_row_update();
CREATE TRIGGER content_variants_no_update BEFORE UPDATE ON content_variants
  FOR EACH ROW EXECUTE FUNCTION reject_row_update();
CREATE TRIGGER revision_assets_no_update BEFORE UPDATE ON revision_assets
  FOR EACH ROW EXECUTE FUNCTION reject_row_update();

-- ── Publication binding: revision + variant + approval (INV-05/06) ───────────
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS revision_id UUID;
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS variant_id UUID;
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS approval_id UUID;
ALTER TABLE publication_targets ADD CONSTRAINT pubtarget_rev_ws_fk
  FOREIGN KEY (workspace_id, revision_id) REFERENCES content_revisions (workspace_id, id);
ALTER TABLE publication_targets ADD CONSTRAINT pubtarget_variant_ws_fk
  FOREIGN KEY (workspace_id, variant_id) REFERENCES content_variants (workspace_id, id);
ALTER TABLE publication_targets ADD CONSTRAINT pubtarget_approval_ws_fk
  FOREIGN KEY (workspace_id, approval_id) REFERENCES approval_decisions (workspace_id, id);

-- Legacy pending publications lack revision-bound approval evidence. Do NOT make
-- them runnable: move them to an explicit 'blocked' state (preserved, not reset).
-- Published/failed/canceled/needs_* history is left exactly as-is.
ALTER TABLE publication_targets DROP CONSTRAINT IF EXISTS publication_targets_status_check;
UPDATE publication_targets
   SET status = 'blocked',
       error_message = COALESCE(error_message,'') ||
         CASE WHEN COALESCE(error_message,'') = '' THEN '' ELSE ' | ' END ||
         'Phase 03: legacy pending target without revision-bound approval; re-approve to schedule'
 WHERE status IN ('scheduled','publishing');
ALTER TABLE publication_targets ADD CONSTRAINT publication_targets_status_check
  CHECK (status IN ('scheduled','publishing','published','failed','needs_reconcile','canceled','needs_reauth','blocked'));
-- A runnable (scheduled) target MUST be fully bound. Historical/other states may
-- keep NULLs for legacy rows.
ALTER TABLE publication_targets ADD CONSTRAINT pubtarget_runnable_bound_chk
  CHECK (status <> 'scheduled' OR (revision_id IS NOT NULL AND variant_id IS NOT NULL AND approval_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS publication_targets_rev_idx ON publication_targets(revision_id);

-- ── Legacy content → synthesized revision 1 ──────────────────────────────────
-- Faithfully represent existing content as its first revision from the current
-- draft payload. We do NOT invent authorship, review decisions or approvals:
-- created_by carries whatever content.created_by holds (NULL for legacy), and no
-- approval rows are created — legacy content is unapproved until re-reviewed.
DO $$
DECLARE r RECORD; rev UUID;
BEGIN
  FOR r IN SELECT * FROM content WHERE current_revision_id IS NULL LOOP
    rev := gen_random_uuid();
    INSERT INTO content_revisions
      (id, workspace_id, content_id, rev_no, title, caption, hashtags, source_provenance, payload_digest, created_by, created_at)
    VALUES
      (rev, r.workspace_id, r.id, 1, r.title, r.caption, r.hashtags,
       CASE WHEN r.source_path IS NOT NULL THEN 'import:'||r.source_path ELSE 'legacy' END,
       encode(digest(
         coalesce(r.title,'') || E'\n' || coalesce(r.caption,'') || E'\n' || array_to_string(r.hashtags, ','),
         'sha256'), 'hex'),
       r.created_by, r.created_at);
    UPDATE content SET current_revision_id = rev WHERE id = r.id;
    INSERT INTO revision_assets (workspace_id, revision_id, asset_id, position, digest)
      SELECT r.workspace_id, rev, a.id, (row_number() OVER (ORDER BY a.name)) - 1, a.content_digest
        FROM assets a WHERE a.content_id = r.id;
  END LOOP;
END $$;
