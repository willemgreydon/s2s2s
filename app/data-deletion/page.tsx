import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';
import { OPERATOR, PRODUCT, POLICY, mailto, MAIL_SUBJECTS } from '@/lib/shared/legal';

export const metadata: Metadata = {
  title: 'Data Deletion — S2S2S',
  description: 'How to disconnect accounts and request deletion of your S2S2S data.',
  alternates: { canonical: `${PRODUCT.origin}/data-deletion` },
  robots: { index: true, follow: true },
};

export default function DataDeletion() {
  return (
    <PublicPage>
      <article className="prose">
        <div className="overline">Legal</div>
        <h1>Data Deletion</h1>
        <div className="legal-meta">
          <span>Effective: {POLICY.effective}</span>
          <span>Revision: {POLICY.revision}</span>
        </div>

        <p>
          This page explains how to remove your data from {PRODUCT.name} and how to revoke the Service&rsquo;s
          access to your connected social accounts. Social platforms require a data-deletion URL for app
          review; this is that reference. Deletion is currently handled as a <strong>manual request</strong>{' '}
          (no self-service delete button exists yet) — the process below is the real one.
        </p>

        <h2>1. Disconnect a social account</h2>
        <p>
          In the application, open <strong>Channels</strong>, select the connected account and choose to
          disconnect. This immediately cancels pending/scheduled publications to that account, destroys the
          stored access token (it is overwritten, not merely flagged), and invalidates the connection. Already
          published posts and audit receipts are not affected.
        </p>

        <h2>2. Revoke access at the platform</h2>
        <p>
          Disconnecting in {PRODUCT.name} removes <em>our stored</em> credentials but does not call the
          platform to revoke the grant. To fully revoke access, also remove {PRODUCT.name} from the social
          platform&rsquo;s own connected-apps / authorized-apps settings (for example, in your LinkedIn,
          Facebook or Instagram account&rsquo;s app permissions).
        </p>

        <h2>3. Delete your personal data</h2>
        <p>
          Email <a href={mailto(MAIL_SUBJECTS.deletion)}>{OPERATOR.email}</a> from the address on your account,
          with the subject <code>{MAIL_SUBJECTS.deletion}</code>. Include your workspace name so we can locate
          the correct records. On a verified request we delete your account identity and sessions, stored OAuth
          access/refresh tokens, and the workspace content, media, approvals and schedules you own.
        </p>

        <h2>4. Account and workspace deletion</h2>
        <p>
          The same request can cover full account deletion and deletion of a workspace&rsquo;s data. Where a
          workspace is shared, data owned by other members is retained unless they also request deletion.
          Deleting a single connected account removes that account&rsquo;s token; a shared authorization used
          by other destinations is only removed with full account deletion.
        </p>

        <h2>5. What we need to identify your request</h2>
        <p>
          The account email address and the workspace name. We may ask one proportionate follow-up question to
          confirm identity. We will <strong>never</strong> ask for your password, OAuth tokens, API keys, or
          identity documents by email — do not send them.
        </p>

        <h2>6. Timing</h2>
        <p>
          We action verified deletion requests within one month of receipt, extendable by up to two further
          months for complex requests as permitted by Article 12(3) GDPR, and confirm once completed. Note that
          LinkedIn Marketing / Community Management data, if and when that integration is approved and used, is
          subject to stricter provider deletion deadlines (as short as a small number of days for certain data
          categories); those will be met once that integration is live. Backups age out on the provider&rsquo;s
          schedule and are not restored to reintroduce deleted data.
        </p>

        <h2>7. What deletion does not do</h2>
        <ul>
          <li>It does not remove posts already published to an external platform — delete those on the platform.</li>
          <li>Records required for security, audit or statutory obligations may be retained for a limited,
            legally justified period before final removal.</li>
        </ul>

        <h2>8. Platform-initiated deletion callbacks</h2>
        <p>
          An automated deauthorization / data-deletion callback endpoint is <strong>not yet implemented</strong>{' '}
          and is tracked as a release item. Until it ships, platform-initiated deletion signals are handled
          through the manual process above.
        </p>
      </article>
    </PublicPage>
  );
}
