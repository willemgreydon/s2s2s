'use client';
import { useMemo, useState } from 'react';
import { CANONICAL_ASSETS_PRESENT, masterPath, svgPath, type SignalSemantic, type SignalShapeMeta } from './manifest';
import { useMotionPreference } from './useMotionPreference';
import { usePointerField } from './usePointerField';

const SEMANTIC_STOPS: Record<SignalSemantic, [string, string]> = {
  source: ['#718838', '#d4f96a'],
  synthesis: ['#9fb75a', '#d4f96a'],
  social: ['#86e5ad', '#d4f96a'],
  neutral: ['#5f695b', '#d4f96a'],
};

/**
 * Deterministic organic blob path from a seed string. EXPERIMENTAL development
 * geometry only (EXP-04 §03) — a legible stand-in for the approved raster
 * masters, never presented as the canonical artwork. Bounded, closed contour;
 * no self-intersection because radii stay within [0.62, 1.0] of the base.
 */
function blobPath(seed: string, lobes = 7): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  const rand = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 1000) / 1000; };
  const cx = 50, cy = 50, base = 36;
  const pts = Array.from({ length: lobes }, (_, i) => {
    const a = (i / lobes) * Math.PI * 2;
    const r = base * (0.62 + rand() * 0.38);
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });
  // Closed Catmull-Rom → cubic Bézier for smooth, non-crossing lobes.
  let d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < lobes; i++) {
    const p0 = pts[(i - 1 + lobes) % lobes], p1 = pts[i], p2 = pts[(i + 1) % lobes], p3 = pts[(i + 2) % lobes];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
  }
  return d + ' Z';
}

function ExperimentalGeometry({ shape }: { shape: SignalShapeMeta }) {
  const d = useMemo(() => blobPath(shape.id), [shape.id]);
  const [a, b] = SEMANTIC_STOPS[shape.semantic];
  const gid = `sg-${shape.id}`;
  return (
    <svg className="signal-blob" viewBox="0 0 100 100" fill="none" data-experimental="true" aria-hidden="true">
      <defs>
        <radialGradient id={gid} cx="38%" cy="34%" r="75%">
          <stop offset="0%" stopColor={b} />
          <stop offset="100%" stopColor={a} />
        </radialGradient>
      </defs>
      <path d={d} fill={`url(#${gid})`} fillOpacity="0.92" />
      <path d={d} fill="none" stroke={b} strokeWidth="0.6" strokeOpacity="0.35" />
    </svg>
  );
}

/**
 * A single Organic Signal shape (EXP-04 §05). Decorative: hidden from assistive
 * technology (§11). Renders the canonical raster master when present, otherwise
 * the experimental geometry adapter. Pointer parallax and ambient drift run only
 * when the resolved motion preference allows (reduced/off → fully static).
 */
export function SignalShape({ shape, size = 320, className = '', canonical = CANONICAL_ASSETS_PRESENT }:
  { shape: SignalShapeMeta; size?: number; className?: string; canonical?: boolean }) {
  const { motion } = useMotionPreference();
  const ref = usePointerField(motion.parallax);
  // Preferred source is the crisp vector; on load error step down svg → png → geometry.
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  const showMaster = canonical && stage < 2;
  const src = stage === 0 ? svgPath(shape.id) : masterPath(shape.id);
  return (
    <div
      ref={ref}
      className={`signal-shape ${className}`.trim()}
      data-animate={motion.animate ? '' : undefined}
      aria-hidden="true"
      style={{ width: size, height: size }}
    >
      {showMaster ? (
        // eslint-disable-next-line @next/next/no-img-element -- fixed decorative transparent asset from /public; next/image adds no benefit here
        <img className="signal-shape-img" src={src} alt="" width={size} height={size}
          loading="lazy" draggable={false} onError={() => setStage((s) => (s + 1) as 0 | 1 | 2)} />
      ) : (
        <ExperimentalGeometry shape={shape} />
      )}
    </div>
  );
}
