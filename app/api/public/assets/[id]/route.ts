import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { q } from '@/lib/server/db';
import { safeCompareHex, signPublicAsset } from '@/lib/server/security';
export const runtime='nodejs';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}) {
  const {id}=await params;
  const url=new URL(request.url);
  const expires=Number(url.searchParams.get('expires'));
  const signature=url.searchParams.get('signature')||'';
  if(!/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(expires) || expires<Math.floor(Date.now()/1000)
    || expires>Math.floor(Date.now()/1000)+86400 || !safeCompareHex(signature,signPublicAsset(id,expires)))
    return new Response('Not found',{status:404});
  const asset=(await q<{storage_path:string;mime_type:string}>('SELECT storage_path,mime_type FROM assets WHERE id=$1',[id])).rows[0];
  if(!asset) return new Response('Not found',{status:404});
  const root=resolve('storage/media');
  const file=resolve(asset.storage_path);
  if(!file.startsWith(root+sep)) return new Response('Not found',{status:404});
  try {
    const bytes=await readFile(file);
    return new Response(new Uint8Array(bytes),{headers:{'Content-Type':asset.mime_type,
      'Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff'}});
  } catch {return new Response('Not found',{status:404});}
}
