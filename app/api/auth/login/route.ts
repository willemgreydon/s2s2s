import { z } from 'zod';
import { headers } from 'next/headers';
import { assertSameOrigin, newSession, responseError } from '@/lib/server/auth';
import { audit, isDbConnectError, q } from '@/lib/server/db';
import { checkPassword } from '@/lib/server/security';
import { assertNotThrottled, clearThrottle, recordFailure, requestSource, throttleScope } from '@/lib/server/throttle';
export const runtime='nodejs';
// Bounded input length prevents hashing-based resource exhaustion; no composition
// rules; long passphrases allowed. Failures are always the same generic message.
const schema=z.object({email:z.email().max(320),password:z.string().min(1).max(4096)});
export async function POST(request:Request) {
  try {
    await assertSameOrigin();
    const parsed=schema.safeParse(await request.json());
    if (!parsed.success) return Response.json({error:'Invalid credentials'},{status:401});
    const email=parsed.data.email.toLowerCase();
    const scope=throttleScope(email, requestSource(await headers()));
    try { await assertNotThrottled(scope); }
    catch { await audit({type:'auth.throttled',outcome:'locked'}); return Response.json({error:'Invalid credentials'},{status:429}); }
    const user=(await q<{id:string;password_hash:string;status:string}>('SELECT id,password_hash,status FROM users WHERE email=$1',[email])).rows[0];
    const ok = !!user && user.status==='active' && checkPassword(parsed.data.password,user.password_hash);
    if (!ok) {
      await recordFailure(scope);
      await audit({type:'auth.failed',actorId:user?.id ?? null,outcome:'invalid_credentials'});
      return Response.json({error:'Invalid credentials'},{status:401});
    }
    await clearThrottle(scope);
    await newSession(user.id);
    await audit({type:'auth.succeeded',actorId:user.id,outcome:'session_created'});
    return Response.json({ok:true});
  } catch(e) {
    if (isDbConnectError(e)) return Response.json({error:'Service temporarily unavailable'},{status:503});
    return responseError(e);
  }
}
