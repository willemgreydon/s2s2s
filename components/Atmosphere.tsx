'use client';
import { useEffect, useRef } from 'react';
import { useMotionPreference } from './brand/signal-engine/useMotionPreference';

/**
 * Reactive atmospheric environment (EXP-05 §07). A single fixed, decorative
 * layer behind all content: static ambient light fields + a pointer-tracked
 * spotlight. One centralized pointer listener (never one per card) writes
 * viewport-normalized coords to --mx/--my, rAF-batched (no per-frame React
 * state, no layout reads). Purely CSS/compositor-driven — the spotlight moves
 * via a GPU transform. Decorative: aria-hidden, pointer-events:none, z-index
 * below content, no document size impact.
 *
 * Intensity presets scale --atmo (set in CSS): hero > auth > overview >
 * workspace > reading. Operational surfaces get the least.
 *
 * Reduced/Off motion (useMotionPreference): no listener, static spotlight.
 * SSR-safe: renders static first, upgrades on mount.
 */
export type AtmosphereIntensity = 'hero' | 'auth' | 'overview' | 'workspace' | 'reading';

export default function Atmosphere({ intensity = 'reading' }: { intensity?: AtmosphereIntensity }) {
  const ref = useRef<HTMLDivElement>(null);
  const { motion } = useMotionPreference();
  const reactive = motion.parallax;

  useEffect(() => {
    const el = ref.current;
    if (!el || !reactive) return;
    let raf = 0, mx = 0.5, my = 0.42;
    const apply = () => {
      raf = 0;
      el.style.setProperty('--mx', mx.toFixed(4));
      el.style.setProperty('--my', my.toFixed(4));
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
    const onMove = (e: PointerEvent) => {
      if (document.hidden) return;
      mx = e.clientX / window.innerWidth;
      my = e.clientY / window.innerHeight;
      schedule();
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [reactive]);

  return (
    <div ref={ref} className={`atmosphere atmo-${intensity}`} data-static={reactive ? undefined : ''} aria-hidden="true">
      <div className="atmo-spot" />
    </div>
  );
}
