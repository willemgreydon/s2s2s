import { readdir, lstat, readFile, copyFile, mkdir } from 'node:fs/promises';
import { resolve, join, extname, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { q, logEvent, pool } from './db';
import { PUBLISHABLE } from '../shared/providers';
import { validatePublishTarget } from '../shared/capabilities';

const manifestSchema = z.object({
  title:z.string().min(1).max(180),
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
        const id=randomUUID();
        const autoRequested=manifest.autoPublish && process.env.AUTO_PUBLISH_IMPORTED==='true';
        const autoEligible=autoRequested && !!manifest.scheduledAt && manifest.targetAccountIds.length>0;
        const targetAccounts=autoEligible ? (await q<{id:string;provider:string}>(
          'SELECT id,provider FROM accounts WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND status=\'connected\'',
          [workspace.id,manifest.targetAccountIds])).rows : [];
        const canAuto=autoEligible && targetAccounts.length===manifest.targetAccountIds.length &&
          targetAccounts.every(a=>PUBLISHABLE.has(a.provider) &&
            !validatePublishTarget(a.provider,caption,normalizedHashtags(hashtags),assets.map(x=>x.mime),
              !!process.env.PUBLIC_MEDIA_BASE_URL?.startsWith('https://'))) &&
          new Date(manifest.scheduledAt!).getTime()>Date.now();
        const client=await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`INSERT INTO content(id,workspace_id,title,caption,hashtags,status,source_path,imported_hash)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
            [id,workspace.id,manifest.title,caption,normalizedHashtags(hashtags),canAuto?'scheduled':'draft',sourcePath,hash]);
          await mkdir(resolve('storage/media'),{recursive:true});
          for (const asset of assets) {
            const fileHash=createHash('sha256').update(asset.raw).digest('hex');
            const safeName=`${fileHash}${extname(asset.name).toLowerCase()}`;
            const path=resolve('storage/media',safeName);
            await copyFile(join(postDir,'assets',asset.name),path);
            await client.query(`INSERT INTO assets(id,content_id,name,mime_type,storage_path,bytes) VALUES($1,$2,$3,$4,$5,$6)`,
              [randomUUID(),id,asset.name,asset.mime,path,asset.raw.length]);
          }
          await client.query('INSERT INTO imports(workspace_id,source_path,content_hash,content_id) VALUES($1,$2,$3,$4)',
            [workspace.id,sourcePath,hash,id]);
          if (canAuto) for(const target of targetAccounts) {
            const pkey=`folder:${hash}:${target.id}`;
            await client.query(`INSERT INTO publication_targets(id,workspace_id,content_id,account_id,scheduled_at,idempotency_key)
              VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
              [randomUUID(),workspace.id,id,target.id,manifest.scheduledAt,pkey]);
          }
          await client.query('COMMIT');
        } catch(e) { await client.query('ROLLBACK'); throw e; }
        finally {client.release();}
        await logEvent(workspace.id,'signal.ingested',`Imported ${folder.name}${canAuto?' and scheduled approved destinations':''}`,id);
        results.push({workspace:workspace.slug,folder:folder.name,outcome:canAuto?'auto_scheduled':'imported_draft',
          detail:autoRequested&&!canAuto?'Auto-publishing gate unmet; retained as draft':undefined});
      } catch(e) {
        results.push({workspace:workspace.slug,folder:folder.name,outcome:'error',detail:e instanceof Error?e.message:String(e)});
      }
    }
  }
  return results;
}
