import { z } from 'zod';
import { assertSameOrigin, newSession, responseError } from '@/lib/server/auth';
import { q } from '@/lib/server/db';
import { checkPassword } from '@/lib/server/security';
export const runtime='nodejs';
const schema=z.object({email:z.email(),password:z.string().min(1)});
export async function POST(request:Request) {
  try {
    await assertSameOrigin();
    const parsed=schema.safeParse(await request.json());
    if (!parsed.success) return Response.json({error:'Invalid credentials'},{status:401});
    const user=(await q<{id:string;password_hash:string}>('SELECT id,password_hash FROM users WHERE email=$1',
      [parsed.data.email.toLowerCase()])).rows[0];
    if (!user || !checkPassword(parsed.data.password,user.password_hash))
      return Response.json({error:'Invalid credentials'},{status:401});
    await newSession(user.id);
    return Response.json({ok:true});
  } catch(e) {return responseError(e);}
}
