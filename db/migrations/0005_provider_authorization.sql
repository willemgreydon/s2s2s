-- 0005_provider_authorization: Phase 05 provider authorization, credential vault
-- and the durable multi-stage provider operation journal. Forward-only; the
-- migration runner wraps this file in its own transaction (no BEGIN/COMMIT here).
-- Any RAISE below aborts and rolls back the whole file — used to REPORT, never
-- silently repair, invalid historical data (same discipline as 0002/0004).
--
-- New entities (see docs/engineering/PROVIDER-AUTHORIZATION.md, CREDENTIAL-VAULT.md,
-- DECISIONS D37–D52):
--   provider_authorization_transactions = durable, single-use OAuth transactions
--   provider_grants                      = per-authorizing-user authorization grants
--   provider_credentials                 = versioned, context-bound encrypted vault
--   provider_capabilities                = account-specific capability evidence
--   provider_operations                  = the multi-stage provider operation journal
-- accounts is EVOLVED (grant link, client-config scoping, stable-identity lock),
-- never replaced — Phase 03/04 destination identity (accounts.id) is preserved.

-- ── Durable OAuth authorization transactions (supersedes oauth_states) ──────────
-- Short-lived, single-use, bound to the exact initiating user+session+provider+
-- client config. State is stored only as a digest; the PKCE verifier is stored
-- ENCRYPTED (vault v2 envelope) and never in plaintext. oauth_states is retired
-- (left in place, unused, to avoid a destructive drop of legacy rows).
CREATE TABLE IF NOT EXISTS provider_authorization_transactions (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,                 -- binds the callback to the initiating session
  provider TEXT NOT NULL,                     -- registry provider id (facebook/instagram/linkedin/...)
  strategy TEXT NOT NULL,                     -- authorization strategy id (meta_facebook_login/linkedin_oidc/...)
  client_config_id TEXT NOT NULL,             -- which provider app configuration initiated this
  redirect_uri TEXT NOT NULL,                 -- the exact callback URI used (trusted-config derived)
  scopes TEXT[] NOT NULL DEFAULT '{}',        -- server-policy scopes requested
  state_hash TEXT NOT NULL,                   -- sha256 of the random state (never the plaintext)
  pkce_verifier_enc TEXT,                     -- encrypted PKCE verifier (NULL where unsupported)
  reconnect_account_id UUID,                  -- set for a reauthorization of an existing account
  post_auth_dest TEXT NOT NULL DEFAULT '/app?view=channels',  -- allow-listed internal destination only
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','consumed','exchanged','failed','expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  UNIQUE (state_hash),
  FOREIGN KEY (workspace_id, reconnect_account_id) REFERENCES accounts (workspace_id, id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS provider_authz_tx_expiry_idx ON provider_authorization_transactions(expires_at)
  WHERE status = 'pending';

-- ── Authorization grants (one authorizing user → possibly many destinations) ───
CREATE TABLE IF NOT EXISTS provider_grants (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  strategy TEXT NOT NULL,
  client_config_id TEXT NOT NULL,
  subject TEXT NOT NULL,                       -- authorizing external user id (fb user id / li sub)
  granted_scopes TEXT[] NOT NULL DEFAULT '{}', -- scopes the provider actually reported, when known
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','needs_reauth','revoked','disconnected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, provider, client_config_id, subject)
);

-- ── Credential vault (versioned, authenticated, context-bound envelopes) ───────
-- Holds the secret material accounts has no column for: the authorizing user
-- grant token and provider refresh tokens. Account access tokens remain in
-- accounts.encrypted_token (the worker's canonical store, now a vault envelope).
-- Every row's token_envelope is AES-256-GCM with AAD bound to (workspace, provider,
-- category, credential id, grant/account) — a valid envelope copied into another
-- row fails authentication (AUTH-07). cred_version is a compare-and-swap fence for
-- concurrent refresh (AUTH-11).
CREATE TABLE IF NOT EXISTS provider_credentials (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('user_grant','account_token','refresh_token')),
  grant_id UUID,
  account_id UUID,
  token_envelope TEXT NOT NULL,                -- v2:<kid>:<iv>:<tag>:<ct> (AAD-bound) — never plaintext
  cred_version INT NOT NULL DEFAULT 1,         -- bumped on every rotation/refresh; CAS fence
  schema_version INT NOT NULL DEFAULT 1,
  granted_scopes TEXT[] NOT NULL DEFAULT '{}',
  scope_verified BOOLEAN NOT NULL DEFAULT false,
  issued_at TIMESTAMPTZ,
  access_expires_at TIMESTAMPTZ,               -- NULL = unknown, NOT "never expires"
  refresh_expires_at TIMESTAMPTZ,
  state TEXT NOT NULL DEFAULT 'unknown'
    CHECK (state IN ('valid','expiring','expired','refresh_required','refreshing','needs_reauth','revoked','disconnected','unknown')),
  last_validated_at TIMESTAMPTZ,
  last_refresh_at TIMESTAMPTZ,
  last_failure_code TEXT,
  refresh_lease_owner TEXT,                     -- a refresh in progress owns the row…
  refresh_lease_token UUID,                     -- …fenced by this token
  refresh_lease_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, grant_id)   REFERENCES provider_grants (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, account_id) REFERENCES accounts (workspace_id, id) ON DELETE CASCADE,
  CHECK (grant_id IS NOT NULL OR account_id IS NOT NULL)
);
-- At most one live credential per (grant/account, category).
CREATE UNIQUE INDEX IF NOT EXISTS provider_credentials_grant_cat_idx
  ON provider_credentials(grant_id, category) WHERE grant_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS provider_credentials_account_cat_idx
  ON provider_credentials(account_id, category) WHERE account_id IS NOT NULL;

