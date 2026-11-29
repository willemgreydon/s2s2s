'use client';
import { useEffect, useRef } from 'react';

/**
 * Bounded pointer-relative parallax (EXP-04 §06, §10).
 *
 * Writes normalized pointer offset (-1..1) to CSS custom properties --px/--py
 * on the ref element; CSS maps them to a small composited translate/rotate.
 * - No per-frame React state (writes styles via a ref, batched in rAF).
 * - No per-frame layout: the element rect is cached and refreshed only on
 *   scroll/resize and intersection changes.
 * - Pauses when offscreen (IntersectionObserver) or the tab is hidden.
 * - Fully cleans up listeners, the observer and any pending rAF.
 * Returns a no-op ref when disabled (reduced/off motion).
 */
export function usePointerField(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;

    let raf = 0;
    let visible = true;
    let nx = 0, ny = 0;
    let rect = el.getBoundingClientRect();

    const apply = () => {
      raf = 0;
      el.style.setProperty('--px', nx.toFixed(3));
      el.style.setProperty('--py', ny.toFixed(3));
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
    const clamp = (v: number) => (v < -1 ? -1 : v > 1 ? 1 : v);
    const reset = () => { nx = 0; ny = 0; schedule(); };
    const measure = () => { rect = el.getBoundingClientRect(); };

    const onMove = (e: PointerEvent) => {
      if (!visible || rect.width === 0) return;
      nx = clamp((e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2));
      ny = clamp((e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2));
      schedule();
    };
    const onVis = () => { if (document.hidden) reset(); };

    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      rect = entry.boundingClientRect;
      if (!visible) reset();
    }, { threshold: 0 });
    io.observe(el);

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    document.addEventListener('visibilitychange', onVis);

    return () => {
      io.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      document.removeEventListener('visibilitychange', onVis);
      if (raf) cancelAnimationFrame(raf);
      el.style.removeProperty('--px');
      el.style.removeProperty('--py');
    };
  }, [enabled]);
  return ref;
}
