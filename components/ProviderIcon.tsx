// Provider identity registry (EXP-03 §04). Recognizable, appropriately-licensed
// provider symbols replacing two-letter abbreviations. Glyph paths + brand hex are
// read from `simple-icons` (CC0-1.0) at build time so they stay accurate; LinkedIn
// was removed from simple-icons at the brand's request, so its standard glyph is
// inlined here. Icons are decorative identity marks ONLY — never evidence of
// connection readiness (that is the account `status`, rendered separately).
import {
  siFacebook, siInstagram, siThreads, siTiktok,
  siSnapchat, siYoutube, siPinterest, siX,
} from 'simple-icons';
import type { Platform } from '@/lib/shared/providers';

type Glyph = { title: string; hex: string; path: string };
const si = (i: { title: string; hex: string; path: string }): Glyph => ({ title: i.title, hex: i.hex, path: i.path });

// Standard LinkedIn "in" glyph (24×24), inlined because simple-icons dropped it.
const LINKEDIN: Glyph = {
  title: 'LinkedIn', hex: '0A66C2',
  path: 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z',
};
// Neutral fallback — a plain dot-in-ring, never a borrowed brand emblem.
const OTHER: Glyph = { title: 'Provider', hex: 'A5AEA0', path: 'M12 2a10 10 0 100 20 10 10 0 000-20zm0 6a4 4 0 110 8 4 4 0 010-8z' };

export const PROVIDER_GLYPHS: Record<Platform, Glyph> = {
  facebook: si(siFacebook),
  instagram: si(siInstagram),
  linkedin: LINKEDIN,
  threads: si(siThreads),
  tiktok: si(siTiktok),
  snapchat: si(siSnapchat),
  youtube: si(siYoutube),
  pinterest: si(siPinterest),
  x: si(siX),
};

export function providerGlyph(id: string): Glyph {
  return PROVIDER_GLYPHS[id as Platform] ?? OTHER;
}

/**
 * Monochrome-by-default provider symbol (inherits `currentColor`). Pass `brand`
 * for the selective brand-color treatment. Decorative: labelled via `title` only.
 */
export function ProviderIcon({ id, size = 18, brand = false }: { id: string; size?: number; brand?: boolean }) {
  const g = providerGlyph(id);
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-hidden="true"
      fill={brand ? `#${g.hex}` : 'currentColor'} focusable="false">
      <title>{g.title}</title>
      <path d={g.path} />
    </svg>
  );
}
