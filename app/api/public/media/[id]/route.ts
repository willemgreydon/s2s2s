import { createHash } from 'node:crypto';
import { resolveDelivery } from '@/lib/server/media/delivery';
import { getStorage } from '@/lib/server/storage/index';
export const runtime = 'nodejs';

// Provider-reachable media fetch (Task N). The URL is a bounded, revocable bearer
// capability (see delivery.ts). Bytes are re-hashed against the object's pinned
// digest before they are served, so a corrupted object is never delivered. Only
// the committed immutable object is reachable — never a filesystem path, a
// quarantine object, or an object the grant does not name.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const expires = Number(url.searchParams.get('expires'));
  const signature = url.searchParams.get('signature') || '';
  const d = await resolveDelivery(id, expires, signature);
  if (!d) return new Response('Not found', { status: 404 });
  let bytes: Buffer;
  try { bytes = await getStorage().getObject(d.storageKey); }
  catch { return new Response('Not found', { status: 404 }); }
  if (createHash('sha256').update(bytes).digest('hex') !== d.contentDigest) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': d.mimeType,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
