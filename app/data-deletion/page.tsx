import type { Metadata } from 'next';
import PublicPage from '@/components/PublicPage';

export const metadata: Metadata = {
  title: 'Data Deletion — s2s2s',
  description: 'How to disconnect accounts and request deletion of your s2s2s data.',
  robots: { index: true, follow: true },
};

export default function DataDeletion() {
  return (
    <PublicPage>
      <article className="prose">
        <div className="overline">Legal</div>
        <h1>Data Deletion</h1>
        <span className="doc-status">Draft — operator contact pending verification</span>

        <p>
          This page explains how to remove your data from s2s2s and how to revoke the Service&rsquo;s
          access to your connected social accounts. Several social platforms require a data-deletion
          URL for app review; this is that reference.
        </p>

        <h2>1. Disconnect a social account</h2>
        <p>
          In the application, open <strong>Channels</strong>, select the connected account and choose
          to disconnect. This stops all future publishing to that account and removes the stored
          access tokens for it. You can additionally revoke s2s2s from the social platform&rsquo;s own
          connected-apps settings.
        </p>

        <h2>2. Request deletion of your data</h2>
        <p>
          To request deletion of your account and the workspace data associated with it, contact the
          operator at <code>[DATA DELETION CONTACT EMAIL — TO BE VERIFIED]</code> from the email
          address on your account, or use the <a href="/support">support page</a>. Include the
          workspace name so we can locate the correct records.
        </p>
        <p>What is deleted on request:</p>
        <ul>
          <li>Your account identity and session records.</li>
          <li>Stored OAuth access and refresh tokens for your connected accounts.</li>
          <li>Workspace content, media objects, approvals and schedules you own, subject to the
            limits below.</li>
        </ul>

        <h2>3. What deletion does not do</h2>
        <ul>
          <li>It does not remove posts already published to an external platform. Delete those on
            the platform itself.</li>
          <li>Some records may be retained where required for security, audit or legal obligations,
            for a limited period, before final removal.</li>
          <li>Shared workspaces may retain data owned by other members.</li>
        </ul>

        <h2>4. Timing</h2>
        <p>
          We action verified deletion requests within a reasonable period.
          {' '}<code>[STATUTORY RESPONSE WINDOW — TO BE VERIFIED]</code>. We will confirm once your
          request has been completed.
        </p>

        <h2>5. Platform-initiated deletion callbacks</h2>
        <p>
          Where a platform sends a deauthorization or data-deletion signal for a user, the Service
          removes the corresponding stored tokens and marks the connection as revoked.
          {' '}<code>[AUTOMATED DELETION CALLBACK ENDPOINT — NOT YET IMPLEMENTED; TRACKED AS A
          RELEASE ITEM]</code>.
        </p>
      </article>
    </PublicPage>
  );
}
