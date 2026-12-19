import { and, eq, gt } from 'drizzle-orm';
import { db, schema } from '@/db';
import { sha256 } from '@/lib/crypto';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Field } from '@/components/ui';
import { activate } from '../actions';
import { AuthShell } from '../AuthShell';

export const dynamic = 'force-dynamic';
export default async function ActivatePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = '' } = await searchParams;
  const [m] = token ? await db.select().from(schema.members).where(and(eq(schema.members.inviteTokenHash, sha256(token)), gt(schema.members.inviteExpiresAt, new Date()))) : [];
  return (
    <AuthShell title="Activate your account" subtitle="Choose the email and password you will use to sign in.">
      {!m ? <p className="text-sm text-rose-300">This invitation link is invalid or expired. Ask the team leader for a new one.</p> : (
        <ActionForm action={activate} className="space-y-3" resetOnSuccess={false}>
          <input type="hidden" name="token" value={token} />
          <div className="rounded-lg bg-white/5 p-3 text-sm">{m.fullName}<div className="text-xs text-white/50">{m.position}</div></div>
          <Field label="Email"><input className="input" name="email" type="email" required /></Field>
          <Field label="Password (min. 10 characters, letters + numbers)"><input className="input" name="password" type="password" required minLength={10} /></Field>
          <Field label="Repeat password"><input className="input" name="password2" type="password" required /></Field>
          <Submit className="w-full">Activate</Submit>
        </ActionForm>
      )}
    </AuthShell>
  );
}
