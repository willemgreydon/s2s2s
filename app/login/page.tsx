import { redirect } from 'next/navigation';
import { getUser } from '@/lib/server/auth';
import LoginForm from '@/components/LoginForm';
import Atmosphere from '@/components/Atmosphere';
export const dynamic='force-dynamic';
export default async function LoginPage(){
  if(await getUser()) redirect('/app');
  return <main className="login-screen"><Atmosphere intensity="auth"/><div className="login-brand"><span className="brand-lg">s2s2s.</span><span>A MITTERBERGER:LAB PRODUCT</span></div>
    <div className="login-panel"><div className="overline">SYSTEM ACCESS / 001</div>
      <h1>Everything is a signal.</h1><p className="muted">A secure workspace for content and publishing operations.</p>
      <LoginForm/></div><div className="login-foot">S₁ SOURCE <span>→</span> S₂ SYNTHESIS <span>→</span> S₃ SOCIAL</div></main>;
}
