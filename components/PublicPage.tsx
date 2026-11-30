import type { ReactNode } from 'react';
import Link from 'next/link';
import Atmosphere, { type AtmosphereIntensity } from './Atmosphere';
import { MotionPreference } from './brand/signal-engine';

/**
 * Shared chrome for the unauthenticated public surface (landing + legal/support).
 * Server component wrapping the decorative client Atmosphere layer. The
 * authenticated application lives at /app and is never rendered here.
 */
export default function PublicPage({ children, atmosphere = 'reading' }: { children: ReactNode; atmosphere?: AtmosphereIntensity }) {
  return (
    <div className="public-shell">
      <Atmosphere intensity={atmosphere} />
      <header className="public-head">
        <div className="public-nav material floating edge-light">
          <Link href="/" className="wordmark" aria-label="s2s2s — home">s2s2s<span>.</span></Link>
          <nav className="public-head-nav" aria-label="Primary">
            <Link href="/support">Support</Link>
            <Link href="/login" className="primary small">Sign in</Link>
          </nav>
        </div>
      </header>
      <main className="public-main">{children}</main>
      <footer className="public-foot">
        <span className="top-logo wordmark">s2s2s<span>.</span></span>
        <nav aria-label="Legal and support">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/data-deletion">Data deletion</Link>
          <Link href="/imprint">Imprint</Link>
          <Link href="/support">Support</Link>
        </nav>
        <MotionPreference />
        <small className="muted">A Mitterberger:Lab product · Private / restricted access</small>
      </footer>
    </div>
  );
}
