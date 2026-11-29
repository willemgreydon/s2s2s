'use client';
// Floating interaction primitives (EXP-02/03 §04). One architecture for every
// overlay: the modal dialog behaviour the dashboard already relied on, plus an
// anchored, viewport-aware popover built on the same conventions. No positioning
// dependency — fixed-position math + a portal cover anchor, collision and stacking.
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

const GAP = 8;    // trigger ↔ surface
const MARGIN = 10; // surface ↔ viewport edge

/**
 * Full dialog behaviour for a modal overlay: move focus in and trap Tab, dismiss
 * on Escape, restore focus to the opener on close, lock background scroll. Lifted
 * verbatim from the dashboard so every modal and the command palette share it.
 */
export function useModal(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const items = () => {
      const n = ref.current;
      return n ? Array.from(n.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter(el => el.offsetParent !== null) : [];
    };
    (ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? items()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeRef.current(); return; }
      if (e.key !== 'Tab') return;
      const f = items(); if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prevOverflow; opener?.focus?.(); };
  }, [open]);
  return ref;
}

/**
 * Lighter dismissal for a non-modal anchored popover: Escape, outside-pointer
 * (capture phase, so it beats clicks inside the surface), focus restored to the
 * trigger. No scroll lock — a popover does not seize the page.
 */
export function useFloatingDismiss(
  open: boolean,
  onClose: () => void,
  surfaceRef: React.RefObject<HTMLElement | null>,
  triggerRef: React.RefObject<HTMLElement | null>,
) {
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    // Capture phase + stopPropagation so a popover nested inside a modal (e.g. the
    // switcher within the mobile nav) consumes Escape itself — the outer dialog stays.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRef.current(); } };
    const onPointer = (e: PointerEvent) => {
      const s = surfaceRef.current, t = triggerRef.current, target = e.target as Node;
      if (s && !s.contains(target) && !(t && t.contains(target))) closeRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer, true);
      trigger?.focus?.();
    };
  }, [open, surfaceRef, triggerRef]);
}

type PopoverProps = {
  open: boolean;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLElement | null>;
  label: string;
  children: React.ReactNode;
  role?: 'dialog' | 'menu' | 'listbox';
  className?: string;
  minWidth?: number;
};

/**
 * Anchored floating surface: portalled to <body> (clean stacking context),
 * positioned under its trigger, flipped above when the room below is short, and
 * clamped inside the viewport so it never clips on a narrow phone. Repositions on
 * scroll/resize. Entrance motion is CSS-only, so prefers-reduced-motion disables it.
 */
export function Popover({ open, onClose, triggerRef, label, children, role = 'dialog', className = '', minWidth = 260 }: PopoverProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);

  // Position is written straight to the node (not React state): one DOM measure →
  // one DOM write, so scroll/resize reflow stays smooth and never re-renders.
  const reposition = useCallback(() => {
    const t = triggerRef.current, s = surfaceRef.current;
    if (!t || !s) return;
    const r = t.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const width = Math.min(Math.max(r.width, minWidth), vw - MARGIN * 2);
    const below = vh - r.bottom - GAP, above = r.top - GAP;
    const openUp = below < 240 && above > below;
    const left = Math.max(MARGIN, Math.min(r.left, vw - width - MARGIN));
    const st = s.style;
    st.position = 'fixed'; st.left = `${left}px`; st.width = `${width}px`;
    st.maxHeight = `${Math.max(160, openUp ? above : below)}px`; st.zIndex = '50';
    if (openUp) { st.bottom = `${vh - r.top + GAP}px`; st.top = 'auto'; }
    else { st.top = `${r.bottom + GAP}px`; st.bottom = 'auto'; }
    st.visibility = 'visible';
  }, [triggerRef, minWidth]);

  useLayoutEffect(() => { if (open) reposition(); }, [open, reposition]);
  useEffect(() => {
    if (!open) return;
    const h = () => reposition();
    window.addEventListener('resize', h);
    window.addEventListener('scroll', h, true);
    return () => { window.removeEventListener('resize', h); window.removeEventListener('scroll', h, true); };
  }, [open, reposition]);

  useFloatingDismiss(open, onClose, surfaceRef, triggerRef);
  useEffect(() => {
    if (!open) return;
    (surfaceRef.current?.querySelector<HTMLElement>('[data-autofocus]')
      ?? surfaceRef.current?.querySelector<HTMLElement>('button,a[href],input,[tabindex]:not([tabindex="-1"])'))?.focus();
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div ref={surfaceRef} role={role} aria-label={label} className={('floating-surface ' + className).trim()} style={{ position: 'fixed', visibility: 'hidden' }}>
      {children}
    </div>,
    document.body,
  );
}
