import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';
import { OPERATOR, PRODUCT, SUPERVISORY_AUTHORITY, POLICY, mailto, MAIL_SUBJECTS, postalLine } from '@/lib/shared/legal';

export const metadata: Metadata = {
  title: 'Privacy Policy — S2S2S',
  description: 'How S2S2S processes account, workspace, content and connected-platform data under the GDPR.',
  alternates: { canonical: `${PRODUCT.origin}/privacy` },
  robots: { index: true, follow: true },
};

const SECTIONS = [
  ['s1', '1. Introduction and scope'],
  ['s2', '2. Data controller'],
  ['s3', '3. Categories and sources of personal data'],
  ['s4', '4. Purposes and legal bases'],
  ['s5', '5. Social media account authorization'],
  ['s6', '6. Content preparation and publication'],
  ['s7', '7. Infrastructure providers and recipients'],
  ['s8', '8. International data transfers'],
  ['s9', '9. Data retention'],
  ['s10', '10. Cookies and local storage'],
  ['s11', '11. Data security'],
  ['s12', '12. Your rights'],
  ['s13', '13. Supervisory authority'],
  ['s14', '14. Automated decision-making'],
  ['s15', '15. Changes to this policy'],
];

export default function Privacy() {
  return (
    <PublicPage>
      <article className="prose">
        <div className="overline">Legal</div>
        <h1>Privacy Policy</h1>
        <div className="legal-meta">
          <span>Effective: {POLICY.effective}</span>
          <span>Revision: {POLICY.revision}</span>
          <span>Applies to: {PRODUCT.origin}</span>
        </div>
        <p>
          This policy describes how {PRODUCT.name} processes personal data, as the Service is actually
          implemented today. It is provided for transparency under Articles 12&ndash;14 GDPR and is not a
          substitute for individual legal advice. Specific liability and jurisdiction clauses in our{' '}
          <a href="/terms">Terms of Service</a> remain subject to professional legal review; the factual
          and processing disclosures below are complete and accurate for the current operating model.
        </p>

        <nav className="legal-toc" aria-label="Table of contents">
          <strong>Contents</strong>
          <ol>
            {SECTIONS.map(([id, label]) => (
              <li key={id}><a href={`#${id}`}>{label.replace(/^\d+\.\s/, '')}</a></li>
            ))}
          </ol>
        </nav>

        <h2 id="s1">1. Introduction and scope</h2>
        <p>
          {PRODUCT.name} ({PRODUCT.extendedName}) is {PRODUCT.positioning.toLowerCase()} developed under
          the {OPERATOR.tradingName} brand. This policy covers the public website at {PRODUCT.origin}, the
          authenticated application, and the social media integrations you explicitly authorize.
        </p>
        <p>
          {PRODUCT.name} is currently a <strong>restricted-access application in active development</strong>.
          There is no public self-service sign-up, and live external publishing is disabled at the operator
          level. Where a capability is planned but not yet active (for example organization-level publishing
          through the LinkedIn Community Management API), this policy says so and does not describe it as
          operational.
        </p>

        <h2 id="s2">2. Data controller</h2>
        <div className="op-block">
          <strong>{OPERATOR.registeredName}</strong>, trading as {OPERATOR.tradingName}<br />
          {OPERATOR.legalForm}<br />
          Legal representative: {OPERATOR.legalRepresentative}<br />
          {postalLine()}<br />
          Email: <a href={mailto(MAIL_SUBJECTS.privacy)}>{OPERATOR.email}</a> · Tel: {OPERATOR.phone}<br />
          Commercial register: {OPERATOR.commercialRegisterNumber} ({OPERATOR.commercialRegisterCourt}) ·
          VAT: {OPERATOR.vatId} · GISA: {OPERATOR.gisaNumber}
        </div>
        <p>
          The controller for the processing described here is {OPERATOR.registeredName}. See the{' '}
          <a href="/imprint">S2S2S imprint</a> and the original{' '}
          <a href={OPERATOR.companyImprint} rel="noopener noreferrer" target="_blank">{OPERATOR.tradingName} imprint</a>.
          No Data Protection Officer has been appointed; a DPO is not mandatory for an operation of this
          nature, and for privacy matters you can use the controller contact above.
        </p>

        <h2 id="s3">3. Categories and sources of personal data</h2>
        <p>We process the following, grouped by where it comes from:</p>
        <p><strong>Information you supply directly.</strong> Your email address and a securely hashed
          password; workspace names and membership/role assignments; content you create or import (drafts,
          captions, hashtags, uploaded media); approval decisions; and the content of any message you send
          us.</p>
        <p><strong>Information generated through use of the Service.</strong> Opaque session records and
          expiry/revocation state; authentication outcomes and security events; publication scheduling,
          attempt history, provider receipts and job execution state; and server/security logs.</p>
        <p><strong>Information received from connected social platforms.</strong> When you authorize a
          connection we receive the account/page/organization identifier, the display name/profile metadata
          the platform returns for that product, the access token (for Meta, a business-portfolio
          System-User Access Token; a refresh token only where the platform actually issues one), the
          scopes you granted and token expiry metadata. We do{' '}
          <strong>not</strong> request or receive your private messages, contact lists, follower lists, or
          audience analytics.</p>
        <p><strong>Information processed by our infrastructure providers.</strong> Our hosting and database
          providers process technical request metadata (for example IP address and request headers) and
          runtime/security logs on our behalf as described in §7.</p>

        <h2 id="s4">4. Purposes and legal bases</h2>
        <table className="tbl">
          <thead><tr><th>Purpose</th><th>Legal basis (GDPR Art. 6)</th></tr></thead>
          <tbody>
            <tr><td>Operating your account, workspace, content and publishing workflows</td><td>6(1)(b) — performance of the service agreement with you</td></tr>
            <tr><td>Authenticating you and keeping sessions secure</td><td>6(1)(b) and 6(1)(f) — our legitimate interest in securing the Service</td></tr>
            <tr><td>Storing connected-account tokens and publishing to the accounts you authorize</td><td>6(1)(b) — necessary to provide the feature you requested</td></tr>
            <tr><td>Security monitoring, abuse prevention, audit logging</td><td>6(1)(f) — legitimate interest in protecting the Service and its users</td></tr>
            <tr><td>Responding to support, privacy and deletion requests</td><td>6(1)(b), 6(1)(c) — legal obligations under the GDPR for rights requests</td></tr>
            <tr><td>Meeting statutory record-keeping (e.g. Austrian commercial/tax obligations)</td><td>6(1)(c) — compliance with a legal obligation</td></tr>
          </tbody>
        </table>
        <p>
          Your account email and password are required to use the Service; without them we cannot create or
          secure an account. Authorizing a social connection is optional and only happens when you initiate
          it. We treat a platform OAuth authorization as the technical grant it is, not as blanket GDPR
          consent; where separate consent is genuinely required for a specific data use, we obtain it through
          an explicit affirmative action and you can withdraw it at any time via the contact in §12.
        </p>

        <h2 id="s5">5. Social media account authorization</h2>
        <p>You connect accounts explicitly; the platform runs the authorization flow and decides what to
          grant. The current integrations and exactly what we request are:</p>
        <table className="tbl">
          <thead><tr><th>Integration</th><th>Status</th><th>Permissions requested</th></tr></thead>
          <tbody>
            <tr><td>LinkedIn — Sign In &amp; Share (S2S2S Personal app)</td><td>Active</td><td><code>openid</code>, <code>profile</code>, <code>w_member_social</code> — your name and profile picture, and permission to post on your behalf</td></tr>
            <tr><td>LinkedIn — Organization / Community Management (S2S2S Community app)</td><td>Not approved; authorization gated off</td><td>Requested only after LinkedIn approval; cannot initiate authorization today</td></tr>
            <tr><td>Instagram (Professional) — Unified Login</td><td>Modeled; no live traffic yet</td><td><code>instagram_basic</code>, <code>instagram_content_publish</code>, <code>public_profile</code> — publish content and read basic profile</td></tr>
            <tr><td>Facebook Pages — Login for Business</td><td>Modeled; no live traffic yet</td><td>Page list and Page-level publishing permissions</td></tr>
          </tbody>
        </table>
        <p>
          Instagram and Facebook Pages authorize through <strong>Meta Unified Login</strong> (Facebook Login
          for Business). The token we receive is a <strong>System-User Access Token</strong> that belongs to
          your business portfolio, not to the individual who logged in, and we store the business identifier
          with it. Even where the configuration marks such a token as non-expiring, that is{' '}
          <strong>not</strong> permanent authorization: it stops working — and we stop using it — when you
          disconnect in the app, remove our app from your portfolio, or move the account, after which we ask
          you to reconnect.
        </p>
        <p>
          We request only the permissions needed for the supported functionality and nothing more. Access
          tokens are handled server-side only; our access is limited to the permissions you grant. You can
          disconnect an account in the application at any time, and separately revoke our access from the
          platform&rsquo;s own connected-apps settings (see §9 and <a href="/data-deletion">data deletion</a>).
          External publication happens only through these supported, authorized workflows.
        </p>

        <h2 id="s6">6. Content preparation and publication</h2>
        <p>
          We process the drafts, captions, hashtags, media, approval decisions and publishing schedules you
          create, and the results of each publishing attempt (target account, state, attempt history and
          provider receipts). This content is <strong>supplied by you</strong>; we do not retrieve third-party
          content from platforms for analysis. Media is content-addressed and verified on ingestion, and an
          approval binds to exact, unchanged bytes.
        </p>
        <p>
          Once content is published to a platform, it becomes subject to that platform&rsquo;s own terms and
          privacy policy. Disconnecting from {PRODUCT.name} or deleting data here does <strong>not</strong>{' '}
          remove posts already published externally — those must be removed on the platform itself.
        </p>

        <h2 id="s7">7. Infrastructure providers and recipients</h2>
        <p>The Service runs on the following processors, which act on our behalf under their data-processing
          terms:</p>
        <table className="tbl">
          <thead><tr><th>Provider</th><th>Role</th><th>Location</th></tr></thead>
          <tbody>
            <tr><td>Vercel Inc.</td><td>Web/app hosting, request processing, deployment and runtime/security logs</td><td>Deployment region Frankfurt (eu-central-1); US parent company</td></tr>
            <tr><td>Neon Inc.</td><td>Managed PostgreSQL — account, workspace, content, connection and audit data</td><td>Database region AWS EU Central 1 (Frankfurt); US parent company</td></tr>
            <tr><td>World4You Internet Services GmbH</td><td>Domain and DNS services for mitterbergerlab.at</td><td>Austria (EU)</td></tr>
          </tbody>
        </table>
        <p>
          Uploaded media is currently stored by the application host; <strong>no separate object-storage
          subprocessor (S3, Cloudflare R2, Neon Object Storage or similar) is provisioned</strong>, and none
          is listed here until it actually processes your data. We do not use website analytics, tag managers,
          advertising, email-marketing or consent-management services in {PRODUCT.name}. Beyond the infrastructure
          above and the social platforms you connect, we do not share your personal data with other recipients,
          and we do not sell it.
        </p>

        <h2 id="s8">8. International data transfers</h2>
        <p>
          Your application data is stored in the EU (Frankfurt). However, Vercel and Neon are US-headquartered
          providers, so some operational processing (for example support access or certain platform logs) may
          involve a transfer outside the EU/EEA. Where that happens, transfers are intended to rely on the
          providers&rsquo; Standard Contractual Clauses and, where applicable, EU&ndash;US Data Privacy Framework
          participation. We do not claim any specific certification or executed agreement beyond what the
          providers themselves publish; you can request current information about the applicable safeguards
          using the contact in §12.
        </p>

        <h2 id="s9">9. Data retention</h2>
        <p>
          {PRODUCT.name} does not currently run automated time-based deletion. We therefore state honest,
          objective retention criteria rather than invented fixed periods:
        </p>
        <ul>
          <li><strong>Account, workspace and content data, password hashes:</strong> retained while your
            account/workspace is active and until you request deletion (manual process, see below).</li>
          <li><strong>Sessions:</strong> expire on a sliding 7-day inactivity window and a 30-day absolute cap;
            revoked immediately on logout, account disable or password change.</li>
          <li><strong>OAuth tokens / connected-account metadata:</strong> retained until you disconnect the
            account or delete your data; on disconnect the stored token is destroyed (overwritten) immediately.</li>
          <li><strong>Publication records, receipts and audit/security logs:</strong> retained for reliability,
            abuse-prevention and audit; receipts for already-published posts are preserved as evidence.</li>
          <li><strong>Records subject to statutory retention</strong> (e.g. Austrian commercial/tax law):
            retained for the legally required period before deletion.</li>
          <li><strong>Provider backups:</strong> our database provider keeps operational backups per its own
            policy; deletions propagate as those backups age out rather than instantly.</li>
        </ul>
        <p>Defined per-category retention periods and automated enforcement are tracked as engineering
          follow-up; until then, deletion is performed on request as described in the next section and on our{' '}
          <a href="/data-deletion">data deletion</a> page.</p>

        <h2 id="s10">10. Cookies and local storage</h2>
        <p>
          {PRODUCT.name} uses a single strictly necessary cookie, <code>s2s2s_session</code>, which holds your
          opaque authenticated session (HttpOnly, Secure in production, SameSite=Lax, host-only). It is
          essential to sign you in and keep requests secure, so it does not require consent. We do{' '}
          <strong>not</strong> use analytics, advertising or tracking cookies, and we do not store personal
          data in browser <code>localStorage</code> or <code>sessionStorage</code>. Because there is no
          non-essential tracking, there is no cookie consent banner.
        </p>

        <h2 id="s11">11. Data security</h2>
        <p>Security measures in the current implementation include:</p>
        <ul>
          <li>HTTPS in transit; enforced security headers (CSP, HSTS in production, nosniff, Referrer-Policy).</li>
          <li>OAuth tokens encrypted at rest with AES-256-GCM, held server-side only, never in the browser,
            URLs or logs; key versioning and rotation.</li>
          <li>Passwords hashed with scrypt; never stored in plaintext.</li>
          <li>Opaque server-side sessions with rotation on login, inactivity and absolute caps, and immediate
            revocation.</li>
          <li>Workspace isolation enforced at the database layer; role-based authorization on every workspace
            mutation; input validation and request-origin (CSRF) checks.</li>
          <li>Publishing is fail-closed and disabled by default at the operator level.</li>
        </ul>
        <p>
          No system is perfectly secure and we give no absolute guarantee. Multi-factor authentication is{' '}
          <strong>not</strong> yet operational (a documented item before internet-facing production), and
          because tokens must be decrypted server-side to publish, we do not offer end-to-end encryption of
          connected-account credentials.
        </p>

        <h2 id="s12">12. Your rights</h2>
        <p>Subject to the conditions and exceptions in the GDPR, you have the right to access, rectification,
          erasure, restriction of processing, data portability, objection, and withdrawal of consent (where
          processing is based on consent). These rights are not unconditional — for example, we may retain
          certain records where a legal obligation requires it.</p>
        <p>
          To make a request, email <a href={mailto(MAIL_SUBJECTS.privacy)}>{OPERATOR.email}</a> from the
          address on your account. We may ask for proportionate information to verify your identity before
          acting, and we will not ask for your password or access tokens. We generally respond within one
          month, extendable by two further months for complex requests as permitted by Article 12(3) GDPR.
          This GDPR window is distinct from any stricter provider-specific deletion deadline described on our{' '}
          <a href="/data-deletion">data deletion</a> page.
        </p>

        <h2 id="s13">13. Supervisory authority</h2>
        <p>
          You have the right to lodge a complaint with a competent supervisory authority. For Austria this is:
        </p>
        <div className="op-block">
          {SUPERVISORY_AUTHORITY.name}<br />
          {SUPERVISORY_AUTHORITY.address}<br />
          Email: {SUPERVISORY_AUTHORITY.email} · Tel: {SUPERVISORY_AUTHORITY.phone}<br />
          <a href={SUPERVISORY_AUTHORITY.website} rel="noopener noreferrer" target="_blank">{SUPERVISORY_AUTHORITY.website}</a>
        </div>

        <h2 id="s14">14. Automated decision-making</h2>
        <p>
          {PRODUCT.name} does <strong>not</strong> carry out solely automated decision-making that produces
          legal or similarly significant effects within the meaning of Article 22 GDPR. Scheduling and
          workflow automation (for example queuing an approved post for a chosen time) is operational
          automation, not automated decision-making about you, and we do not perform profiling, advertising
          intelligence, recommendation or AI-training processing on your data.
        </p>

        <h2 id="s15">15. Changes to this policy</h2>
        <p>
          This policy is effective {POLICY.effective} (revision {POLICY.revision}). We will update it as the
          Service evolves and, for material changes, communicate them through the Service or by email where
          appropriate. The current version is always the one published at {PRODUCT.origin}/privacy.
        </p>
      </article>
    </PublicPage>
  );
}
