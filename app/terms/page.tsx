import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';
import { OPERATOR, PRODUCT, POLICY, mailto, MAIL_SUBJECTS } from '@/lib/shared/legal';

export const metadata: Metadata = {
  title: 'Terms of Service — S2S2S',
  description: 'Terms governing access to and use of the S2S2S application.',
  alternates: { canonical: `${PRODUCT.origin}/terms` },
  robots: { index: true, follow: true },
};

export default function Terms() {
  return (
    <PublicPage>
      <article className="prose">
        <div className="overline">Legal</div>
        <h1>Terms of Service</h1>
        <div className="legal-meta">
          <span>Effective: {POLICY.effective}</span>
          <span>Revision: {POLICY.revision}</span>
        </div>
        <span className="doc-status">Operator-identified · liability &amp; jurisdiction clauses pending counsel review</span>

        <p>
          These terms govern access to and use of the {PRODUCT.name} application (&ldquo;the Service&rdquo;),
          operated by {OPERATOR.registeredName}, trading as {OPERATOR.tradingName} (see the{' '}
          <a href="/imprint">imprint</a>). By accessing the Service you agree to these terms; if you do not
          agree, do not use the Service. The liability and governing-law sections below are drafts pending
          professional legal review and do not override mandatory consumer-protection law.
        </p>

        <h2>1. Restricted, invitation-only access</h2>
        <p>
          {PRODUCT.name} is a restricted-access application in active development, provided to authorized
          workspaces. There is no public self-service sign-up. Access may be granted, limited or withdrawn at
          the operator&rsquo;s discretion. You are responsible for safeguarding your credentials and for
          activity under your account.
        </p>

        <h2>2. Account security and workspace permissions</h2>
        <p>
          Access within a workspace is governed by roles and permissions. You must use the Service only
          within the permissions assigned to you, keep your credentials confidential, and not attempt to
          access other workspaces&rsquo; data or escalate your privileges.
        </p>

        <h2>3. Acceptable use</h2>
        <ul>
          <li>Use the Service only with social accounts you are authorized to manage.</li>
          <li>Publish only content you have the rights to publish, complying with each platform&rsquo;s
            policies and applicable law (including disclosure and advertising rules).</li>
          <li>No spam, deceptive engagement, harassment, unlawful content, or circumvention of platform
            restrictions or rate limits.</li>
          <li>Do not attempt to breach security or disrupt the Service.</li>
        </ul>

        <h2>4. Third-party platform compliance</h2>
        <p>
          The Service integrates with third-party platforms through their official APIs and your
          authorization. Your use of each platform remains subject to that platform&rsquo;s own terms.
          Platform availability, features and approvals are outside our control. A platform appearing in the
          Service is not a claim of an approved partnership.
        </p>

        <h2>5. Publishing authorization and delivery</h2>
        <p>
          Publishing is approval-bound and, at the operator level, disabled by default. We take care to avoid
          duplicate posting and to confirm delivery via provider receipts, but we do not guarantee that any
          external platform will accept, deliver or retain a given post, nor any particular reach or
          performance.
        </p>

        <h2>6. Your content and intellectual property</h2>
        <p>
          You retain all rights to the content and media you provide. You grant us only the limited rights
          necessary to store, process and publish that content to the destinations you authorize, in order to
          operate the Service. {PRODUCT.name}, its branding and software remain the property of the operator.
        </p>

        <h2>7. Availability and changes to functionality</h2>
        <p>
          The Service is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis during
          development. We may add, modify, suspend or discontinue features, and background processing depends
          on third-party infrastructure and platform APIs.
        </p>

        <h2>8. Disclaimers and liability</h2>
        <p>
          To the maximum extent permitted by applicable law, and without limiting any liability that cannot be
          excluded under mandatory law (including for death or personal injury caused by negligence, or for
          intent or gross negligence), the Service is provided without warranties of any kind and our
          liability for the free, restricted-access development service is limited accordingly. This clause
          is a draft pending professional legal review and will be finalized before any commercial release.
        </p>

        <h2>9. Suspension and termination</h2>
        <p>
          You may stop using the Service and request deletion at any time (see{' '}
          <a href="/data-deletion">data deletion</a>). We may suspend or terminate access for breach of these
          terms or to protect the Service or other users. On termination your data is handled as described in
          our <a href="/privacy">privacy policy</a> and data-deletion page.
        </p>

        <h2>10. Governing law and jurisdiction</h2>
        <p>
          These terms are governed by Austrian law, excluding its conflict-of-laws rules and the UN
          Convention on Contracts for the International Sale of Goods. Mandatory consumer-protection
          provisions of the country where a consumer is habitually resident remain unaffected, and nothing
          here deprives a consumer of the protection of mandatory local law or of the courts available to them
          under it. The precise jurisdiction clause is pending professional legal review.
        </p>

        <h2>11. Contact</h2>
        <p>Questions about these terms: <a href={mailto(MAIL_SUBJECTS.support)}>{OPERATOR.email}</a>, or see{' '}
          <a href="/support">support</a>.</p>
      </article>
    </PublicPage>
  );
}
