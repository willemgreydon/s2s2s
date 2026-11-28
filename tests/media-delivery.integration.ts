import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pool, q } from '../lib/server/db';
import { _resetMediaConfig } from '../lib/server/storage/config';
import { _resetStorage } from '../lib/server/storage/index';
import { ingestImageBytes } from '../lib/server/media/ingest';
import { createImageRendition } from '../lib/server/media/renditions';
import { loadObject, loadRenditionObject } from '../lib/server/media/access';
import { authorizeProviderFetch, resolveDelivery } from '../lib/server/media/delivery';
import { signPublicAsset } from '../lib/server/security';
import { encrypt } from '../lib/server/security';
import { GET as publicGet } from '../app/api/public/media/[id]/route';

// Scoped provider delivery (Task N) + private access resolution (Task M) against a
// real Postgres + local store. The public fetch route is exercised at its real
// boundary (it is cookie-free). Per-run UUIDs (obs 207).
const RUN = !!process.env.DATABASE_URL;
const skip = RUN ? false : 'set DATABASE_URL to a migrated disposable database to run';
const tag = randomUUID().slice(0, 8);
const id = { ws: randomUUID(), ws2: randomUUID(), user: randomUUID(), acct: randomUUID(), content: randomUUID(), target: randomUUID() };
let root: string, objId: string, objDigest: string, objBytes: Buffer;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const parts = (url: string) => { const u = new URL(url); return { expires: Number(u.searchParams.get('expires')), sig: u.searchParams.get('signature')! }; };
const req = (id: string, expires: number, sig: string) => publicGet(new Request(`https://cdn.example.test/api/public/media/${id}?expires=${expires}&signature=${sig}`), { params: Promise.resolve({ id }) });

before(async () => {
  if (!RUN) return;
  root = await mkdtemp(join(tmpdir(), 's2s2s-del-'));
  process.env.MEDIA_STORAGE_BACKEND = 'local';
  process.env.MEDIA_LOCAL_ROOT = root;
  process.env.PUBLIC_MEDIA_BASE_URL = 'https://cdn.example.test';
  _resetMediaConfig(); _resetStorage();
  await q(`INSERT INTO workspaces(id,slug,name) VALUES ($1,$2,'D'),($3,$4,'D2')`, [id.ws, `del-${tag}`, id.ws2, `del2-${tag}`]);
  await q(`INSERT INTO users(id,email,password_hash) VALUES ($1,$2,'x')`, [id.user, `del-${tag}@t.example`]);
  await q(`INSERT INTO accounts(id,workspace_id,provider,provider_account_id,display_name,encrypted_token,status)
           VALUES($1,$2,'instagram',$3,'IG',$4,'connected')`, [id.acct, id.ws, `pa-${tag}`, encrypt('t')]);
  await q(`INSERT INTO content(id,workspace_id,title,caption,hashtags,status) VALUES($1,$2,'T','c',ARRAY['x'],'draft')`, [id.content, id.ws]);
  objBytes = await sharp({ create: { width: 128, height: 128, channels: 3, background: { r: 10, g: 20, b: 30 } } }).jpeg().toBuffer();
  objDigest = sha(objBytes);
  const r = await ingestImageBytes({ workspaceId: id.ws, userId: id.user, bytes: objBytes });
  objId = r.object.id;
  // A publication that is being executed right now (the only state a provider fetch is authorized against).
  await q(`INSERT INTO publication_targets(id,workspace_id,content_id,account_id,status,scheduled_at,idempotency_key)
           VALUES($1,$2,$3,$4,'publishing',now(),$5)`, [id.target, id.ws, id.content, id.acct, `idem-${tag}`]);
});
after(async () => { if (RUN) { await rm(root, { recursive: true, force: true }); await q(`DELETE FROM workspaces WHERE id=ANY($1::uuid[])`, [[id.ws, id.ws2]]); await pool.end(); } });

