'use client';
import { MOTION_MODES, type MotionMode } from './motion';
import { useMotionPreference } from './useMotionPreference';

const LABELS: Record<MotionMode, string> = {
  system: 'System',
  full: 'Full',
  reduced: 'Reduced',
  off: 'Off',
};

/**
 * Accessible control for the brand motion preference (EXP-04 §11 / M06.02 §06).
 * Native radios in a fieldset — the choice persists to localStorage via the hook
 * and applies immediately across every SignalShape/Atmosphere that reads it.
 */
export function MotionPreference({ className = '' }: { className?: string }) {
  const { mode, setMode } = useMotionPreference();
  return (
    <fieldset className={`motion-pref ${className}`.trim()}>
      <legend>Motion</legend>
      {MOTION_MODES.map((m) => (
        <label key={m}>
          <input
            type="radio"
            name="motion-pref"
            value={m}
            checked={mode === m}
            onChange={() => setMode(m)}
          />
          {LABELS[m]}
        </label>
      ))}
    </fieldset>
  );
}
