import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pool, q } from '../lib/server/db';
import { requirePermission } from '../lib/server/authz';
import { LocalStorage } from '../lib/server/storage/local';
import type { MediaConfig } from '../lib/server/storage/config';
import { ingestImageBytes } from '../lib/server/media/ingest';
import { loadObject, loadRenditionObject } from '../lib/server/media/access';
import { createImageRendition } from '../lib/server/media/renditions';

// Negative authorization regression for media access (§4B). The canonical
// Phase-02 matrix has NO separate media.read — media is content, gated by
// content.read, applied consistently across listing, direct retrieval and
// rendition retrieval. These tests prove direct retrieval cannot bypass that
// gate or the workspace boundary. Per-run UUIDs (obs 207).
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';

const id = { wsA: randomUUID(), wsB: randomUUID(), memberOfA: randomUUID(), outsider: randomUUID() };
const tag = randomUUID().slice(0, 8);
let root: string; let store: LocalStorage;
let objA: { id: string }; let objB: { id: string };
const img = (seed: number) => sharp({ create: { width: 48, height: 32, channels: 3, background: { r: seed % 255, g: 10, b: 90 } } }).jpeg().toBuffer();

before(async () => {
  if (!RUN) return;
  root = await mkdtemp(join(tmpdir(), 's2s2s-mauthz-'));
  const cfg: MediaConfig = { backend: 'local', localRoot: root, s3Region: 'us-east-1', s3ForcePathStyle: false, maxUploadBytes: 8 * 1024 * 1024, signedUrlTtlSeconds: 3600 };
  store = new LocalStorage(cfg);
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'A'),($3,$4,'B')`, [id.wsA, `ma-a-${tag}`, id.wsB, `ma-b-${tag}`]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES ($1,$2,'x'),($3,$4,'x')`, [id.memberOfA, `ma-m-${tag}@t.example`, id.outsider, `ma-o-${tag}@t.example`]);
  // memberOfA is a VIEWER of A only (VIEWER holds content.read); outsider has no membership anywhere.
  await q(`INSERT INTO memberships(user_id,workspace_id,role) VALUES ($1,$2,'VIEWER')`, [id.memberOfA, id.wsA]);
  objA = (await ingestImageBytes({ workspaceId: id.wsA, bytes: await img(1) }, store)).object;
  objB = (await ingestImageBytes({ workspaceId: id.wsB, bytes: await img(2) }, store)).object;
});
after(async () => { if (RUN) { await rm(root, { recursive: true, force: true }); await pool.end(); } });

test('content.read is required and workspace-scoped: a VIEWER of A may read A, but no one may read B they are not in', { skip }, async () => {
  // A VIEWER has content.read — the exact permission the media routes enforce.
  assert.equal(await requirePermission(id.memberOfA, id.wsA, 'content.read'), 'VIEWER');
  // The same user cannot pass the retrieval guard for workspace B (not a member).
  await assert.rejects(requirePermission(id.memberOfA, id.wsB, 'content.read'), /FORBIDDEN/);
  // A complete outsider is denied everywhere.
  await assert.rejects(requirePermission(id.outsider, id.wsA, 'content.read'), /FORBIDDEN/);
});

test('direct media retrieval cannot cross a workspace boundary (no cross-workspace object oracle)', { skip }, async () => {
  // Even with a valid object id, resolving it under the WRONG workspace scope yields nothing.
  assert.equal(await loadObject(id.wsB, objA.id), null, "A's object is invisible under B's scope");
  assert.equal(await loadObject(id.wsA, objB.id), null, "B's object is invisible under A's scope");
  // Correct scope resolves.
  assert.ok(await loadObject(id.wsA, objA.id));
});

test('rendition retrieval is bound to its true source and workspace', { skip }, async () => {
  const sourceA = (await loadObject(id.wsA, objA.id))!;
  const rend = await createImageRendition({ workspaceId: id.wsA, source: sourceA as never, preset: 'thumbnail' }, store);
  // The rendition resolves only as a rendition OF its real source in its real workspace…
  assert.ok(await loadRenditionObject(id.wsA, objA.id, rend.rendition.id));
  // …never attributed to a different (even same-workspace) source object…
  assert.equal(await loadRenditionObject(id.wsA, objB.id, rend.rendition.id), null);
  // …and never across a workspace boundary.
  assert.equal(await loadRenditionObject(id.wsB, objA.id, rend.rendition.id), null);
});
