-- 0002_identity_isolation: Phase 02 identity, authorization and workspace
-- isolation. Forward-only; do not edit after it is applied. The migration
-- runner wraps this file in its own transaction — no BEGIN/COMMIT here, and any
-- RAISE below aborts and rolls back the whole file (used to REPORT, never
-- silently repair, invalid historical data).

-- ── User lifecycle ─────────────────────────────────────────────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('active','disabled'));
-- Sessions created before this timestamp are revoked after a password change.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- ── Revocable sessions: absolute cap + inactivity (sliding expires_at) ───────
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS absolute_expires_at TIMESTAMPTZ;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
UPDATE sessions SET absolute_expires_at = created_at + interval '30 days' WHERE absolute_expires_at IS NULL;
ALTER TABLE sessions ALTER COLUMN absolute_expires_at SET NOT NULL;

-- ── Workspace membership: explicit role model + status/timestamps ────────────
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('active','suspended'));
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Normalize legacy free-text roles to the explicit model. Phase 01 seeded only
-- 'owner'. Any role that does not map is left as-is so the CHECK below fails
-- loudly rather than silently coercing an unknown privilege level.
UPDATE memberships SET role = upper(role) WHERE role = lower(role);
ALTER TABLE memberships ALTER COLUMN role SET DEFAULT 'VIEWER';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM memberships WHERE role NOT IN ('OWNER','ADMIN','EDITOR','REVIEWER','PUBLISHER','VIEWER')) THEN
    RAISE EXCEPTION 'Invalid legacy membership roles present: %',
      (SELECT string_agg(DISTINCT role, ', ') FROM memberships WHERE role NOT IN ('OWNER','ADMIN','EDITOR','REVIEWER','PUBLISHER','VIEWER'));
  END IF;
END $$;
ALTER TABLE memberships ADD CONSTRAINT memberships_role_chk
  CHECK (role IN ('OWNER','ADMIN','EDITOR','REVIEWER','PUBLISHER','VIEWER'));

-- ── Database-level workspace isolation ───────────────────────────────────────
-- Composite UNIQUE targets let publication_targets prove, at the DB level, that
-- its content and account live in the SAME workspace as the target itself —
-- defense in depth behind the application's workspace-scoped queries.
ALTER TABLE content  ADD CONSTRAINT content_ws_id_uniq  UNIQUE (workspace_id, id);
ALTER TABLE accounts ADD CONSTRAINT accounts_ws_id_uniq UNIQUE (workspace_id, id);

-- Report (do not reassign) any pre-existing cross-workspace publication rows
-- before the composite foreign keys below would reject them.
DO $$
DECLARE bad_content INT; bad_account INT;
BEGIN
  SELECT count(*) INTO bad_content FROM publication_targets p JOIN content  c ON c.id = p.content_id WHERE c.workspace_id <> p.workspace_id;
  SELECT count(*) INTO bad_account FROM publication_targets p JOIN accounts a ON a.id = p.account_id WHERE a.workspace_id <> p.workspace_id;
  IF bad_content > 0 OR bad_account > 0 THEN
    RAISE EXCEPTION 'Cross-workspace publication_targets detected (% by content, % by account). Resolve manually; migration refuses to reassign ownership.', bad_content, bad_account;
  END IF;
END $$;
ALTER TABLE publication_targets ADD CONSTRAINT pubtarget_content_ws_fk
  FOREIGN KEY (workspace_id, content_id) REFERENCES content (workspace_id, id) ON DELETE CASCADE;
ALTER TABLE publication_targets ADD CONSTRAINT pubtarget_account_ws_fk
  FOREIGN KEY (workspace_id, account_id) REFERENCES accounts (workspace_id, id) ON DELETE CASCADE;

-- ── Authentication throttling (shared, DB-backed, self-expiring) ─────────────
CREATE TABLE IF NOT EXISTS auth_attempts (
  scope TEXT PRIMARY KEY,                       -- opaque key: identifier + hashed source
  attempts INT NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ                       -- NULL = not locked; always finite when set (no permanent lockout)
);

-- Private onboarding and account recovery are administrative CLI workflows in
-- Phase 02 (scripts/admin.ts) — no self-registration, no email infrastructure.
-- A tokenized invitation/recovery table is a documented future extension
-- (docs/security/SECURITY.md) deliberately NOT added here as unused schema.

-- ── Security audit events ────────────────────────────────────────────────────
-- Widen the existing events table: authentication events are not workspace-
-- scoped, and security events need an actor and a correlation id.
ALTER TABLE events ALTER COLUMN workspace_id DROP NOT NULL;
ALTER TABLE events ADD COLUMN IF NOT EXISTS actor_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE events ADD COLUMN IF NOT EXISTS correlation_id UUID;
ALTER TABLE events ADD COLUMN IF NOT EXISTS outcome TEXT;
CREATE INDEX IF NOT EXISTS events_actor_idx ON events(actor_id, created_at DESC);
