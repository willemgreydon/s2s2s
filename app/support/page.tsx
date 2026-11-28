import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';

export const metadata: Metadata = {
  title: 'Support — s2s2s',
  description: 'How to get help with s2s2s and request access.',
  robots: { index: true, follow: true },
};

export default function Support() {
  return (
    <PublicPage>
      <article className="prose">
        <div className="overline">Help</div>
        <h1>Support</h1>
        <span className="doc-status">Draft — support contact pending verification</span>

        <p>
          s2s2s is a private, invitation-only application. This page is the contact point for access
          requests, account help and reporting issues.
        </p>

        <h2>Contact</h2>
        <p>
          Email <code>[SUPPORT EMAIL — TO BE VERIFIED]</code>. Please include your workspace name
          and, for a problem report, what you expected and what happened. Do not include passwords
          or access tokens in a support message.
        </p>

        <h2>Requesting access</h2>
        <p>
          There is no public sign-up. If you were invited, use the link in your invitation or{' '}
          <a href="/login">sign in</a>. Otherwise, email the address above to request an account.
        </p>

        <h2>Connected accounts</h2>
        <p>
          For a connection that stopped working, reconnect the account from the{' '}
          <strong>Channels</strong> area in the application. If a platform reports that
          authorization expired, reconnecting restores publishing.
        </p>

        <h2>Privacy and data</h2>
        <p>
          See our <a href="/privacy">privacy policy</a> and <a href="/data-deletion">data deletion</a>
          {' '}information. To delete your data, follow the data-deletion steps.
        </p>

        <h2>Security reports</h2>
        <p>
          To report a security issue, email <code>[SECURITY CONTACT — TO BE VERIFIED]</code> with
          details and steps to reproduce. Please report privately rather than publicly.
        </p>
      </article>
    </PublicPage>
  );
}
