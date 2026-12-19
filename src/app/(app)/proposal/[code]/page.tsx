import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { getSectionByCode, listMembers, sectionVersions, SECTION_STATUSES } from '@/lib/services/core';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Field, PageHeader } from '@/components/ui';
import { restoreVersionAction, saveSectionAction } from '../../actions';
import { fmtDateTime, taskCode } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function SectionPage({ params }: { params: Promise<{ code: string }> }) {
  const me = await requireMember();
  const s = await getSectionByCode(decodeURIComponent((await params).code));
  const [members, versions, related] = await Promise.all([listMembers(), sectionVersions(s.id), db.select().from(schema.tasks).where(eq(schema.tasks.sectionId, s.id))]);
  const editable = can(me, 'proposal.edit.any') || (s.ownerMemberId === me.id && can(me, 'proposal.edit.own'));
  return (
    <div className="p-4 md:p-6">
      <Link href="/proposal" className="text-xs text-sky-300">← Proposal</Link>
      <PageHeader title={`${s.code} ${s.title}`} subtitle={`BAB ${s.chapter} — ${s.chapterTitle}`} actions={<Badge>{s.status}</Badge>} />
      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        <Card>
          {!editable && <p className="mb-3 text-sm text-amber-300">Read-only: only the section owner or the team leader can edit.</p>}
          <ActionForm action={saveSectionAction} className="space-y-3" resetOnSuccess={false}>
            <input type="hidden" name="id" value={s.id} />
            <div className="grid grid-cols-2 gap-2">
              <Field label="Status"><select className="input" name="status" defaultValue={s.status} disabled={!editable}>{SECTION_STATUSES.map((x) => <option key={x}>{x}</option>)}</select></Field>
              <Field label="Owner"><select className="input" name="owner" defaultValue={s.ownerMemberId ?? ''} disabled={!can(me, 'proposal.edit.any')}><option value="">Unassigned</option>{members.map((m) => <option key={m.id} value={m.id}>{m.fullName}</option>)}</select></Field>
            </div>
            <Field label="Draft content"><textarea className="input min-h-[360px] font-[inherit] leading-relaxed" name="content" defaultValue={s.content} readOnly={!editable} placeholder="Write this section here. Use real data from the partner interview and observation." /></Field>
            <Field label="Notes"><textarea className="input" name="notes" rows={3} defaultValue={s.notes} readOnly={!editable} /></Field>
            {editable && <Submit>Save (keeps previous version)</Submit>}
          </ActionForm>
        </Card>
        <div className="space-y-4">
          <Card title="Related tasks">{related.length ? related.map((t) => <div key={t.id} className="mb-1 text-sm"><span className="font-mono text-xs text-white/45">{taskCode(t.id)}</span> {t.title} <Badge>{t.status}</Badge></div>) : <p className="text-xs text-white/40">No tasks linked to this section.</p>}</Card>
          <Card title={`Version history (${versions.length})`}>
            {versions.length ? versions.map((v) => (
              <details key={v.id} className="mb-2 rounded-lg bg-white/5 p-2 text-xs">
                <summary className="cursor-pointer">{fmtDateTime(v.createdAt)} · {v.editedBy ?? '—'} · {v.content.trim().split(/\s+/).filter(Boolean).length} words</summary>
                <div className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap text-white/70">{v.content || '(empty)'}</div>
                {editable && <ActionForm action={restoreVersionAction} className="mt-2"><input type="hidden" name="versionId" value={v.id} /><button className="btn-ghost text-xs">Restore this version</button></ActionForm>}
              </details>
            )) : <p className="text-xs text-white/40">Saved edits appear here.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}
