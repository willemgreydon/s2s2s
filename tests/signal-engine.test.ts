import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SIGNAL_SHAPES, MASTER_SIZE, masterPath, shapeForKey, validateManifest,
  CANONICAL_ASSETS_PRESENT, CANONICAL_ASSET_STATUS,
} from '../components/brand/signal-engine/manifest';
import {
  resolveMotion, isMotionMode, MOTION_MODES, MOTION_STORAGE_KEY, DEFAULT_MOTION_MODE,
} from '../components/brand/signal-engine/motion';

// Manifest validation (EXP-04 §04) — the canonical asset contract.
test('manifest has exactly 20 shapes with unique, well-formed ids', () => {
  assert.equal(SIGNAL_SHAPES.length, 20);
  assert.deepEqual(validateManifest(), []);
  assert.equal(new Set(SIGNAL_SHAPES.map((s) => s.id)).size, 20);
});

// Generated availability (EXP-04 §04) — a build can't declare canonical artwork
// present unless disk truth agrees. present ⇔ all 20 masters validated ok.
test('canonical availability is build-validated and internally consistent', () => {
  assert.equal(CANONICAL_ASSET_STATUS.length, 20);
  const allOk = CANONICAL_ASSET_STATUS.every((s) => s.ok);
  assert.equal(CANONICAL_ASSETS_PRESENT, allOk);
  // An ok master must carry a checksum; a not-ok one must not fail-open with a flag.
  for (const s of CANONICAL_ASSET_STATUS) assert.equal(s.ok, s.sha256 !== null);
});

test('validateManifest catches structural defects', () => {
  const bad = [{ id: 'nope', label: '', master: 'x.jpg', svg: 'x.png', semantic: 'bogus' as never }];
  const errs = validateManifest(bad);
  assert.ok(errs.length >= 3, `expected multiple errors, got ${errs.length}`);
});

test('masterPath points at the public dir with the 1280 master', () => {
  assert.equal(masterPath('s2s-signal-03'), `/brand/organic-signals/s2s-signal-03-${MASTER_SIZE}.png`);
});

test('shapeForKey is deterministic and in-range', () => {
  const a = shapeForKey('workspace-abc');
  const b = shapeForKey('workspace-abc');
  assert.equal(a.id, b.id);
  assert.ok(SIGNAL_SHAPES.includes(a));
});

// Motion resolution (EXP-04 §11).
test('resolveMotion: reduced and off are fully static', () => {
  for (const mode of ['reduced', 'off'] as const) {
    assert.deepEqual(resolveMotion(mode, false), { animate: false, parallax: false });
    assert.deepEqual(resolveMotion(mode, true), { animate: false, parallax: false });
  }
});

test('resolveMotion: system follows the OS reduced-motion signal', () => {
  assert.deepEqual(resolveMotion('system', true), { animate: false, parallax: false });
  assert.deepEqual(resolveMotion('system', false), { animate: true, parallax: true });
});

test('resolveMotion: full always animates', () => {
  assert.deepEqual(resolveMotion('full', true), { animate: true, parallax: true });
});

test('isMotionMode guards unknown values', () => {
  assert.ok(isMotionMode('system'));
  assert.ok(!isMotionMode('spin'));
  assert.ok(!isMotionMode(null));
});

// Persistence contract (M06.03 §04). The hook round-trips the chosen mode through
// localStorage under MOTION_STORAGE_KEY and validates it with isMotionMode on reload.
// These lock the pure half of "persistence after reload" without a browser.
test('every mode survives a storage round-trip (persist → reload)', () => {
  for (const m of MOTION_MODES) {
    const stored = JSON.parse(JSON.stringify(m)); // simulate localStorage string round-trip
    assert.ok(isMotionMode(stored), `${m} must be re-accepted after reload`);
  }
});

test('a legacy/corrupt stored value is rejected, so reload keeps the default', () => {
  for (const bad of ['', 'reduce', 'none', 'true', '{}']) assert.ok(!isMotionMode(bad));
  // The fallback the hook keeps when storage is unusable is a real, static-safe mode.
  assert.ok(isMotionMode(DEFAULT_MOTION_MODE));
  assert.equal(DEFAULT_MOTION_MODE, 'system');
});

test('storage key is stable and namespaced (renaming silently drops saved prefs)', () => {
  assert.equal(MOTION_STORAGE_KEY, 's2s-motion');
});

test('explicit full overrides an OS reduced-motion signal (immediate application)', () => {
  // A user who picks Full gets motion even when the OS asks to reduce it.
  assert.deepEqual(resolveMotion('full', true), { animate: true, parallax: true });
  // ...and Off/Reduced stay static regardless of the OS signal (static fallback).
  assert.deepEqual(resolveMotion('off', false), { animate: false, parallax: false });
});
