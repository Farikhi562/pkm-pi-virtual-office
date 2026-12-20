import Link from 'next/link';
import { desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { coverage, listEvidence } from '@/lib/evidence/service';
import { EVIDENCE_CATEGORIES, EVIDENCE_STATUSES, categoryLabel, evCode } from '@/lib/evidence/constants';
import { listMembers } from '@/lib/services/core';
import { uploadsEnabled } from '@/lib/uploads';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { createEvidenceAction, researchAction } from '../actions2';
import { fmtDate, fmtDateTime, todayISO } from '@/lib/util';

export const dynamic = 'force-dynamic';
const ST: Record<string, string> = { uploaded: 'gray', processing: 'violet', extracted: 'blue', awaiting_review: 'amber', verified: 'green', rejected: 'red', archived: 'gray' };

export default async function EvidencePage({ searchParams }: { searchParams: Promise<{ category?: string; status?: string; q?: string }> }) {
  const me = await requireMember();
  const sp = await searchParams;
  const [items, cov, members, sections] = await Promise.all([listEvidence(sp), coverage(), listMembers(), db.select().from(schema.proposalSections).orderBy(schema.proposalSections.order)]);
  const research = (await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.kind, 'RESEARCH_EVIDENCE')).orderBy(desc(schema.agentJobs.id)).limit(5));
  const refs = await listEvidence({});
  const name = (id: string | null) => members.find((m) => m.id === id)?.fullName.split(' ')[0] ?? '—';
  const supported = cov.filter((c) => c.state === 'supported').length;
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Bukti Pendukung (Evidence Vault)" subtitle="Bukti nyata dari mitra untuk setiap bagian proposal. Hanya bukti yang sudah diverifikasi anggota tim yang dihitung sebagai dukungan — hasil AI tetap belum terverifikasi sampai diperiksa." />
      <PageIntro module="evidence" />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Card title={`Keterlacakan proposal — ${supported}/${cov.length} bagian didukung bukti terverifikasi`}>
            <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Section</th><th>Owner</th><th>Evidence</th><th>Linked</th><th>Expected (not yet verified)</th></tr></thead>
              <tbody>{cov.map((c) => <tr key={c.sectionId}><td><span className="font-mono text-xs text-white/45">{c.code}</span> {c.title}</td><td>{name(c.ownerMemberId)}</td>
                <td><Badge tone={c.state === 'supported' ? 'green' : c.state === 'pending' ? 'amber' : 'gray'}>{c.state === 'supported' ? `verified ${c.verified}` : c.state === 'pending' ? `${c.unverified} unverified` : 'missing'}</Badge></td>
                <td className="text-xs">{c.evidence.map((e) => <Link key={e.id} className="mr-1 text-sky-300" href={`/evidence/${e.id}`}>{evCode(e.id)}</Link>)}</td>
                <td className="text-xs text-white/55">{c.missingCategories.map(categoryLabel).join(', ') || (c.expected.length ? '✓' : '—')}</td></tr>)}</tbody></table></div>
          </Card>
          <Card title="Evidence library">
            <form className="mb-3 flex flex-wrap gap-2">
              <input className="input w-44" name="q" placeholder="Search" defaultValue={sp.q} />
              <select className="input w-52" name="category" defaultValue={sp.category ?? ''}><option value="">All categories</option>{EVIDENCE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
              <select className="input w-44" name="status" defaultValue={sp.status ?? ''}><option value="">All statuses</option>{EVIDENCE_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
              <button className="btn-ghost">Filter</button>
            </form>
            {items.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>ID</th><th>Title</th><th>Category</th><th>Collected</th><th>Responsible</th><th>Status</th><th>AI</th></tr></thead>
              <tbody>{items.map((e) => <tr key={e.id}><td className="font-mono text-xs"><Link className="text-sky-300" href={`/evidence/${e.id}`}>{evCode(e.id)}</Link></td><td><Link href={`/evidence/${e.id}`} className="hover:underline">{e.title}</Link><div className="text-xs text-white/40">{e.source}</div></td><td className="text-xs">{categoryLabel(e.category)}</td><td className="text-xs">{fmtDate(e.collectedAt)}</td><td className="text-xs">{name(e.responsibleMemberId)}</td><td><Badge tone={ST[e.status]}>{e.status}</Badge></td><td className="text-xs text-white/50">{e.extractionStatus === 'done' ? `${e.extraction?.facts.length ?? 0} facts` : e.extractionStatus}</td></tr>)}</tbody></table></div> : <Empty title="Belum ada bukti" action={<a href="#tambah-bukti" className="btn text-xs">Tambah bukti pertama</a>}>Unggah atau catat bukti pertama — misalnya catatan wawancara mitra — di panel “Tambah bukti”.</Empty>}
          </Card>
          <Card title="AI Research Assistant (hanya memakai sumber yang kamu pilih — tanpa akses internet)">
            {refs.length ? <ActionForm action={researchAction} className="space-y-2">
              <div className="max-h-40 overflow-y-auto rounded-lg bg-black/20 p-2 text-xs">{refs.filter((e) => e.status !== 'archived').map((e) => <label key={e.id} className="mr-3 inline-flex items-center gap-1"><input type="checkbox" name="evidenceIds" value={e.id} defaultChecked={e.category === 'research_references'} />{evCode(e.id)} {e.title.slice(0, 40)}</label>)}</div>
              <textarea className="input" name="question" rows={2} placeholder="e.g. Compare what the references say about digital bookkeeping for small food businesses, and which proposal section they support." required />
              <Submit>Ask Nara</Submit>
            </ActionForm> : <p className="text-sm text-white/45">Add research references (papers, articles) as evidence first.</p>}
            {research.map((j) => <details key={j.id} className="mt-3 rounded-lg bg-white/[0.03] p-2 text-sm"><summary className="cursor-pointer"><span className="font-mono text-xs text-white/45">JOB-{String(j.id).padStart(3, '0')}</span> {j.prompt} <Badge>{j.status}</Badge></summary>{j.result ? <div className="prose-report mt-2 text-[13px]">{j.result}</div> : <p className="mt-2 text-xs text-amber-300">{j.error ?? 'Waiting…'}</p>}</details>)}
          </Card>
        </div>
        <Card title="Tambah bukti" className="scroll-mt-24">
          <div id="tambah-bukti" className="scroll-mt-24" />
          <ActionForm action={createEvidenceAction} className="space-y-2" resetOnSuccess={false}>
            <Field label="Title"><input className="input" name="title" required placeholder="Wawancara pemilik usaha — 12 Jan" /></Field>
            <Field label="Category"><select className="input" name="category">{EVIDENCE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
            <div className="grid grid-cols-2 gap-2"><Field label="Date collected"><input className="input" type="date" name="collectedAt" defaultValue={todayISO()} /></Field>
              <Field label="Responsible"><select className="input" name="responsible" defaultValue={me.id}>{members.map((m) => <option key={m.id} value={m.id}>{m.fullName.split(' ')[0]}</option>)}</select></Field></div>
            <Field label="Source"><input className="input" name="source" placeholder="e.g. Interview with owner at the shop" /></Field>
            <Field label={`File (PDF, Word .docx, PNG/JPG — max 4 MB)${uploadsEnabled() ? '' : ' — uploads not enabled'}`}><input className="input text-xs" type="file" name="file" accept=".pdf,.docx,image/png,image/jpeg,image/webp" /></Field>
            <Field label="Or type / paste the content (notes, transcript, chat)"><textarea className="input" name="content" rows={5} /></Field>
            <Field label="Link to proposal section (optional)"><select className="input" name="sectionId"><option value="">—</option>{sections.map((s) => <option key={s.id} value={s.id}>{s.code} {s.title}</option>)}</select></Field>
            <Field label="Notes"><input className="input" name="notes" /></Field>
            <Submit className="w-full">Save evidence</Submit>
          </ActionForm>
          <p className="mt-3 text-xs text-white/45">Last update {fmtDateTime(new Date())}. Photos have no readable text — describe what they show in the content box so the AI can use it.</p>
        </Card>
      </div>
    </div>
  );
}
