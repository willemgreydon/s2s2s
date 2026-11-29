import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';
import { OPERATOR, PRODUCT, mailto, MAIL_SUBJECTS } from '@/lib/shared/legal';

export const metadata: Metadata = {
  title: 'Support — S2S2S',
  description: 'How to get help with S2S2S and request access.',
  alternates: { canonical: `${PRODUCT.origin}/support` },
  robots: { index: true, follow: true },
};

export default function Support() {
  return (
    <PublicPage>
      <article className="prose">
        <div className="overline">Help</div>
        <h1>Support</h1>

        <p>
          {PRODUCT.name} is a restricted-access application. This page is the contact point for access
          requests, account help, connection issues, privacy/deletion requests and security reports. All
          routes use one mailbox, <a href={mailto(MAIL_SUBJECTS.support)}>{OPERATOR.email}</a>, with a
          subject that tells us how to route your message.
        </p>

        <h2>Contact by topic</h2>
        <table className="tbl">
          <thead><tr><th>Topic</th><th>Email (prefilled subject)</th></tr></thead>
          <tbody>
            <tr><td>General &amp; technical support, OAuth/connection issues</td><td><a href={mailto(MAIL_SUBJECTS.support)}>{MAIL_SUBJECTS.support}</a></td></tr>
            <tr><td>Privacy / data-subject requests</td><td><a href={mailto(MAIL_SUBJECTS.privacy)}>{MAIL_SUBJECTS.privacy}</a></td></tr>
            <tr><td>Account or workspace data deletion</td><td><a href={mailto(MAIL_SUBJECTS.deletion)}>{MAIL_SUBJECTS.deletion}</a></td></tr>
            <tr><td>Security vulnerability reports</td><td><a href={mailto(MAIL_SUBJECTS.security)}>{MAIL_SUBJECTS.security}</a></td></tr>
          </tbody>
        </table>

        <h2>Reporting a problem without exposing secrets</h2>
        <p>
          Include your workspace name and, for a problem report, what you expected and what actually happened.
          Do <strong>not</strong> include passwords, OAuth tokens, API keys or other secrets in a message. For
          a security report, email the security subject above with details and reproduction steps, and report
          privately rather than publicly.
        </p>

        <h2>Requesting access</h2>
        <p>
          There is no public sign-up. If you were invited, use the link in your invitation or{' '}
          <a href="/login">sign in</a>. Otherwise email the support address to request an account. We do not
          promise a specific response time or service level for this development-stage service.
        </p>

        <h2>Connected accounts</h2>
        <p>
          For a connection that stopped working, reconnect the account from the <strong>Channels</strong> area.
          If a platform reports that authorization expired, reconnecting restores publishing.
        </p>

        <h2>Privacy and data</h2>
        <p>
          See the <a href="/privacy">privacy policy</a>, <a href="/data-deletion">data deletion</a> and{' '}
          <a href="/imprint">imprint</a>.
        </p>
      </article>
    </PublicPage>
  );
}
