import { readdir, lstat, readFile } from 'node:fs/promises';
import { resolve, join, extname, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { q, logEvent, pool } from './db';
import { createRevision } from './content';
import { ingestImageBytes } from './media/ingest';

const manifestSchema = z.object({
  title:z.string().min(1).max(180),
  // Phase 03: imported content is always a draft and must pass through governed
  // approval before scheduling. autoPublish/scheduledAt/targetAccountIds are
  // accepted for manifest compatibility but no longer auto-authorize anything
  // (an importer approval bypass would violate the approval-binding invariant).
  scheduledAt:z.iso.datetime({offset:true}).optional(),
  autoPublish:z.boolean().optional().default(false),
  targetAccountIds:z.array(z.uuid()).max(12).optional().default([])
}).strict();
const mimeByExt:Record<string,string> = {
  '.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'
};
export function normalizedHashtags(source:string) {
  return [...new Set(source.split(/[\s,]+/).map(s=>s.trim().replace(/^#+/,'')).filter(s=>/^[\p{L}\p{N}_]{1,100}$/u.test(s)))].slice(0,30);
}
export function isSafePostFolder(name:string) { return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(name); }
async function readLimited(file:string,limit:number) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size>limit) throw new Error(`Not a regular file or too large: ${file}`);
  return readFile(file);
}
async function getAssets(postDir:string) {
  const assetDir = join(postDir,'assets');
  const files: {name:string;raw:Buffer;mime:string}[] = [];
  try {
    const dirStat = await lstat(assetDir);
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) throw new Error('assets must be a real directory');
    for (const entry of await readdir(assetDir,{withFileTypes:true})) {
      if (entry.name.startsWith('.')) continue;
      if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('Nested directories and symlinks are prohibited');
      const mime = mimeByExt[extname(entry.name).toLowerCase()];
      if (!mime) throw new Error(`Unsupported asset: ${entry.name}. Supported: jpg, png, webp`);
      const raw = await readLimited(join(assetDir,entry.name),20*1024*1024);
      files.push({name:entry.name,raw,mime});
    }
  } catch(e) {
    if ((e as NodeJS.ErrnoException).code!=='ENOENT') throw e;
  }
  return files.sort((a,b)=>a.name.localeCompare(b.name));
}
export async function importFolders() {
  const root = resolve(process.cwd(),'content/inbox');
  const workspaces = (await q<{id:string;slug:string}>('SELECT id,slug FROM workspaces')).rows;
  const results:{workspace:string;folder:string;outcome:string;detail?:string}[]=[];
  for (const workspace of workspaces) {
    const workspaceDir = resolve(root,workspace.slug);
    if (!relative(root,workspaceDir) || relative(root,workspaceDir).startsWith('..')) continue;
    let folders;
    try { folders = await readdir(workspaceDir,{withFileTypes:true}); }
    catch(e) { if ((e as NodeJS.ErrnoException).code==='ENOENT') continue; throw e; }
    for (const folder of folders) {
      if (!folder.isDirectory() || folder.isSymbolicLink() || !isSafePostFolder(folder.name)) continue;
      const postDir=join(workspaceDir,folder.name);
      try {
        const manifest=manifestSchema.parse(JSON.parse((await readLimited(join(postDir,'post.json'),128*1024)).toString('utf8')));
        const caption=(await readLimited(join(postDir,'caption.md'),128*1024)).toString('utf8').trim();
        if (!caption || caption.length>10000) throw new Error('caption.md must be 1–10000 characters');
        let hashtags='';
        try { hashtags=(await readLimited(join(postDir,'hashtags.txt'),32*1024)).toString('utf8'); }
        catch(e) { if ((e as NodeJS.ErrnoException).code!=='ENOENT') throw e; }
        const assets=await getAssets(postDir);
        const fingerprint=createHash('sha256').update(JSON.stringify(manifest)).update(caption).update(hashtags);
        assets.forEach(a=>fingerprint.update(a.name).update(a.raw));
        const hash=fingerprint.digest('hex');
        const sourcePath=`${workspace.slug}/${folder.name}`;
        if ((await q('SELECT 1 FROM imports WHERE workspace_id=$1 AND source_path=$2 AND content_hash=$3',
          [workspace.id,sourcePath,hash])).rowCount) {
          results.push({workspace:workspace.slug,folder:folder.name,outcome:'unchanged'});continue;
        }
        const tags=normalizedHashtags(hashtags);
        const client=await pool.connect();
        let outcome:'imported_draft'|'revised_draft';
        try {
          await client.query('BEGIN');
          // One stable content identity per source folder (workspace-scoped
          // external_ref). First import creates it; a changed re-import adds a
          // NEW immutable revision — existing approved revisions and any pinned
          // scheduled publications are untouched, and approval never carries over.
          const existing=(await client.query<{id:string}>(
            'SELECT id FROM content WHERE workspace_id=$1 AND external_ref=$2 FOR UPDATE',[workspace.id,sourcePath])).rows[0];
          const contentId=existing?.id ?? randomUUID();
          if (!existing)
            await client.query(`INSERT INTO content(id,workspace_id,title,caption,hashtags,status,source_path,imported_hash,external_ref)
              VALUES($1,$2,$3,$4,$5,'draft',$6,$7,$6)`,
              [contentId,workspace.id,manifest.title,caption,tags,sourcePath,hash]);
          // Canonical ingestion (Task Q): each file's captured bytes are inspected
          // by type, size-bounded, hashed and committed to immutable content-
          // addressed storage BEFORE the asset row references the resulting object.
          // The verified mime/digest come from the object, never the extension. The
          // storage_path is a non-filesystem sentinel — there is no legacy on-disk
          // copy to fall back to. Changed bytes produce a new object (and below, a
          // new revision), so a changed re-import can never inherit an approval.
          const assetIds:string[]=[];
          for (const asset of assets) {
            const { object } = await ingestImageBytes({ workspaceId:workspace.id, bytes:asset.raw, declaredMime:asset.mime, declaredFilename:asset.name });
            const assetId=randomUUID();
            await client.query(`INSERT INTO assets(id,content_id,workspace_id,name,mime_type,storage_path,bytes,content_digest,object_id)
              VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
              [assetId,contentId,workspace.id,asset.name,object.mime_type,`object://${object.id}`,Number(object.byte_size),object.content_digest,object.id]);
            assetIds.push(assetId);
          }
          // Append an immutable revision from this import's payload + its assets.
          // This also resets content to 'draft', so a changed re-import can never
          // inherit a prior approval.
          await createRevision({workspaceId:workspace.id,contentId,title:manifest.title,caption,hashtags:tags,
            provenance:`import:${sourcePath}`,assetIds},client);
          await client.query('INSERT INTO imports(workspace_id,source_path,content_hash,content_id) VALUES($1,$2,$3,$4)',
            [workspace.id,sourcePath,hash,contentId]);
          await client.query('COMMIT');
          outcome=existing?'revised_draft':'imported_draft';
        } catch(e) { await client.query('ROLLBACK'); throw e; }
        finally {client.release();}
        await logEvent(workspace.id,'signal.ingested',`Imported ${folder.name} (${outcome})`,undefined);
        results.push({workspace:workspace.slug,folder:folder.name,outcome,
          detail:manifest.autoPublish?'autoPublish ignored in Phase 03; imported as draft for governed approval':undefined});
      } catch(e) {
        results.push({workspace:workspace.slug,folder:folder.name,outcome:'error',detail:e instanceof Error?e.message:String(e)});
      }
    }
  }
  return results;
}
