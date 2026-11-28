import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { renderImage, imageSpec, specDigest } from '../lib/server/media/renditions';

// Real sharp transforms on generated fixtures (no mocks, no private assets). We
// verify the OUTPUT bytes: actual decoded dimensions, format, orientation baked
// in, and EXIF stripped — not that sharp was merely invoked.

const solid = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 120, g: 60, b: 30 } } });

test('thumbnail: bounded resize, webp output, decodable', async () => {
  const src = await solid(2000, 1000).jpeg().toBuffer();
  const r = await renderImage(src, imageSpec('thumbnail'));
  assert.equal(r.format, 'webp');
  assert.ok(r.width <= 320 && r.height <= 320, `within 320: ${r.width}x${r.height}`);
  const m = await sharp(r.bytes).metadata();           // output actually decodes
  assert.equal(m.format, 'webp');
  assert.equal(m.width, r.width); assert.equal(m.height, r.height);
});

test('preview: larger bound, aspect preserved', async () => {
  const r = await renderImage(await solid(4000, 2000).png().toBuffer(), imageSpec('preview'));
  assert.ok(r.width <= 1280 && r.height <= 1280);
  assert.equal(r.width, 1280); assert.equal(r.height, 640);   // 2:1 preserved
});

test('no enlargement: a source smaller than the preset is not upscaled', async () => {
  const r = await renderImage(await solid(100, 80).jpeg().toBuffer(), imageSpec('preview'));
  assert.equal(r.width, 100); assert.equal(r.height, 80);
});

test('orientation normalized: EXIF orientation 6 is baked into pixels', async () => {
  // 120x40 tagged orientation 6 (rotate 90° on display) → rendered 40 wide x 120 tall.
  const src = await solid(120, 40).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const r = await renderImage(src, imageSpec('preview'));
  assert.ok(r.height > r.width, `rotated portrait: ${r.width}x${r.height}`);
  assert.equal(r.width, 40); assert.equal(r.height, 120);
});

test('metadata minimized: output carries no EXIF and a neutral orientation', async () => {
  const src = await solid(300, 300).withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'secret-owner' } } }).jpeg().toBuffer();
  const r = await renderImage(src, imageSpec('thumbnail'));
  const m = await sharp(r.bytes).metadata();
  assert.equal(m.exif, undefined, 'EXIF block stripped');
  assert.ok(m.orientation === undefined || m.orientation === 1, 'orientation reset to upright');
});

test('spec digest is stable and preset-sensitive', async () => {
  assert.equal(specDigest(imageSpec('thumbnail')), specDigest(imageSpec('thumbnail')));
  assert.notEqual(specDigest(imageSpec('thumbnail')), specDigest(imageSpec('preview')));
  assert.match(specDigest(imageSpec('preview')), /^[a-f0-9]{64}$/);
});
