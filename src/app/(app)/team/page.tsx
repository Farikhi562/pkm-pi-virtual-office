import { requireMember } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { listMembers } from '@/lib/services/core';
import { ActionForm } from '@/components/ActionForm';
import { Badge, Card, PageHeader } from '@/components/ui';
import { PageIntro } from '@/components/guide/PageIntro';
import { deactivateAction, inviteAction } from '../actions';
import { fmtDateTime } from '@/lib/util';
import { db, schema } from '@/db';

export const dynamic = 'force-dynamic';
export default async function TeamPage() {
  const me = await requireMember();
  const [members, agents] = await Promise.all([listMembers(), db.select().from(schema.agents)]);
  const admin = can(me, 'team.manage');
  return (
    <div className="p-4 md:p-6">
      <PageHeader title="Tim" subtitle="Anggota manusia, peran, tanggung jawab, dan tautan undangan. Asisten AI tercantum terpisah dan tidak pernah bertindak sebagai anggota." />
      <PageIntro module="team" />
      <div className="grid gap-4 lg:grid-cols-2">
        {members.map((m) => (
          <Card key={m.id} title={m.fullName} actions={<Badge tone={m.active ? 'green' : 'gray'}>{m.active ? 'active' : 'not activated'}</Badge>}>
            <div className="text-sm text-white/70">{m.position}</div>
            <div className="mt-1 text-xs text-white/45">{m.role === 'ADMIN' ? 'Full project access' : `${m.division.toLowerCase()} permissions`}{m.email ? ` · ${m.email}` : ''}</div>
            <ul className="mt-2 list-disc pl-5 text-xs text-white/60">{m.responsibilities.map((r) => <li key={r}>{r}</li>)}</ul>
            <div className="mt-2 text-xs text-white/50">AI support: {agents.filter((a) => a.supportsMemberId === m.id).map((a) => `${a.name} (${a.role})`).join(', ') || '—'}</div>
            {admin && m.id !== me.id && <div className="mt-3 flex flex-wrap gap-2">
              <ActionForm action={inviteAction} resetOnSuccess={false}><input type="hidden" name="memberId" value={m.id} /><button className="btn-ghost text-xs">{m.active ? 'New sign-in link (reset)' : 'Create invitation link'}</button></ActionForm>
              {m.active && <ActionForm action={deactivateAction} confirm={`Deactivate ${m.fullName}? They will be signed out.`}><input type="hidden" name="memberId" value={m.id} /><button className="btn-ghost text-xs text-rose-300">Deactivate</button></ActionForm>}
              {m.inviteExpiresAt && <span className="text-xs text-white/40">invite valid until {fmtDateTime(m.inviteExpiresAt)}</span>}
            </div>}
          </Card>
        ))}
      </div>
      {admin && <p className="mt-4 text-xs text-white/45">Invitation links are shown once. Send each link privately to the member (for example by WhatsApp); they choose their own email and password. No shared passwords exist.</p>}
    </div>
  );
}
