import { redirect } from 'next/navigation';
import { currentMember, isSetupComplete } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export default async function Home() {
  if (!(await isSetupComplete())) redirect('/setup');
  if (!(await currentMember())) redirect('/login');
  redirect('/dashboard');
}