test('provider fetch: grant → signed URL → public route serves exactly the object bytes', { skip }, async () => {
  const grant = await authorizeProviderFetch({ workspaceId: id.ws, objectId: objId, publicationTargetId: id.target, accountId: id.acct });
  const { expires, sig } = parts(grant.url);
  const resolved = await resolveDelivery(grant.id, expires, sig);
  assert.ok(resolved); assert.equal(resolved!.objectId, objId); assert.equal(resolved!.contentDigest, objDigest);
  const res = await req(grant.id, expires, sig);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(res.headers.get('Content-Type'), 'image/jpeg');
  const body = Buffer.from(await res.arrayBuffer());
  assert.equal(sha(body), objDigest, 'served exactly the committed object bytes');
});

test('provider fetch requires a currently-executing publication for the account', { skip }, async () => {
  await assert.rejects(
    authorizeProviderFetch({ workspaceId: id.ws, objectId: objId, publicationTargetId: randomUUID(), accountId: id.acct }),
    /no currently-executing publication/,
  );
});

test('a tampered signature is refused (resolve null + route 404)', { skip }, async () => {
  const grant = await authorizeProviderFetch({ workspaceId: id.ws, objectId: objId, operation: 'preview' });
  const { expires } = parts(grant.url);
  assert.equal(await resolveDelivery(grant.id, expires, 'deadbeef'), null);
  assert.equal((await req(grant.id, expires, 'deadbeef')).status, 404);
});

test('an expired grant is refused', { skip }, async () => {
  // Craft a past-expiry grant and sign it honestly; the expiry check rejects it.
  const gid = randomUUID();
  const past = Math.floor(Date.now() / 1000) - 10;
  await q(`INSERT INTO media_delivery_authorizations(id,workspace_id,object_id,operation,expires_at) VALUES($1,$2,$3,'preview',to_timestamp($4))`, [gid, id.ws, objId, past]);
  assert.equal(await resolveDelivery(gid, past, signPublicAsset(gid, past)), null);
});

test('a revoked grant is refused', { skip }, async () => {
  const grant = await authorizeProviderFetch({ workspaceId: id.ws, objectId: objId, operation: 'preview' });
  const { expires, sig } = parts(grant.url);
  await q(`UPDATE media_delivery_authorizations SET revoked_at=now() WHERE id=$1`, [grant.id]);
  assert.equal(await resolveDelivery(grant.id, expires, sig), null);
  assert.equal((await req(grant.id, expires, sig)).status, 404);
});

test('a signed expiry that does not match the stored window is refused (no extension)', { skip }, async () => {
  const grant = await authorizeProviderFetch({ workspaceId: id.ws, objectId: objId, operation: 'preview' });
  const later = parts(grant.url).expires + 3600;
  assert.equal(await resolveDelivery(grant.id, later, signPublicAsset(grant.id, later)), null);
});

test('a corrupted object is never served', { skip }, async () => {
  const grant = await authorizeProviderFetch({ workspaceId: id.ws, objectId: objId, operation: 'preview' });
  const { expires, sig } = parts(grant.url);
  const obj = await loadObject(id.ws, objId);
  await writeFile(join(root, obj!.storage_key), Buffer.from('tampered'));
  assert.equal((await req(grant.id, expires, sig)).status, 404);
  // restore for later tests
  await writeFile(join(root, obj!.storage_key), objBytes);
});

test('Task M: an object only resolves within its own workspace; a rendition binds to its source', { skip }, async () => {
  assert.ok(await loadObject(id.ws, objId), 'resolves in its workspace');
  assert.equal(await loadObject(id.ws2, objId), null, 'never resolves cross-workspace');
  const r = await createImageRendition({ workspaceId: id.ws, source: (await loadObject(id.ws, objId))! as never, preset: 'thumbnail' });
  const bound = await loadRenditionObject(id.ws, objId, r.rendition.id);
  assert.ok(bound, 'the rendition result resolves when bound to its true source');
  assert.equal(await loadRenditionObject(id.ws, randomUUID(), r.rendition.id), null, 'a rendition does not resolve against a wrong source');
});
