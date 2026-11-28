import { redirect } from 'next/navigation';
import { getUser } from '@/lib/server/auth';
import Dashboard from '@/components/Dashboard';
export const dynamic='force-dynamic';
export default async function AppPage(){
  const user=await getUser(); if(!user) redirect('/login');
  return <Dashboard/>;
}
