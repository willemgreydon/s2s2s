import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHANNELS } from '../lib/shared/providers';
import { PROVIDER_GLYPHS, providerGlyph } from '../components/ProviderIcon';

test('every channel has a recognizable provider glyph with a real path',()=>{
  for (const ch of CHANNELS) {
    const g = providerGlyph(ch.id);
    assert.ok(g.path.length > 20, `${ch.id} glyph path missing`);
    assert.ok(/^[0-9a-fA-F]{6}$/.test(g.hex), `${ch.id} brand hex invalid`);
  }
});
test('registry keys match the CHANNELS set exactly',()=>{
  assert.deepEqual(Object.keys(PROVIDER_GLYPHS).sort(), CHANNELS.map(c=>c.id).sort());
});
test('LinkedIn glyph is inlined (not the neutral fallback)',()=>{
  assert.equal(providerGlyph('linkedin').title,'LinkedIn');
});
test('unknown providers fall back to the neutral mark, never throw',()=>{
  const g = providerGlyph('mastodon');
  assert.equal(g.title,'Provider');
  assert.ok(g.path.length > 20);
});