-- ── Discovered accounts (post-exchange, pre-selection; bound to a transaction) ─
-- After code exchange we DISCOVER the accounts the grant can reach, but connect
-- none automatically (Task K). The user explicitly selects which to add — critical
-- when an authorizing user manages multiple brands/workspaces. Per-destination
-- tokens are sealed here and opened only when a selection is persisted.
CREATE TABLE IF NOT EXISTS provider_discovered_accounts (
  id UUID PRIMARY KEY,
  transaction_id UUID NOT NULL REFERENCES provider_authorization_transactions(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_account_id TEXT NOT NULL,
  account_type TEXT NOT NULL,
  display_name TEXT NOT NULL,
  username TEXT,
  grant_id UUID,
  token_envelope TEXT,                          -- sealed per-destination token (AAD-bound to this discovery row)
  granted_scopes TEXT[] NOT NULL DEFAULT '{}',
  selected_account_id UUID,                      -- set when the user connects this one
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (transaction_id, external_account_id)
);
CREATE INDEX IF NOT EXISTS provider_discovered_tx_idx ON provider_discovered_accounts(transaction_id);

-- ── Account-specific capability evidence (unknown by default; AUTH-08) ─────────
CREATE TABLE IF NOT EXISTS provider_capabilities (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id UUID NOT NULL,
  capability TEXT NOT NULL,                     -- text_post / single_image / carousel / video / ...
  state TEXT NOT NULL DEFAULT 'unknown'
    CHECK (state IN ('supported','unsupported','unknown','requires_permission','requires_app_review','requires_reauth','temporarily_unavailable')),
  evidence_source TEXT,                         -- how we learned this (scope_grant / provider_probe / adapter_static)
  api_version TEXT,
  granted_scopes TEXT[] NOT NULL DEFAULT '{}',
  reason TEXT,
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,                       -- evidence staleness, when applicable
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, capability),
  FOREIGN KEY (workspace_id, account_id) REFERENCES accounts (workspace_id, id) ON DELETE CASCADE
);

