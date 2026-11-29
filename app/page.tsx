import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';

export const metadata: Metadata = {
  title: 's2s2s — Social Media Automation Engine',
  description:
    'A social media automation engine that connects creative workflows, governed publishing and delivery intelligence across authorized social channels. Everything is a signal.',
  robots: { index: true, follow: true },
};

export default function Home() {
  return (
    <PublicPage atmosphere="hero">
      <section className="public-hero">
        <span className="public-badge"><span className="status-dot" aria-hidden="true" />Private / restricted access</span>
        <h1>Everything is a signal.</h1>
        <p className="lead">
          s2s2s is a social media automation engine that connects creative production,
          governed workflows, publishing and delivery feedback — from one controlled,
          multi-workspace system.
        </p>
        <p className="muted">
          s2s2s is operated as a private, invitation-only application. Access requires an
          existing workspace account; there is no public self-service sign-up.
        </p>
        <div className="public-cta">
          <a href="/login" className="primary">Sign in</a>
          <a href="/support" className="secondary">Request access &amp; support</a>
        </div>
      </section>

      <section className="public-section">
        <div className="overline">S1 · S2 · S3 — the signal lifecycle</div>
        <h2>From source, through synthesis, to social.</h2>
        <div className="signal-steps">
          <article className="signal-step">
            <div className="signal-prefix">S1</div>
            <h3>Source</h3>
            <p>Capture intent and context — briefs, assets and imported material become
              workspace-scoped content records.</p>
          </article>
          <article className="signal-step">
            <div className="signal-prefix">S2</div>
            <h3>Synthesis</h3>
            <p>Transform into channel variants, validate against each destination and route
              through review and explicit approval before anything can publish.</p>
          </article>
          <article className="signal-step">
            <div className="signal-prefix">S3</div>
            <h3>Social</h3>
            <p>Distribute approved content to authorized accounts with a durable publication
              state machine, delivery receipts and recovery — never a blind retry.</p>
          </article>
        </div>
      </section>

      <section className="public-section">
        <div className="overline">What s2s2s does</div>
        <h2>Built for controlled, accountable publishing.</h2>
        <div className="feature-grid">
          <article className="feature-card">
            <h3>Multi-workspace isolation</h3>
            <p>Every account, asset, approval and publication is scoped to a workspace and
              isolated at the database layer. Roles (owner, admin, editor, reviewer,
              publisher, viewer) gate each action.</p>
          </article>
          <article className="feature-card">
            <h3>Authorized channel connections</h3>
            <p>Social accounts are connected only through each platform&rsquo;s official OAuth flow.
              Tokens are encrypted, server-only and never exposed to the browser or logs.</p>
          </article>
          <article className="feature-card">
            <h3>Assets &amp; content organization</h3>
            <p>Media is content-addressed and verified on ingestion; content is versioned with
              immutable revisions, so an approval always binds to exact, unchanged bytes.</p>
          </article>
          <article className="feature-card">
            <h3>Content preparation &amp; validation</h3>
            <p>Draft once, adapt per channel, and validate against each destination&rsquo;s
              requirements before scheduling — with per-target preview.</p>
          </article>
          <article className="feature-card">
            <h3>Human approval controls</h3>
            <p>Publishing is approval-bound. Imported content defaults to draft; nothing reaches
              a provider without an explicit, recorded approval decision.</p>
          </article>
          <article className="feature-card">
            <h3>Scheduling &amp; delivery intelligence</h3>
            <p>Schedule in an explicit timezone and watch real per-target state — accepted,
              published, needs-reconcile or failed — backed by provider receipts.</p>
          </article>
          <article className="feature-card">
            <h3>Fail-closed publishing</h3>
            <p>Live posting is disabled by default and gated globally. A post is never marked
              published without a trustworthy provider receipt.</p>
          </article>
          <article className="feature-card">
            <h3>Security &amp; data privacy</h3>
            <p>Encrypted credentials, opaque sessions, CSRF protection, audit logging and
              workspace-scoped access. You can disconnect accounts and request data deletion.</p>
          </article>
        </div>
      </section>

      <section className="public-section">
        <div className="overline">Trust</div>
        <h2>Operated with control, not hype.</h2>
        <p>
          s2s2s uses official, documented provider APIs and respects platform policies. It does
          not scrape, bypass restrictions or auto-publish without explicit authorization.
          Provider availability reflects real implementation and approval status — a listed
          platform is not a claim of an approved partnership. See our{' '}
          <a href="/privacy">privacy policy</a>, <a href="/terms">terms of service</a> and{' '}
          <a href="/data-deletion">data deletion</a> information.
        </p>
      </section>
    </PublicPage>
  );
}
