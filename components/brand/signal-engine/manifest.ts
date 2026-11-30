// Canonical Organic Signal Shapes — typed, validated asset registry (EXP-04 §04).
//
// The approved collection is 20 original organic signal shapes, each a
// 1280×1280 transparent PNG master, delivered as the archive named in
// ARCHIVE_NAME. The masters are NOT committed to this repo yet
// (see public/brand/organic-signals/README.md for the exact expected layout).
//
// Until the masters are present, CANONICAL_ASSETS_PRESENT stays false and the
// Signal Engine renders an explicitly-experimental procedural geometry adapter —
// never activated or labelled as approved production branding (§03).
//
// Pure module (no React/DOM) so it is unit-testable under `npm test`.

export const SIGNAL_SEMANTICS = ['source', 'synthesis', 'social', 'neutral'] as const;
export type SignalSemantic = (typeof SIGNAL_SEMANTICS)[number];

export type SignalShapeMeta = {
  /** Stable identifier, never reused or renumbered. */
  id: string;
  label: string;
  /** Expected master filename: 1280×1280 PNG, transparent background. */
  master: string;
  /** Matching vector filename: preferred runtime source, PNG master is the fallback. */
  svg: string;
  /**
   * Provisional lifecycle association. This mapping is a documented design
   * decision (docs/implementation/DECISIONS.md, EXP-04) — a development
   * convenience, NOT approved meaning assigned to the artwork geometry.
   */
  semantic: SignalSemantic;
};

export const MASTER_SIZE = 1280;
/** Responsive derivative widths generated from a master once present. */
export const RESPONSIVE_SIZES = [128, 256, 512, 1024] as const;
/** Public runtime path for canonical assets / derivatives. */
export const PUBLIC_DIR = '/brand/organic-signals';
/** Repository location for the preserved, untouched master PNGs. */
export const MASTERS_DIR = 'assets/brand/organic-signals/masters';
export const ARCHIVE_NAME = 'S2S2S_Organic_Signal_Shapes_20x_1280px.zip';

/**
 * Build-validated availability — NOT hand-edited. `scripts/validate-assets.ts`
 * (run on `prebuild` and `npm run validate-assets`) inspects the real master PNGs
 * under PUBLIC_DIR and regenerates `assets.generated.ts`; present is true ONLY
 * when all 20 masters exist and are valid 1280×1280 PNGs. A missing/partial/corrupt
 * set fails safe to false → SignalShape renders the experimental geometry adapter,
 * never a broken <img>. To activate canonical artwork: drop the masters in and
 * re-run validation; do not edit the generated flag directly.
 */
export { CANONICAL_ASSETS_PRESENT, CANONICAL_ASSET_STATUS } from './assets.generated';

// 20 canonical slots. Semantic is round-robin across the vocabulary as a
// provisional dev mapping; see DECISIONS.md EXP-04.
export const SIGNAL_SHAPES: SignalShapeMeta[] = Array.from({ length: 20 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  const id = `s2s-signal-${n}`;
  return {
    id,
    label: `Organic Signal ${n}`,
    master: `${id}-${MASTER_SIZE}.png`,
    svg: `${id}.svg`,
    semantic: SIGNAL_SEMANTICS[i % 3] as SignalSemantic, // source / synthesis / social
  };
});

/** Public URL of a shape's canonical master (valid only once present). */
export const masterPath = (id: string): string => `${PUBLIC_DIR}/${id}-${MASTER_SIZE}.png`;

/** Public URL of a shape's canonical vector (preferred runtime source). */
export const svgPath = (id: string): string => `${PUBLIC_DIR}/${id}.svg`;

/** First shape matching a semantic (stable pick for a given lifecycle slot). */
export const shapeForSemantic = (semantic: SignalSemantic): SignalShapeMeta =>
  SIGNAL_SHAPES.find((s) => s.semantic === semantic) ?? SIGNAL_SHAPES[0];

/** Deterministic shape pick from an arbitrary key (e.g. a workspace id). */
export const shapeForKey = (key: string): SignalShapeMeta => {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return SIGNAL_SHAPES[h % SIGNAL_SHAPES.length];
};

/** Returns a list of structural problems with the manifest ([] when valid). */
export function validateManifest(shapes: SignalShapeMeta[] = SIGNAL_SHAPES): string[] {
  const errors: string[] = [];
  if (shapes.length !== 20) errors.push(`expected 20 shapes, got ${shapes.length}`);
  const ids = new Set<string>();
  for (const s of shapes) {
    if (ids.has(s.id)) errors.push(`duplicate id: ${s.id}`);
    ids.add(s.id);
    if (!/^s2s-signal-\d{2}$/.test(s.id)) errors.push(`invalid id format: ${s.id}`);
    if (s.master !== `${s.id}-${MASTER_SIZE}.png`) errors.push(`${s.id}: master filename mismatch (${s.master})`);
    if (s.svg !== `${s.id}.svg`) errors.push(`${s.id}: svg filename mismatch (${s.svg})`);
    if (!SIGNAL_SEMANTICS.includes(s.semantic)) errors.push(`${s.id}: invalid semantic ${s.semantic}`);
    if (!s.label.trim()) errors.push(`${s.id}: empty label`);
  }
  return errors;
}
