import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { isSetupComplete } from '@/lib/auth';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Field } from '@/components/ui';
import { setupAdmin } from '../actions';
import { AuthShell } from '../AuthShell';

export const dynamic = 'force-dynamic';
export default async function SetupPage() {
  if (await isSetupComplete()) redirect('/login');
  const [admin] = await db.select().from(schema.members).where(eq(schema.members.role, 'ADMIN'));
  return (
    <AuthShell title="First-time setup" subtitle="Create the administrator account. Nobody else can use this page once setup is complete.">
      {!admin ? <p className="text-sm text-rose-300">The database has not been seeded. Run setup-windows.bat first.</p> : (
        <ActionForm action={setupAdmin} className="space-y-3" resetOnSuccess={false}>
          <div className="rounded-lg bg-white/5 p-3 text-sm"><div className="text-white/50 text-xs">Administrator</div>{admin.fullName}<div className="text-xs text-white/50">{admin.position}</div></div>
          <Field label="Email"><input className="input" name="email" type="email" required autoComplete="email" /></Field>
          <Field label="Password (min. 10 characters, letters + numbers)"><input className="input" name="password" type="password" required minLength={10} autoComplete="new-password" /></Field>
          <Field label="Repeat password"><input className="input" name="password2" type="password" required autoComplete="new-password" /></Field>
          <Submit className="w-full">Create administrator</Submit>
        </ActionForm>
      )}
    </AuthShell>
  );
}
