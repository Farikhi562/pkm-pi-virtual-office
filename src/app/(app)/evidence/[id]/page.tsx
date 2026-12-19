import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '@/lib/auth';
import { canEditEvidence, evidenceDetail } from '@/lib/evidence/service';
import { EVIDENCE_CATEGORIES, categoryLabel, evCode } from '@/lib/evidence/constants';
import { listMembers, listSections } from '@/lib/services/core';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { evidenceStatusAction, extractEvidenceAction, linkEvidenceAction, reextractTextAction, updateEvidenceAction } from '../../actions2';
import { fmtDate, fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
const NEXT: Record<string, { to: string; label: string; cls: string }[]> = {
  uploaded: [{ to: 'awaiting_review', label: 'Submit for review', cls: 'btn' }], extracted: [{ to: 'awaiting_review', label: 'Submit for review', cls: 'btn' }],
  awaiting_review: [{ to: 'verified', label: 'Verify', cls: 'btn' }, { to: 'rejected', label: 'Reject', cls: 'btn-danger' }],
  verified: [{ to: 'awaiting_review', label: 'Re-open review', cls: 'btn-ghost' }], rejected: [{ to: 'awaiting_review', label: 'Re-open review', cls: 'btn-ghost' }], archived: [{ to: 'awaiting_review', label: 'Restore', cls: 'btn-ghost' }], processing: [],
};

export default async function EvidenceItem({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMember();
  const id = Number((await params).id);
  if (!id) notFound();
  const d = await evidenceDetail(id).catch(() => null); if (!d) notFound();
  const { e, links, events, doc } = d;
  const [members, sections] = await Promise.all([listMembers(), listSections()]);
  const editable = canEditEvidence(me, e);
  const name = (x: string | null) => members.find((m) => m.id === x)?.fullName ?? x ?? '—';
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <Link href="/evidence" className="text-xs text-sky-300">← Evidence Vault</Link>
      <PageHeader title={`${evCode(e.id)} ${e.title}`} subtitle={`${categoryLabel(e.category)} · collected ${fmtDate(e.collectedAt)} · responsible ${name(e.responsibleMemberId)}`} actions={<Badge>{e.status}</Badge>} />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Card title="AI extraction (unverified until a person verifies this evidence)">
            {e.extraction ? <>
              <div className="mb-2 text-xs text-white/45">{e.extraction.provider}/{e.extraction.model}</div>
              {e.extraction.summary && <p className="mb-3 text-sm text-white/80">{e.extraction.summary}</p>}
              <ul className="space-y-1.5 text-sm">{e.extraction.facts.map((f, i) => <li key={i} className={f.valid ? '' : 'text-amber-300'}>{f.valid ? '•' : '⚠'} {f.text} <span className="font-mono text-[11px] text-sky-300">{f.refs.map((r) => `[${r}]`).join(' ') || '[no citation]'}</span>{!f.valid && <span className="text-[11px]"> — citation missing or not in this document; ignore unless you confirm it</span>}</li>)}</ul>
              {e.extraction.missing.length > 0 && <div className="mt-3 text-sm"><div className="label">Missing information (not in this document)</div><ul className="list-disc pl-5 text-white/70">{e.extraction.missing.map((m, i) => <li key={i}>{m}</li>)}</ul></div>}
              {(e.extraction as any).suggestedSections?.length > 0 && <div className="mt-3 text-xs text-white/60">Suggested sections: {(e.extraction as any).suggestedSections.join(', ')} (link them on the right if you agree)</div>}
            </> : <p className="text-sm text-white/45">{e.extractionStatus === 'queued' ? 'AI analysis is queued or waiting for a free provider…' : e.extractionStatus === 'failed' ? 'The last AI analysis failed — see the audit trail.' : 'Not analysed yet.'}</p>}
            {editable && <ActionForm action={extractEvidenceAction} className="mt-3"><input type="hidden" name="id" value={e.id} /><button className="btn-ghost text-sm" disabled={e.status === 'processing'}>{e.extraction ? 'Run AI extraction again' : 'Run AI extraction'}</button></ActionForm>}
          </Card>
          <Card title={`Source text (${e.segments.length} segments — the labels the AI must cite)`}>
            {doc && <div className="mb-2 text-sm">File: <a className="text-sky-300" href={`/api/files/${doc.storedName}`} target="_blank">{doc.fileName}</a> ({Math.round(doc.size / 1024)} KB)</div>}
            <div className="max-h-[420px] space-y-1 overflow-y-auto rounded-lg bg-black/20 p-2 text-[12.5px]">{e.segments.length ? e.segments.map((s, i) => <div key={i}><span className="mr-2 font-mono text-[11px] text-sky-300">[{evCode(e.id)} {s.ref}]</span>{s.text}</div>) : <span className="text-white/40">No readable text. For photos or scans, type a description in the content field.</span>}</div>
            {editable && doc && <ActionForm action={reextractTextAction} className="mt-2"><input type="hidden" name="id" value={e.id} /><button className="text-xs text-sky-300">Re-read text from file</button></ActionForm>}
          </Card>
          <Card title="Audit trail">
            {events.map((x) => <div key={x.id} className="flex gap-3 border-b border-white/5 py-1 text-xs"><span className="w-28 shrink-0 text-white/45">{fmtDateTime(x.createdAt)}</span><span className="w-28 shrink-0">{x.actor}</span><span className="text-white/80">{x.action}{x.fromStatus || x.toStatus ? ` (${x.fromStatus ?? '—'} → ${x.toStatus ?? '—'})` : ''}</span><span className="text-white/55">{x.note}</span></div>)}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Verification">
            <div className="flex flex-wrap gap-2">{(NEXT[e.status] ?? []).map((n) => (
              <ActionForm key={n.to} action={evidenceStatusAction} resetOnSuccess={false} className="w-full">
                <input type="hidden" name="id" value={e.id} /><input type="hidden" name="to" value={n.to} />
                {(n.to === 'rejected' || n.to === 'verified') && <input className="input mb-1 text-xs" name="note" placeholder={n.to === 'rejected' ? 'Reason (required)' : 'Review note (optional)'} />}
                <button className={`${n.cls} w-full`}>{n.label}</button>
              </ActionForm>))}
              {e.status !== 'archived' && e.status !== 'processing' && <ActionForm action={evidenceStatusAction} className="w-full"><input type="hidden" name="id" value={e.id} /><input type="hidden" name="to" value="archived" /><button className="btn-ghost w-full text-xs">Archive</button></ActionForm>}
            </div>
            <p className="mt-2 text-xs text-white/45">Verify means a team member checked the document and the extracted facts against the original. Only the team leader or the responsible division can verify.</p>
          </Card>
          <Card title="Linked proposal sections">
            {links.length ? links.map((l) => <div key={l.sectionId} className="mb-1 flex items-center gap-2 text-sm"><span className="flex-1">{l.code} {l.title}</span><ActionForm action={linkEvidenceAction}><input type="hidden" name="id" value={e.id} /><input type="hidden" name="sectionId" value={l.sectionId} /><input type="hidden" name="link" value="remove" /><button className="text-xs text-rose-300">unlink</button></ActionForm></div>) : <p className="text-xs text-white/45">Not linked yet.</p>}
            <ActionForm action={linkEvidenceAction} className="mt-2 flex gap-2"><input type="hidden" name="id" value={e.id} /><select className="input" name="sectionId">{sections.map((s) => <option key={s.id} value={s.id}>{s.code} {s.title}</option>)}</select><button className="btn">Link</button></ActionForm>
          </Card>
          <Card title="Details">
            <ActionForm action={updateEvidenceAction} className="space-y-2" resetOnSuccess={false}>
              <input type="hidden" name="id" value={e.id} />
              <Field label="Title"><input className="input" name="title" defaultValue={e.title} disabled={!editable} /></Field>
              <Field label="Category"><select className="input" name="category" defaultValue={e.category} disabled={!editable}>{EVIDENCE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
              <div className="grid grid-cols-2 gap-2"><Field label="Collected"><input className="input" type="date" name="collectedAt" defaultValue={e.collectedAt ?? ''} disabled={!editable} /></Field>
                <Field label="Responsible"><select className="input" name="responsible" defaultValue={e.responsibleMemberId ?? ''} disabled={!editable}>{members.map((m) => <option key={m.id} value={m.id}>{m.fullName.split(' ')[0]}</option>)}</select></Field></div>
              <Field label="Source"><input className="input" name="source" defaultValue={e.source} disabled={!editable} /></Field>
              <Field label="Content / transcript"><textarea className="input" name="content" rows={5} defaultValue={e.content} disabled={!editable} /></Field>
              <Field label="Notes"><textarea className="input" name="notes" rows={2} defaultValue={e.notes} disabled={!editable} /></Field>
              {editable && <Submit className="w-full">Save (verified items go back to review if the content changes)</Submit>}
            </ActionForm>
            <div className="mt-2 text-xs text-white/40">Created {fmtDateTime(e.createdAt)} by {e.createdBy} · division {e.division}</div>
          </Card>
        </div>
      </div>
    </div>
  );
}
