import { resolve } from 'node:path';
import { pool } from '../lib/server/db';
import { remediateAssets, type RemediationMode } from '../lib/server/media/remediate';

/**
 * Legacy media remediation CLI (Task P). Guarded, three modes, never destructive.
 *
 *   npm run remediate-media                         # inspect (default): classify only
 *   npm run remediate-media -- --dry-run            # show what commit WOULD bind
 *   npm run remediate-media -- --commit             # bind canonical objects (mutates)
 *   npm run remediate-media -- --workspace <uuid>   # scope to one workspace
 *   npm run remediate-media -- --root <dir>         # add an allowed legacy-file root (repeatable)
 *
 * Only `--commit` mutates, and only by binding an immutable object to a legacy
 * asset whose current bytes PROVABLY match its historical digest. Uncertain
 * assets (missing/mismatched digest, unsafe path, missing bytes, unsupported)
 * are reported and left untouched — re-ingest them through the authenticated
 * upload flow, which requires renewed editorial approval.
 */
function parseArgs(argv: string[]) {
  let mode: RemediationMode = 'inspect';
  let workspaceId: string | undefined;
  const roots: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--commit') mode = 'commit';
    else if (a === '--dry-run') mode = 'dry-run';
    else if (a === '--inspect') mode = 'inspect';
    else if (a === '--workspace') workspaceId = argv[++i];
    else if (a === '--root') roots.push(resolve(argv[++i]));
    else throw new Error(`unknown argument: ${a}`);
  }
  // Default allowed roots: the configured local media store + the import inbox.
  if (!roots.length) roots.push(resolve(process.env.MEDIA_LOCAL_ROOT || 'storage/media-objects'), resolve('content'));
  return { mode, workspaceId, roots };
}

async function main() {
  const { mode, workspaceId, roots } = parseArgs(process.argv.slice(2));
  console.log(`remediate-media: mode=${mode}${workspaceId ? ` workspace=${workspaceId}` : ' (all workspaces)'}`);
  console.log(`allowed legacy roots: ${roots.join(', ')}`);
  const { reports, counts } = await remediateAssets({ mode, workspaceId, allowedRoots: roots });

  for (const r of reports) {
    const flag = r.verdict === 'remediable' ? (mode === 'commit' ? (r.remediated ? 'BOUND' : 'ALREADY-BOUND') : 'WOULD-BIND') : r.verdict.toUpperCase();
    console.log(`  [${flag}] ${r.name} (${r.assetId})${r.objectId ? ` → object ${r.objectId}` : ''}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log('\nsummary:');
  for (const [k, v] of Object.entries(counts)) if (v) console.log(`  ${k}: ${v}`);
  const blocked = counts.missing_digest + counts.missing_file + counts.digest_mismatch + counts.unsafe_path + counts.unsupported;
  console.log(`\n${counts.remediable} remediable, ${blocked} left blocked (preserved). ${mode === 'commit' ? 'Changes committed.' : 'No changes made (re-run with --commit to apply).'}`);
}

main().then(() => pool.end()).catch(async e => { console.error(e instanceof Error ? e.message : e); await pool.end(); process.exit(1); });
