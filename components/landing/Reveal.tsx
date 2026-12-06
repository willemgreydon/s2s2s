'use client';
import { useEffect, useRef, type ReactNode } from 'react';

/**
 * Restrained scroll-entrance for an editorial section (EXP-05B §12). Pure
 * progressive enhancement: the section renders fully visible on the server, so
 * it is readable with no JS and with no animation. On the client we only "arm"
 * (hide, to be revealed on scroll) sections that start BELOW the fold — anything
 * already in view stays visible, so there is no first-paint flash. Reduced-motion
 * is respected (and the global prefers-reduced-motion kill-switch forces the
 * armed state back to visible regardless). One IntersectionObserver per section,
 * disconnected after it fires. Never hijacks scrolling.
 */
export default function Reveal({ children, className = '', as: Tag = 'section' }:
  { children: ReactNode; className?: string; as?: 'section' | 'div' }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    // Already in / near view at mount → leave visible, do not animate (no flash).
    if (el.getBoundingClientRect().top < window.innerHeight * 0.9) return;

    el.dataset.reveal = '';
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { el.dataset.visible = ''; io.disconnect(); }
    }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <Tag ref={ref as never} className={`lx-reveal ${className}`.trim()}>
      {children}
    </Tag>
  );
}