-- ── Durable multi-stage provider operation journal (Phase 04 handover item) ────
-- A logical publication may require several external operations (media upload,
-- container creation, processing, publish, verify). Each is a durable row keyed
-- by a worker-independent op_key so a new execution attempt resumes from the
-- persisted intermediate evidence instead of repeating a side effect (AUTH-13).
CREATE TABLE IF NOT EXISTS provider_operations (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  publication_id UUID NOT NULL,                 -- publication_targets.id
  attempt_id UUID,                              -- the attempt that last touched it (informational)
  provider TEXT NOT NULL,
  account_id UUID NOT NULL,
  op_key TEXT NOT NULL,                         -- STABLE logical identity (resume keys on this)
  op_type TEXT NOT NULL
    CHECK (op_type IN ('local_prepare','remote_inspect','upload_init','media_prepare','remote_process','publish','verify','reconcile')),
  seq INT NOT NULL DEFAULT 0,
  depends_on TEXT,                              -- op_key of a prerequisite, if any
  intent_at TIMESTAMPTZ NOT NULL DEFAULT now(), -- durable intent recorded BEFORE the external call
  state TEXT NOT NULL DEFAULT 'intended'
    CHECK (state IN ('intended','in_progress','succeeded','failed','ambiguous')),
  certainty TEXT CHECK (certainty IN ('executed','not_executed','unknown')),
  request_fingerprint TEXT,                     -- detects an identical re-issue
  idempotency_key TEXT,                         -- provider-supported idempotency, where available
  external_ref TEXT,                            -- upload session / container / asset id
  result_meta JSONB NOT NULL DEFAULT '{}'::jsonb, -- sanitized only; no secrets
  lease_owner TEXT,                             -- fenced to the owning execution…
  lease_token UUID,                             -- …by the publication's current lease token
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (publication_id, op_key),              -- one row per logical operation per publication
  FOREIGN KEY (workspace_id, publication_id) REFERENCES publication_targets (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, account_id)      REFERENCES accounts (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS provider_operations_pub_idx ON provider_operations(publication_id, seq);

-- ── Evolve accounts: grant link, client-config scoping, stable-identity lock ───
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS grant_id UUID;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS client_config_id TEXT;        -- provider app config that owns this id-space
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS capabilities_verified_at TIMESTAMPTZ;
-- grant link (composite workspace FK: an account can only point at a grant in its
-- own workspace). NULL grant_id is allowed (legacy accounts / member-level grants).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints
                 WHERE constraint_name = 'accounts_grant_ws_fk') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_grant_ws_fk
      FOREIGN KEY (workspace_id, grant_id) REFERENCES provider_grants (workspace_id, id) ON DELETE SET NULL;
  END IF;
END $$;

-- Constrain accounts.status to the connection lifecycle (report bad legacy first).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM accounts WHERE status NOT IN
      ('connected','connected_unverified','needs_reauth','disconnected','revoked','access_restricted')) THEN
    RAISE EXCEPTION 'Unexpected legacy account status present: %',
      (SELECT string_agg(DISTINCT status, ', ') FROM accounts WHERE status NOT IN
        ('connected','connected_unverified','needs_reauth','disconnected','revoked','access_restricted'));
  END IF;
END $$;
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_status_chk;
ALTER TABLE accounts ADD CONSTRAINT accounts_status_chk CHECK (status IN
  ('connected','connected_unverified','needs_reauth','disconnected','revoked','access_restricted'));

-- Stable external destination identity (AUTH-09 / Task L): reauthorization updates
-- credentials, never the external account an approved publication is bound to. The
-- provider, external id and workspace of an account row are IMMUTABLE after insert.
CREATE OR REPLACE FUNCTION reject_account_identity_change() RETURNS trigger AS $$
BEGIN
  IF NEW.provider_account_id <> OLD.provider_account_id
     OR NEW.provider <> OLD.provider
     OR NEW.workspace_id <> OLD.workspace_id THEN
    RAISE EXCEPTION 'account external identity is immutable (id=%, provider=%, external=%); reauthorize updates credentials only',
      OLD.id, OLD.provider, OLD.provider_account_id;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS accounts_identity_immutable ON accounts;
CREATE TRIGGER accounts_identity_immutable BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION reject_account_identity_change();

-- Legacy accounts keep their v1 encrypted_token and NULL grant_id. The worker
-- credential resolver (lib/server/credentials.ts) treats a legacy v1 envelope as
-- usable-but-unverified and flags reauthorization if it cannot be opened — it is
-- never replaced with a placeholder token (Task H). No credential material is
-- fabricated or migrated in SQL (keys are not available to the database).
