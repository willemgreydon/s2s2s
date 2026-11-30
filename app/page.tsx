import type { CSSProperties } from 'react';
import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';
import HeroArtwork from '@/components/landing/HeroArtwork';
import SignalLifecycle from '@/components/landing/SignalLifecycle';
import Reveal from '@/components/landing/Reveal';

export const metadata: Metadata = {
  title: 's2s2s — Social Media Automation Engine',
  description:
    'A social media automation engine that connects creative workflows, governed publishing and delivery intelligence across authorized social channels. Everything is a signal.',
  robots: { index: true, follow: true },
};

// Real, implemented capabilities (Phases 01–06). Every claim here is preserved
// from the prior public page; `cols` drives the deliberately-asymmetric editorial
// grid, and `feature` promotes the three load-bearing claims. `note` carries the
// honest provider-availability + fail-closed disclosures (§09, §10, §13).
const CAPABILITIES: { n: string; title: string; body: string; cols: number; feature?: boolean }[] = [
  {
    n: '01', title: 'Multi-workspace orchestration', cols: 4, feature: true,
    body: 'Every account, asset, approval and publication is scoped to a workspace and isolated at the database layer. Roles — owner, admin, editor, reviewer, publisher, viewer — gate each action. One system for multiple brand environments.',
  },
  {
    n: '02', title: 'Authorized channel connections', cols: 2,
    body: 'Social accounts are connected only through each platform’s official OAuth flow. Tokens are encrypted, server-only and never exposed to the browser or logs.',
  },
  {
    n: '03', title: 'Editorial content creation', cols: 2,
    body: 'Draft once, adapt per channel, and validate against each destination’s requirements before scheduling — with per-target preview.',
  },
  {
    n: '04', title: 'Assets & content organization', cols: 2,
    body: 'Media is content-addressed and verified on ingestion; content is versioned with immutable revisions, so an approval always binds to exact, unchanged bytes.',
  },
  {
    n: '05', title: 'Controlled creativity — human approval', cols: 3, feature: true,
    body: 'Publishing is approval-bound. Imported content defaults to draft; nothing reaches a provider without an explicit, recorded approval decision tied to an enumerated set of accounts.',
  },
  {
    n: '06', title: 'Scheduling & delivery feedback', cols: 3,
    body: 'Schedule in an explicit timezone and watch real per-target state — accepted, published, needs-reconcile or failed — backed by provider receipts, not optimistic guesses.',
  },
  {
    n: '07', title: 'Traceable distribution — fail-closed', cols: 3, feature: true,
    body: 'Live posting is disabled by default and gated globally. A post is never marked published without a trustworthy provider receipt, and an unknown outcome is never blindly retried.',
  },
  {
    n: '08', title: 'Security & data privacy', cols: 3,
    body: 'Encrypted credentials, opaque sessions, CSRF protection, audit logging and workspace-scoped access. You can disconnect accounts and request data deletion at any time.',
  },
];

export default function Home() {
  return (
    <PublicPage atmosphere="hero">
      {/* 01 — Everything is a signal. */}
      <section className="lx-hero" aria-labelledby="hero-title">
        <div className="lx-hero-copy">
          <span className="public-badge"><span className="status-dot" aria-hidden="true" />Private / restricted access</span>
          <h1 id="hero-title" className="lx-headline">
            Everything<br />is a <em>signal.</em>
          </h1>
          <p className="lx-lead">
            s2s2s is a social media automation engine that connects creative production,
            governed workflows, publishing and delivery feedback — from one controlled,
            multi-workspace system.
          </p>
          <p className="lx-access muted">
            Operated as a private, invitation-only application. Access requires an existing
            workspace account; there is no public self-service sign-up.
          </p>
          <div className="lx-cta">
            <a href="/login" className="primary">Sign in</a>
            <a href="/support" className="secondary">Request access &amp; support</a>
          </div>
          <ul className="lx-annot" aria-hidden="true">
            <li>S1 · S2 · S3</li>
            <li>OAuth-only</li>
            <li>fail-closed</li>
          </ul>
        </div>
        <div className="lx-hero-stage">
          <HeroArtwork />
        </div>
      </section>

      {/* 02 — From source through synthesis to social. */}
      <Reveal className="lx-sec lx-sec-cycle" aria-labelledby="cycle-title">
        <div className="lx-sec-head">
          <span className="overline">02 — the signal lifecycle</span>
          <h2 id="cycle-title">From source, through synthesis, to social.</h2>
          <p className="lx-sec-sub">
            Three stages, one continuous signal — convergence, transformation, propagation.
            Select a stage to follow it through.
          </p>
        </div>
        <SignalLifecycle />
      </Reveal>

      {/* 03 / 04 / 05 — one system, controlled creativity, traceable distribution. */}
      <Reveal className="lx-sec lx-sec-cap" aria-labelledby="cap-title">
        <div className="lx-sec-head">
          <span className="overline">03 — one system, many brand environments</span>
          <h2 id="cap-title">Built for controlled, accountable publishing.</h2>
          <p className="lx-sec-sub">
            Not a feature checklist — a governed pipeline. Each capability below is implemented
            and enforced, from database-level isolation to receipt-backed delivery.
          </p>
        </div>
        <div className="lx-cap-grid">
          {CAPABILITIES.map((c) => (
            <article
              key={c.n}
              className={`lx-cap material${c.feature ? ' edge-light lx-cap-feature' : ''}`}
              style={{ '--cols': c.cols } as CSSProperties}
            >
              <span className="lx-cap-n">{c.n}</span>
              <h3>{c.title}</h3>
              <p>{c.body}</p>
            </article>
          ))}
        </div>
      </Reveal>

      {/* 06 — Trust & private access. */}
      <Reveal className="lx-sec lx-sec-trust" aria-labelledby="trust-title">
        <div className="lx-sec-head">
          <span className="overline">06 — trust &amp; private access</span>
          <h2 id="trust-title">Operated with control, not hype.</h2>
        </div>
        <p className="lx-trust-copy">
          s2s2s uses official, documented provider APIs and respects platform policies. It does
          not scrape, bypass restrictions or auto-publish without explicit authorization.
          Provider availability reflects real implementation and approval status — a listed
          platform is not a claim of an approved partnership. See our{' '}
          <a href="/privacy">privacy policy</a>, <a href="/terms">terms of service</a> and{' '}
          <a href="/data-deletion">data deletion</a> information.
        </p>
      </Reveal>
    </PublicPage>
  );
}
