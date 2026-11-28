-- 0004_publishing_engine: Phase 04 durable execution. Execution leases with
-- fencing + heartbeats on publication_targets, durable attempt history, durable
-- receipts, safe retry scheduling, and a transactional outbox. Forward-only; the
-- runner wraps this file in its own transaction (no BEGIN/COMMIT here).
--
-- Design (see docs/engineering/PUBLISHING-ENGINE.md and DECISIONS D29–D36):
--   publication_targets  = the queue + current execution state + the lease
--   publication_attempts = one immutable row per execution effort (history)
--   publication_receipts = durable evidence of a CONFIRMED external publication
--   outbox_events        = domain/execution events, committed WITH the state

-- ── Composite workspace key so children can enforce isolation at the DB level ──
-- (matches the Phase 03 pattern: a child can never reference another workspace's
--  target even with a guessed id).
ALTER TABLE publication_targets ADD CONSTRAINT publication_targets_ws_id_uniq UNIQUE (workspace_id, id);

-- ── Execution-control columns: identity, lease, fencing, heartbeat, retry ──────
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS lease_owner      TEXT;
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS lease_token      UUID;        -- fencing token, re-minted per claim
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS heartbeat_at     TIMESTAMPTZ;
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS attempt_count    INT NOT NULL DEFAULT 0;
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS next_attempt_at  TIMESTAMPTZ; -- persistent retry schedule
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS failure_code     TEXT;        -- last typed classification
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS stage            TEXT;        -- last execution stage reached
ALTER TABLE publication_targets ADD COLUMN IF NOT EXISTS cancel_requested_at TIMESTAMPTZ; -- operator asked to cancel; honored before dispatch

-- New status 'retry_wait' (a provably-safe scheduled retry). Ambiguous outcomes
-- keep the existing 'needs_reconcile' name — no duplicate representation.
ALTER TABLE publication_targets DROP CONSTRAINT IF EXISTS publication_targets_status_check;
ALTER TABLE publication_targets ADD CONSTRAINT publication_targets_status_check
  CHECK (status IN ('scheduled','publishing','retry_wait','published','failed','needs_reconcile','canceled','needs_reauth','blocked'));

-- retry_wait is runnable, so it must be fully bound just like scheduled.
ALTER TABLE publication_targets DROP CONSTRAINT IF EXISTS pubtarget_runnable_bound_chk;
ALTER TABLE publication_targets ADD CONSTRAINT pubtarget_runnable_bound_chk
  CHECK (status NOT IN ('scheduled','retry_wait')
         OR (revision_id IS NOT NULL AND variant_id IS NOT NULL AND approval_id IS NOT NULL));

-- Due-job retrieval and stale-lease recovery both want targeted partial indexes.
CREATE INDEX IF NOT EXISTS publication_claim_idx
  ON publication_targets(scheduled_at) WHERE status IN ('scheduled','retry_wait');
CREATE INDEX IF NOT EXISTS publication_lease_idx
  ON publication_targets(lease_expires_at) WHERE status = 'publishing';

-- ── Durable attempt history (never overwritten; EXEC-09) ───────────────────────
CREATE TABLE IF NOT EXISTS publication_attempts (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL,
  target_id UUID NOT NULL,
  attempt_no INT NOT NULL,
  worker_id TEXT NOT NULL,
  lease_token UUID NOT NULL,
  stage TEXT NOT NULL,                 -- preflight | dispatching | verifying | done
  outcome TEXT,                        -- NULL while running; else a terminal/transition label
  failure_code TEXT,
  certainty TEXT,                      -- executed | not_executed | unknown
  detail TEXT,                         -- sanitized; never raw provider bodies/credentials
  correlation_id UUID NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (target_id, attempt_no),      -- concurrent attempts can't share a sequence
  FOREIGN KEY (workspace_id, target_id) REFERENCES publication_targets (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS publication_attempts_target_idx ON publication_attempts(target_id, attempt_no DESC);

-- ── Durable receipts (one confirmed publication per target; EXEC-09) ───────────
CREATE TABLE IF NOT EXISTS publication_receipts (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL,
  target_id UUID NOT NULL,
  attempt_id UUID REFERENCES publication_attempts(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  account_id UUID NOT NULL,
  remote_id TEXT NOT NULL,
  remote_url TEXT,
  evidence_source TEXT NOT NULL CHECK (evidence_source IN ('provider_confirmed','reconciled','operator_attested')),
  artifact_digest TEXT,
  provider_published_at TIMESTAMPTZ,   -- as reported by the provider, if given
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (target_id),                  -- no conflicting receipts for one logical publication
  FOREIGN KEY (workspace_id, target_id)   REFERENCES publication_targets (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, account_id)  REFERENCES accounts (workspace_id, id) ON DELETE CASCADE
);

-- ── Transactional outbox (events committed WITH the state change; EXEC-10) ─────
CREATE TABLE IF NOT EXISTS outbox_events (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  aggregate_id UUID,
  type TEXT NOT NULL,
  schema_version INT NOT NULL DEFAULT 1,
  correlation_id UUID,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,   -- sanitized; no secrets / no full content
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at TIMESTAMPTZ                       -- NULL = not yet relayed (at-least-once contract)
);
CREATE INDEX IF NOT EXISTS outbox_undelivered_idx ON outbox_events(created_at) WHERE delivered_at IS NULL;

-- Receipts are append-only evidence; forbid UPDATE (reuse Phase 03 trigger fn).
CREATE TRIGGER publication_receipts_no_update BEFORE UPDATE ON publication_receipts
  FOR EACH ROW EXECUTE FUNCTION reject_row_update();

-- Legacy: any row left 'publishing' by a pre-Phase-04 crash has no lease and no
-- attempt/receipt evidence. We do NOT re-run it (dispatch may have occurred) and
-- do NOT fabricate a receipt: move it to needs_reconcile for operator inspection.
UPDATE publication_targets
   SET status = 'needs_reconcile', stage = 'dispatching',
       error_message = COALESCE(NULLIF(error_message,''),'') ||
         CASE WHEN COALESCE(error_message,'')='' THEN '' ELSE ' | ' END ||
         'Phase 04: pre-lease in-flight publication; outcome unknown — reconcile before any retry'
 WHERE status = 'publishing';
