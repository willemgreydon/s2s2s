-- Phase 06 — Media Infrastructure, Immutable Storage & Asset Processing
--
-- This migration introduces the content-addressed media supply chain:
--   media_objects      = immutable, verified byte sequences (content-addressed,
--                        workspace-scoped, backend-agnostic: local | s3)
--   media_uploads      = the quarantine->inspection->commit upload lifecycle
--   media_renditions   = derived immutable objects with transformation provenance
--   media_processing_jobs = durable, lease-owned media processing (image/video)
--   media_delivery_authorizations = scoped, bounded provider-fetch grants
--   assets gains object_id            = bridge the existing logical asset onto an
--                                       immutable object WITHOUT a parallel system
--
-- Invariants enforced here (DB level): workspace ownership, object immutability,
-- digest format, byte-length bounds, lifecycle status domains, source/rendition
-- consistency, idempotent rendition identity, reference-safe deletion inputs.
--
-- Legacy compatibility: existing assets keep storage_path + content_digest and a
-- NULL object_id; nothing historical is rewritten; no digests are fabricated.
-- Migrations are forward-only (never edit 0001-0005).

-- ── Immutable media objects ──────────────────────────────────────────────────
-- An exact byte sequence that has been received, size-checked, hashed and
-- format-inspected, then committed to trusted storage. Born verified; never
-- mutated in place (enforced by a trigger below). Workspace-scoped dedup: the
-- same bytes in the same workspace resolve to one physical object.
CREATE TABLE IF NOT EXISTS media_objects (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  storage_backend TEXT NOT NULL CHECK (storage_backend IN ('local','s3')),
  storage_key TEXT NOT NULL,                       -- backend object key (never a raw fs path from client input)
  storage_version TEXT,                            -- S3 version id where immutable delivery requires it
  content_digest TEXT NOT NULL CHECK (content_digest ~ '^[a-f0-9]{64}$'),  -- sha256 of the committed bytes
  byte_size BIGINT NOT NULL CHECK (byte_size >= 0 AND byte_size <= 5368709120), -- <= 5 GiB hard ceiling
  mime_type TEXT NOT NULL,                         -- VERIFIED mime (from binary inspection, never client-declared)
  media_kind TEXT NOT NULL CHECK (media_kind IN ('image','video')),
  width INT CHECK (width IS NULL OR width > 0),
  height INT CHECK (height IS NULL OR height > 0),
  duration_seconds NUMERIC(10,3) CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  inspection JSONB NOT NULL DEFAULT '{}'::jsonb,   -- sanitized inspection record (no fs paths/secrets)
  status TEXT NOT NULL DEFAULT 'committed' CHECK (status IN ('committed','tombstoned')),
  tombstoned_at TIMESTAMPTZ,                        -- two-stage GC: tombstone before physical delete
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Workspace-scoped physical dedup (MEDIA-04/H): identical bytes => one object.
  -- Digest existence is NEVER exposed across workspaces (no global oracle).
  UNIQUE (workspace_id, content_digest),
  -- Backend identity is globally unique so two objects can't claim the same key.
  UNIQUE (storage_backend, storage_key),
  -- Composite target so dependents can enforce same-workspace references.
  UNIQUE (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS media_objects_ws_idx ON media_objects(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS media_objects_gc_idx ON media_objects(status, tombstoned_at)
  WHERE status = 'tombstoned';

-- Immutability (MEDIA-03): the byte-defining columns of a committed object can
-- never be silently replaced by ordinary application operations. Only the GC
-- tombstone transition (status committed->tombstoned, setting tombstoned_at) is
-- permitted; verified_at may be bumped by a re-verification pass.
CREATE OR REPLACE FUNCTION media_objects_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW.storage_backend  IS DISTINCT FROM OLD.storage_backend
  OR NEW.storage_key      IS DISTINCT FROM OLD.storage_key
  OR NEW.content_digest   IS DISTINCT FROM OLD.content_digest
  OR NEW.byte_size        IS DISTINCT FROM OLD.byte_size
  OR NEW.mime_type        IS DISTINCT FROM OLD.mime_type
  OR NEW.media_kind       IS DISTINCT FROM OLD.media_kind
  OR NEW.workspace_id     IS DISTINCT FROM OLD.workspace_id THEN
    RAISE EXCEPTION 'media_objects are immutable: byte-defining columns cannot change (object %)', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- Only forward tombstoning; never resurrect a tombstoned object to committed.
  IF OLD.status = 'tombstoned' AND NEW.status = 'committed' THEN
    RAISE EXCEPTION 'media_objects cannot be un-tombstoned (object %)', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS media_objects_immutable_trg ON media_objects;
CREATE TRIGGER media_objects_immutable_trg BEFORE UPDATE ON media_objects
  FOR EACH ROW EXECUTE FUNCTION media_objects_immutable();

-- ── Logical asset -> object bridge ───────────────────────────────────────────
-- The existing `assets` table stays the editorially-managed logical asset. We
-- bind it to an immutable object instead of forking a parallel system. Legacy
-- rows keep object_id NULL (storage_path + content_digest remain authoritative
-- until remediated). New ingestion sets object_id and the publisher prefers it.
ALTER TABLE assets ADD COLUMN IF NOT EXISTS object_id UUID;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
DO $$ BEGIN
  ALTER TABLE assets ADD CONSTRAINT assets_ws_object_fk
    FOREIGN KEY (workspace_id, object_id) REFERENCES media_objects (workspace_id, id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS assets_object_idx ON assets(object_id) WHERE object_id IS NOT NULL;

-- ── Upload lifecycle (quarantine) ────────────────────────────────────────────
-- Untrusted bytes land here first. Declared mime/filename/size are informational
-- only. An upload becomes a trusted object only after bytes are fully
-- received, re-counted, hashed and inspected (MEDIA-02).
CREATE TABLE IF NOT EXISTS media_uploads (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'created'
    CHECK (status IN ('created','uploading','quarantined','inspecting','verified','committed','rejected','failed','expired')),
  declared_mime TEXT,
  declared_filename TEXT,
  declared_size BIGINT CHECK (declared_size IS NULL OR declared_size >= 0),
  quarantine_key TEXT,                              -- temp storage key (separate namespace from committed objects)
  received_bytes BIGINT CHECK (received_bytes IS NULL OR received_bytes >= 0),
  received_digest TEXT CHECK (received_digest IS NULL OR received_digest ~ '^[a-f0-9]{64}$'),
  object_id UUID,                                   -- set on commit
  reject_reason TEXT,                               -- sanitized (never raw decoder/fs output)
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '24 hours',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT media_uploads_ws_object_fk
    FOREIGN KEY (workspace_id, object_id) REFERENCES media_objects (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS media_uploads_ws_idx ON media_uploads(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS media_uploads_gc_idx ON media_uploads(status, expires_at);

-- ── Renditions (derived immutable objects) ───────────────────────────────────
-- A rendition records its source object, the canonical transformation spec, the
-- processing implementation version, and the RESULTING immutable object (with
-- its own verified digest). Idempotent per (workspace, source, spec_digest).
CREATE TABLE IF NOT EXISTS media_renditions (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_object_id UUID NOT NULL,
  result_object_id UUID,                            -- NULL until processing completes
  preset TEXT NOT NULL,
  spec_digest TEXT NOT NULL CHECK (spec_digest ~ '^[a-f0-9]{64}$'), -- fingerprint of the canonical spec
  spec JSONB NOT NULL,                              -- the canonical transformation specification
  impl_version TEXT NOT NULL,                       -- e.g. 'sharp-0.34.1' / 'ffmpeg-7.x'
  width INT CHECK (width IS NULL OR width > 0),
  height INT CHECK (height IS NULL OR height > 0),
  duration_seconds NUMERIC(10,3) CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  format TEXT,
  codec JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Source and result must belong to the SAME workspace (MEDIA-06, no cross-ws).
  CONSTRAINT media_renditions_src_fk
    FOREIGN KEY (workspace_id, source_object_id) REFERENCES media_objects (workspace_id, id),
  CONSTRAINT media_renditions_result_fk
    FOREIGN KEY (workspace_id, result_object_id) REFERENCES media_objects (workspace_id, id),
  -- Idempotency (MEDIA-06/K): equivalent requests reuse one rendition row.
  UNIQUE (workspace_id, source_object_id, spec_digest),
  UNIQUE (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS media_renditions_src_idx ON media_renditions(source_object_id);

-- ── Durable media processing jobs ────────────────────────────────────────────
-- Lease-owned, crash-recoverable, like the publishing engine but lighter: local
-- transformations are safely repeatable when inputs are immutable and output
-- commitment is idempotent. One job per rendition (idempotent claim).
CREATE TABLE IF NOT EXISTS media_processing_jobs (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  rendition_id UUID NOT NULL,
  source_object_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','video')),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','claimed','processing','completed','retry_wait','failed','canceled')),
  lease_owner TEXT,
  lease_token UUID,
  lease_expires_at TIMESTAMPTZ,
  heartbeat_at TIMESTAMPTZ,
  attempt_count INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3,
  next_attempt_at TIMESTAMPTZ,
  stage TEXT,
  error_message TEXT,                               -- sanitized failure summary only
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT media_jobs_rendition_fk
    FOREIGN KEY (workspace_id, rendition_id) REFERENCES media_renditions (workspace_id, id) ON DELETE CASCADE,
  -- One live job per rendition: concurrent duplicate requests coalesce.
  UNIQUE (workspace_id, rendition_id)
);
CREATE INDEX IF NOT EXISTS media_jobs_due_idx ON media_processing_jobs(status, next_attempt_at)
  WHERE status IN ('queued','retry_wait');
CREATE INDEX IF NOT EXISTS media_jobs_lease_idx ON media_processing_jobs(status, lease_expires_at)
  WHERE status IN ('claimed','processing');

-- ── Provider-accessible delivery authorizations ──────────────────────────────
-- Some providers must FETCH media from a public HTTPS URL. Each authorization is
-- bound to an immutable object and a bounded window; the signed URL is DERIVED
-- (HMAC over id+object+expiry) and never stored raw. Optional binding to a
-- publication target / account / provider operation (MEDIA-09).
CREATE TABLE IF NOT EXISTS media_delivery_authorizations (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  object_id UUID NOT NULL,
  publication_target_id UUID,
  account_id UUID,
  operation TEXT NOT NULL DEFAULT 'provider_fetch' CHECK (operation IN ('provider_fetch','preview','download')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  CONSTRAINT media_delivery_object_fk
    FOREIGN KEY (workspace_id, object_id) REFERENCES media_objects (workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT media_delivery_account_fk
    FOREIGN KEY (workspace_id, account_id) REFERENCES accounts (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS media_delivery_ws_idx ON media_delivery_authorizations(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS media_delivery_object_idx ON media_delivery_authorizations(object_id);
