'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_MOTION_MODE, MOTION_STORAGE_KEY, type MotionMode, type MotionState,
  isMotionMode, resolveMotion,
} from './motion';

const REDUCE_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Persistent, system-aware motion preference for brand motion (EXP-04 §11).
 * Returns the chosen mode, a setter (persisted to localStorage), and the
 * resolved {animate, parallax} state. SSR-safe: starts static, upgrades on mount.
 */
export function useMotionPreference(): { mode: MotionMode; setMode: (m: MotionMode) => void; motion: MotionState } {
  const [mode, setModeState] = useState<MotionMode>(DEFAULT_MOTION_MODE);
  const [systemReduced, setSystemReduced] = useState(true); // assume reduced until measured

  // One-time mount sync from localStorage + matchMedia (client-only external
  // state), so it must read and set in an effect — matches the house pattern.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(MOTION_STORAGE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (isMotionMode(stored)) setModeState(stored);
    } catch { /* storage unavailable — keep default */ }
    const mq = window.matchMedia(REDUCE_QUERY);
    const sync = () => setSystemReduced(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const setMode = useCallback((m: MotionMode) => {
    setModeState(m);
    try { localStorage.setItem(MOTION_STORAGE_KEY, m); } catch { /* ignore */ }
  }, []);

  return { mode, setMode, motion: resolveMotion(mode, systemReduced) };
}
