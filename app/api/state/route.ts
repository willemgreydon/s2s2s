import { requireUser, responseError } from '@/lib/server/auth';
import { q } from '@/lib/server/db';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET() {
  try {
    const user=await requireUser();
    const workspaces=(await q<{id:string;slug:string;name:string;role:string}>(`SELECT w.id,w.slug,w.name,m.role FROM workspaces w
      JOIN memberships m ON m.workspace_id=w.id WHERE m.user_id=$1 AND m.status='active' ORDER BY w.name`,[user.id])).rows;
    const ids=workspaces.map(w=>w.id);
    const [contents,accounts,publications,events,assets]=await Promise.all([
      q(`SELECT c.id,c.workspace_id,c.title,c.caption,c.hashtags,c.status,c.source_path,c.created_at,
        c.current_revision_id, cr.rev_no AS current_rev_no,
        EXISTS(SELECT 1 FROM approval_decisions d WHERE d.revision_id=c.current_revision_id
          AND d.decision='APPROVED' AND d.revoked_at IS NULL) AS current_revision_approved
        FROM content c LEFT JOIN content_revisions cr ON cr.id=c.current_revision_id
        WHERE c.workspace_id=ANY($1::uuid[]) ORDER BY c.created_at DESC LIMIT 200`,[ids]),
      q(`SELECT id,workspace_id,provider,provider_account_id,display_name,status,expires_at,created_at FROM accounts
        WHERE workspace_id=ANY($1::uuid[]) ORDER BY created_at DESC`,[ids]),
      q(`SELECT p.id,p.workspace_id,p.content_id,p.account_id,p.status,p.scheduled_at,p.completed_at,
        p.remote_id,p.error_message,p.failure_code,p.attempt_count,p.next_attempt_at,p.cancel_requested_at,
        a.provider,a.display_name AS account_name,c.title,
        rc.remote_url,rc.evidence_source,rc.confirmed_at FROM publication_targets p
        JOIN accounts a ON a.id=p.account_id JOIN content c ON c.id=p.content_id
        LEFT JOIN publication_receipts rc ON rc.target_id=p.id
        WHERE p.workspace_id=ANY($1::uuid[]) ORDER BY p.created_at DESC LIMIT 200`,[ids]),
      q(`SELECT id,workspace_id,kind,detail,created_at FROM events
        WHERE workspace_id=ANY($1::uuid[]) ORDER BY created_at DESC LIMIT 80`,[ids]),
      q(`SELECT a.id,a.content_id,a.name,a.mime_type,a.bytes,c.workspace_id FROM assets a JOIN content c ON a.content_id=c.id
        WHERE c.workspace_id=ANY($1::uuid[]) ORDER BY a.created_at DESC LIMIT 200`,[ids])
    ]);
    return Response.json({user:{email:user.email},workspaces,contents:contents.rows,accounts:accounts.rows,
      publications:publications.rows,events:events.rows,assets:assets.rows},{headers:{'Cache-Control':'no-store'}});
  } catch(e) {return responseError(e);}
}
