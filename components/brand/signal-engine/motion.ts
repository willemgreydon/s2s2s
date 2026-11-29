// Motion preference resolution for the Organic Signal Engine (EXP-04 §11).
// Pure + framework-free so it is unit-testable; the React binding lives in
// useMotionPreference.ts.

export const MOTION_MODES = ['system', 'full', 'reduced', 'off'] as const;
export type MotionMode = (typeof MOTION_MODES)[number];

export const MOTION_STORAGE_KEY = 's2s-motion';
export const DEFAULT_MOTION_MODE: MotionMode = 'system';

export type MotionState = {
  /** Idle/ambient brand animation may run. */
  animate: boolean;
  /** Pointer-relative parallax/attraction may run. */
  parallax: boolean;
};

/**
 * Resolve the effective motion behaviour.
 * - `system` follows the OS prefers-reduced-motion signal.
 * - `reduced` and `off` are fully static (functionally complete, no motion).
 * Only `full` (explicit or system-with-no-reduction) enables animation.
 */
export function resolveMotion(mode: MotionMode, systemPrefersReduced: boolean): MotionState {
  const effective = mode === 'system' ? (systemPrefersReduced ? 'reduced' : 'full') : mode;
  const on = effective === 'full';
  return { animate: on, parallax: on };
}

export const isMotionMode = (v: unknown): v is MotionMode =>
  typeof v === 'string' && (MOTION_MODES as readonly string[]).includes(v);
