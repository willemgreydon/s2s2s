import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';

export const metadata: Metadata = {
  title: 'Privacy Policy — s2s2s',
  description: 'How s2s2s handles account, workspace, content and connected-platform data.',
  robots: { index: true, follow: true },
};

export default function Privacy() {
  return (
    <PublicPage>
      <article className="prose">
        <div className="overline">Legal</div>
        <h1>Privacy Policy</h1>
        <span className="doc-status">Draft — not legally reviewed · operator details pending verification</span>

        <p>
          This policy explains what data s2s2s (&ldquo;the Service&rdquo;) processes and why. It
          describes the Service as implemented. It is a working draft and has not been reviewed by
          legal counsel; the operator identity and contact details below are placeholders pending
          verification and must be confirmed before public release.
        </p>

        <h2>1. Operator</h2>
        <p>
          The Service is operated by <code>[OPERATOR LEGAL NAME — TO BE VERIFIED]</code>
          {' '}(&ldquo;we&rdquo;), a private individual running this as a non-commercial project
          (not a registered company), at <code>[POSTAL ADDRESS — TO BE VERIFIED]</code>. The Service is reachable at
          {' '}<code>https://s2s2s.mitterbergerlab.at</code>.
        </p>

        <h2>2. Contact</h2>
        <p>
          Privacy enquiries: <code>[CONTACT EMAIL — TO BE VERIFIED]</code>. See also our{' '}
          <a href="/support">support page</a>.
        </p>

        <h2>3. Account authorization</h2>
        <p>
          s2s2s is a private, invitation-only application. We process the identifiers needed to
          operate your account — email address, a securely hashed password (never stored in
          plaintext), session records and workspace membership and role.
        </p>

        <h2>4. Connected social media accounts (OAuth)</h2>
        <p>
          When you connect a social account, authorization happens through that platform&rsquo;s
          official OAuth flow. With your authorization we store, in encrypted form:
        </p>
        <ul>
          <li>Access tokens and, where the platform issues them, refresh tokens.</li>
          <li>The connected profile or page identifiers and display metadata needed to publish
            (for example a Facebook Page ID or Instagram professional account ID).</li>
          <li>The scopes you granted and the connection&rsquo;s health status.</li>
        </ul>
        <p>
          Tokens are encrypted at rest (AES-256-GCM), held server-side only, and are never exposed
          to the browser, included in URLs, or written to logs. We request only the scopes required
          for the publishing features you use. Requesting a scope is not the same as a platform
          granting it.
        </p>

        <h2>5. Workspace, content and media</h2>
        <p>
          We process the content you create or import (drafts, channel variants, captions,
          hashtags), uploaded media, and the organizational data around it (campaigns, approvals,
          schedules). Media is content-addressed and verified on ingestion. Content is versioned so
          an approval binds to exact, unchanged bytes.
        </p>

        <h2>6. Publication metadata</h2>
        <p>
          For each publishing attempt we retain the target account, state (scheduled, publishing,
          published, needs-reconcile, failed), attempt history and provider receipts. This is
          required to deliver reliably, avoid duplicate posts, and let you audit outcomes.
        </p>

        <h2>7. Audit and security logs</h2>
        <p>
          We record security-relevant events (authentication outcomes, membership and role changes,
          authorization and publication events) to protect the Service. These logs do not contain
          secrets or access tokens.
        </p>

        <h2>8. Retention and deletion</h2>
        <p>
          We retain data for as long as your account and workspace are active, and as needed for
          security, audit and legal obligations. You can disconnect social accounts and request
          deletion of workspace data — see <a href="/data-deletion">data deletion</a>. Deleting data
          in s2s2s does not delete content already published on an external platform; that must be
          removed on the platform itself.
        </p>

        <h2>9. Revoking platform access</h2>
        <p>
          You may revoke s2s2s&rsquo;s access at any time from within the application (disconnect) and
          from the social platform&rsquo;s own app settings. Revocation stops future publishing to
          that account.
        </p>

        <h2>10. Third-party platforms and infrastructure</h2>
        <p>
          Publishing sends your approved content to the social platforms you connect, under their
          terms and privacy policies. The Service runs on the following infrastructure
          subprocessors, which process data on our behalf as described in their terms:
        </p>
        <ul>
          <li><strong>Vercel</strong> — application and API hosting / CDN (deployment region
            Frankfurt, Germany, EU).</li>
          <li><strong>Neon</strong> — managed PostgreSQL database storing your account, content,
            connection and audit data (region <code>aws-eu-central-1</code>, Frankfurt, Germany, EU).</li>
          <li><strong>world4you</strong> — DNS for the <code>mitterbergerlab.at</code> domain.</li>
        </ul>
        <p>
          Uploaded media is currently stored on the application host; no separate object-storage
          subprocessor is in use. Any additional subprocessor will be added here before it processes
          your data. {' '}<code>[ADDITIONAL SUBPROCESSORS / DPA STATUS — TO BE VERIFIED]</code>.
        </p>

        <h2>11. Security measures</h2>
        <p>
          Encrypted credential storage with key rotation, opaque server-side sessions, CSRF
          protection on state-changing requests, enforced security headers, workspace isolation at
          the database layer, and audit logging. No system is perfectly secure; we work to protect
          your data proportionate to its sensitivity.
        </p>

        <h2>12. Your rights</h2>
        <p>
          Depending on your jurisdiction you may have rights to access, correct, export or delete
          your personal data, and to object to or restrict certain processing. The applicability of
          specific data-protection regimes (including GDPR) and the lawful basis for processing
          require operator-specific legal review and are{' '}
          <code>[TO BE VERIFIED]</code>. To exercise a request, contact us at the address in §2.
        </p>

        <h2>13. Changes</h2>
        <p>This policy will be updated as the Service evolves. The effective version is the one
          published here once operator details are verified and this draft marker is removed.</p>
      </article>
    </PublicPage>
  );
}
