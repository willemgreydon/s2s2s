import { cookies, headers } from 'next/headers';
import { randomBytes } from 'node:crypto';
import { q } from './db';
import { sha256 } from './security';
export const COOKIE_NAME = 's2s2s_session';
export async function getUser() {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const result = await q<{id:string;email:string}>(
    `SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=$1 AND s.expires_at>now()`,[sha256(token)]);
  return result.rows[0] ?? null;
}
export async function requireUser() {
  const user = await getUser();
  if (!user) throw new Error('UNAUTHORIZED');
  return user;
}
export async function hasWorkspace(userId:string, workspaceId:string) {
  const result = await q('SELECT 1 FROM memberships WHERE user_id=$1 AND workspace_id=$2',[userId,workspaceId]);
  return result.rowCount === 1;
}
export async function assertWorkspace(userId:string,workspaceId:string) {
  if (!await hasWorkspace(userId,workspaceId)) throw new Error('FORBIDDEN');
}
export async function newSession(userId:string) {
  const token = randomBytes(32).toString('hex');
  await q('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval \'7 days\')',
    [sha256(token),userId]);
  (await cookies()).set(COOKIE_NAME,token,{ httpOnly:true, secure:process.env.SESSION_COOKIE_SECURE==='true',
    sameSite:'lax',path:'/',maxAge:7*86400 });
}
export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE_NAME)?.value;
  if (token) await q('DELETE FROM sessions WHERE token_hash=$1',[sha256(token)]);
  jar.delete(COOKIE_NAME);
}
export async function assertSameOrigin() {
  const h = await headers();
  const origin = h.get('origin');
  const expected = new URL(process.env.APP_URL || 'http://localhost:3000').origin;
  if (origin !== expected) throw new Error('INVALID_ORIGIN');
}
export function responseError(error: unknown) {
  const message = error instanceof Error ? error.message : 'INTERNAL_ERROR';
  const code = message==='UNAUTHORIZED'?401 : message==='FORBIDDEN'?403 : message==='INVALID_ORIGIN'?403 :
    message==='NOT_FOUND'?404 : message==='INVALID_INPUT'?400 : 500;
  if (code===500) console.error('Request failed:',error);
  return Response.json({error:code===500?'Internal server error':message},{status:code});
}
