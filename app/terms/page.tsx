import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';

export const metadata: Metadata = {
  title: 'Terms of Service — s2s2s',
  description: 'Terms governing access to and use of the s2s2s application.',
  robots: { index: true, follow: true },
};

export default function Terms() {
  return (
    <PublicPage>
      <article className="prose">
        <div className="overline">Legal</div>
        <h1>Terms of Service</h1>
        <span className="doc-status">Draft — not legally reviewed · operator details pending verification</span>

        <p>
          These terms govern access to and use of the s2s2s application (&ldquo;the Service&rdquo;),
          operated by <code>[OPERATOR LEGAL NAME — TO BE VERIFIED]</code>. This is a working draft
          and has not been reviewed by legal counsel. By accessing the Service you agree to these
          terms; if you do not agree, do not use the Service.
        </p>

        <h2>1. Private, invitation-only access</h2>
        <p>
          s2s2s is a private application provided to authorized workspaces. There is no public
          self-service sign-up. Access may be granted, limited or withdrawn at the operator&rsquo;s
          discretion. You are responsible for safeguarding your credentials and for activity under
          your account.
        </p>

        <h2>2. Acceptable use</h2>
        <ul>
          <li>Use the Service only with social accounts you are authorized to manage.</li>
          <li>Publish only content you have the rights to publish, complying with each platform&rsquo;s
            policies and applicable law (including disclosure and advertising rules).</li>
          <li>Do not use the Service for spam, deceptive engagement, harassment, unlawful content,
            or to bypass platform restrictions or rate limits.</li>
          <li>Do not attempt to breach security, access other workspaces&rsquo; data, or disrupt the
            Service.</li>
        </ul>

        <h2>3. Connected platforms</h2>
        <p>
          The Service integrates with third-party social platforms through their official APIs and
          your authorization. Your use of each platform remains subject to that platform&rsquo;s own
          terms. Platform availability, features and approvals are outside our control and may
          change. A platform appearing in the Service is not a claim of an approved partnership.
        </p>

        <h2>4. Publishing and delivery</h2>
        <p>
          Publishing is approval-bound and, at the operator level, disabled by default. We take
          care to avoid duplicate posting and to confirm delivery via provider receipts, but we do
          not guarantee that any external platform will accept, deliver or retain a given post, nor
          any particular reach or performance.
        </p>

        <h2>5. Your content</h2>
        <p>
          You retain all rights to the content and media you provide. You grant us only the limited
          rights necessary to store, process and publish that content to the destinations you
          authorize, in order to operate the Service.
        </p>

        <h2>6. Availability</h2>
        <p>
          The Service is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis. We
          may modify, suspend or discontinue features. Scheduled and background processing depends
          on third-party infrastructure and platform APIs.
        </p>

        <h2>7. Disclaimers and liability</h2>
        <p>
          To the maximum extent permitted by law, the Service is provided without warranties of any
          kind, and our liability is limited.
          {' '}<code>[LIABILITY / WARRANTY TERMS — TO BE VERIFIED WITH COUNSEL]</code>.
        </p>

        <h2>8. Termination</h2>
        <p>
          You may stop using the Service and request deletion at any time (see{' '}
          <a href="/data-deletion">data deletion</a>). We may suspend or terminate access for breach
          of these terms or to protect the Service or other users.
        </p>

        <h2>9. Governing law</h2>
        <p><code>[GOVERNING LAW &amp; JURISDICTION — TO BE VERIFIED]</code>.</p>

        <h2>10. Contact</h2>
        <p>Questions about these terms: <code>[CONTACT EMAIL — TO BE VERIFIED]</code>, or see{' '}
          <a href="/support">support</a>.</p>
      </article>
    </PublicPage>
  );
}
