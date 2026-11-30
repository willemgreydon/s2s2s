import { SignalShape, shapeForSemantic } from '@/components/brand/signal-engine';

/**
 * Flagship hero artwork (EXP-05B §06). An intentionally-authored, NON-canonical
 * filament composition: fine computational signal lines that converge from the
 * source edge, braid through a synthesis core and fan out toward social
 * distribution — layered over two spatially-offset organic silhouettes for
 * optical depth. SVG/CSS only; no Canvas/WebGL.
 *
 * The approved 1280px raster masters are absent (manifest CANONICAL_ASSETS_PRESENT
 * is false), so the silhouettes fall back to the experimental geometry adapter and
 * this whole layer is explicitly separate from the approved asset registry (§06).
 * Fully decorative: aria-hidden, pointer-events:none. Pointer parallax lives on the
 * silhouette islands (usePointerField); the filament field gets a slow ambient
 * drift that the global prefers-reduced-motion kill-switch disables.
 *
 * Filament paths are hand-authored (not generated) so the composition reads as
 * deliberate and carries no runtime geometry logic.
 */
const FILAMENTS: { d: string; o: number; w: number }[] = [
  { d: 'M-30 70 C150 40 250 250 330 270 S560 230 680 110', o: 0.95, w: 2.1 },
  { d: 'M-30 150 C140 130 240 275 330 282 S540 268 680 210', o: 0.8, w: 1.7 },
  { d: 'M-30 235 C120 250 240 282 330 288 S545 290 680 300', o: 1, w: 2.6 },
  { d: 'M-30 325 C150 345 245 300 330 292 S545 300 680 160', o: 0.7, w: 1.6 },
  { d: 'M-30 405 C135 425 245 305 330 296 S555 330 680 420', o: 0.85, w: 1.9 },
  { d: 'M-30 490 C150 500 250 320 330 300 S540 360 680 520', o: 0.62, w: 1.5 },
  { d: 'M-30 20 C170 -10 260 235 330 268 S575 205 680 40', o: 0.6, w: 1.3 },
];

const NODES: { cx: number; cy: number; r: number }[] = [
  { cx: 330, cy: 285, r: 4.2 },
  { cx: 268, cy: 262, r: 2.4 },
  { cx: 402, cy: 300, r: 2.8 },
  { cx: 150, cy: 210, r: 1.9 },
  { cx: 520, cy: 268, r: 2.2 },
  { cx: 596, cy: 180, r: 1.7 },
];

export default function HeroArtwork() {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="hero-art-glow" />
      <div className="hero-art-sils">
        <SignalShape shape={shapeForSemantic('source')} size={440} className="hero-sil hero-sil-a" />
        <SignalShape shape={shapeForSemantic('social')} size={300} className="hero-sil hero-sil-b" />
      </div>
      <svg className="hero-filaments" viewBox="0 0 650 540" fill="none" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="hero-fil" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#6c7a4a" stopOpacity="0.35" />
            <stop offset="20%" stopColor="#8fae44" />
            <stop offset="55%" stopColor="#d4f96a" />
            <stop offset="88%" stopColor="#9fe6b4" />
            <stop offset="100%" stopColor="#86e5ad" stopOpacity="0.3" />
          </linearGradient>
          <radialGradient id="hero-core" cx="50%" cy="53%" r="50%">
            <stop offset="0%" stopColor="#d4f96a" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#d4f96a" stopOpacity="0" />
          </radialGradient>
          <filter id="hero-blur" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3.2" />
          </filter>
        </defs>
        <g className="hero-fil-group">
          {/* Static soft glow underlay (never animated) — gives filaments light without blur on the compositor. */}
          <g filter="url(#hero-blur)" opacity="0.5">
            {FILAMENTS.map((f, i) => (
              <path key={i} d={f.d} stroke="url(#hero-fil)" strokeWidth={f.w * 2} strokeOpacity={f.o * 0.6} strokeLinecap="round" />
            ))}
          </g>
          <circle cx="330" cy="285" r="70" fill="url(#hero-core)" />
          {/* Crisp filaments. */}
          {FILAMENTS.map((f, i) => (
            <path key={i} d={f.d} stroke="url(#hero-fil)" strokeWidth={f.w} strokeOpacity={f.o} strokeLinecap="round" />
          ))}
          {NODES.map((n, i) => (
            <circle key={i} cx={n.cx} cy={n.cy} r={n.r} fill="#eaffb0" fillOpacity={0.95} />
          ))}
        </g>
      </svg>
    </div>
  );
}
