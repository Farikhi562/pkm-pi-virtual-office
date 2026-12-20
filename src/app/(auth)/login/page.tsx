import { redirect } from 'next/navigation';
import { currentMember, isSetupComplete } from '@/lib/auth';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Field } from '@/components/ui';
import { login } from '../actions';
import { AuthShell } from '../AuthShell';

export const dynamic = 'force-dynamic';
export default async function LoginPage() {
  if (!(await isSetupComplete())) redirect('/setup');
  if (await currentMember()) redirect('/dashboard');
  return (
    <AuthShell title="Sign in" subtitle="Team members activate their account from the invitation link sent by the team leader.">
      <ActionForm action={login} className="space-y-3" resetOnSuccess={false}>
        <Field label="Email"><input className="input" name="email" type="email" required autoComplete="email" /></Field>
        <Field label="Password"><input className="input" name="password" type="password" required autoComplete="current-password" /></Field>
        <Submit className="w-full">Enter the office</Submit>
      </ActionForm>
    </AuthShell>
  );
}
