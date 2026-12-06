import { redirect } from 'next/navigation';
import { getUser } from '@/lib/server/auth';
import { isDbConnectError } from '@/lib/server/db';
import LoginForm from '@/components/LoginForm';
import Atmosphere from '@/components/Atmosphere';
export const dynamic='force-dynamic';
export default async function LoginPage(){
  try {
    if(await getUser()) redirect('/app');
  } catch(e) {
    // Re-throw Next.js control-flow signals (redirect, notFound) — they carry a digest.
    if ((e as { digest?: string })?.digest) throw e;
    if (!isDbConnectError(e)) throw e;
    // Database unreachable — render branded service-unavailable; never grant access.
    return (
      <main className="login-screen" aria-label="Service unavailable">
        <Atmosphere intensity="auth"/>
        <div className="login-brand"><span className="brand-lg">s2s2s.</span><span>A MITTERBERGER:LAB PRODUCT</span></div>
        <div className="login-panel">
          <div className="overline">SERVICE STATUS</div>
          <h1>Temporarily unavailable.</h1>
          <p className="muted">The service is temporarily unavailable. Please try again in a moment.</p>
        </div>
        <div className="login-foot">S₁ SOURCE <span>→</span> S₂ SYNTHESIS <span>→</span> S₃ SOCIAL</div>
      </main>
    );
  }
  return (
    <main className="login-screen">
      <Atmosphere intensity="auth"/>
      <div className="login-brand"><span className="brand-lg">s2s2s.</span><span>A MITTERBERGER:LAB PRODUCT</span></div>
      <div className="login-panel"><div className="overline">SYSTEM ACCESS / 001</div>
        <h1>Everything is a signal.</h1><p className="muted">A secure workspace for content and publishing operations.</p>
        <LoginForm/></div>
      <div className="login-foot">S₁ SOURCE <span>→</span> S₂ SYNTHESIS <span>→</span> S₃ SOCIAL</div>
    </main>
  );
}
