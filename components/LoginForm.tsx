'use client';
import { useState } from 'react';
import { loginErrorMessage } from '@/lib/shared/auth';
export default function LoginForm(){
  const [email,setEmail]=useState('');const [password,setPassword]=useState('');const [error,setError]=useState('');
  const [working,setWorking]=useState(false);
  async function submit(e:React.FormEvent){
    e.preventDefault();setWorking(true);setError('');
    try {const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email,password})});
      if(r.ok){window.location.href='/app';return;}
      setError(loginErrorMessage(r.status));setWorking(false);}
    catch{setError(loginErrorMessage(undefined));setWorking(false);}
  }
  return <form onSubmit={submit} className="login-form"><label>Email<input required type="email" value={email}
    autoComplete="username" onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label>
    <label>Password<input required type="password" value={password} autoComplete="current-password"
      onChange={e=>setPassword(e.target.value)} placeholder="••••••••••••"/></label>
    {error&&<p role="alert" className="error-text">{error}</p>}
    <button className="primary full" type="submit" disabled={working}>{working?'Signing in…':'Enter workspace →'}</button></form>;
}
