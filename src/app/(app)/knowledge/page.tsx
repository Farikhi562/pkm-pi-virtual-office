import Link from 'next/link';
import { requireMember } from '@/lib/auth';
import { COLLECTIONS, kbCode, knowledgePending, listKnowledge, searchKnowledge } from '@/lib/knowledge/service';
import { kickWorker } from '@/lib/agents/orchestrator';
import { filesEnabled, largeUploadBytes, largeUploadsEnabled, maxUploadBytes } from '@/lib/files';
import { LargeUpload } from '@/components/LargeUpload';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { Dropzone } from '@/components/Dropzone';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { registerUploadAction, uploadKnowledgeAction } from '../actions3';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
const ST: Record<string, string> = { ready: 'green', needs_review: 'amber', processing: 'violet', queued: 'violet', uploaded: 'gray', failed: 'red' };

export default async function KnowledgePage({ searchParams }: { searchParams: Promise<{ q?: string; all?: string }> }) {
  const me = await requireMember();
  const sp = await searchParams;
  const docs = await listKnowledge();
  if (await knowledgePending()) kickWorker();   // continue queued OCR/processing in the background
  const hits = sp.q ? await searchKnowledge(sp.q, { limit: 12, includeInactive: sp.all === '1' }) : [];
  const active = docs.find((d) => d.collection === 'guideline' && d.active);
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Basis Pengetahuan PKM-PI" subtitle="Panduan resmi dan dokumen tim yang menjadi sumber jawaban para agen AI. Jawaban selalu menyebut dokumen, halaman, dan bagian; aturan yang tidak ada di sumber tidak ditampilkan sebagai aturan." />
      <PageIntro module="knowledge" />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Card title={active ? <>Active guideline: <Link className="text-sky-300" href={`/knowledge/${active.id}`}>{kbCode(active.id)} {active.title}</Link> {active.versionLabel && <Badge tone="blue">{active.versionLabel}</Badge>}</> : 'No active guideline yet'}>
            {active ? <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4"><div><div className="text-xs text-white/40">Pages</div>{active.pageCount}</div><div><div className="text-xs text-white/40">Headings</div>{active.headings.length}</div><div><div className="text-xs text-white/40">Rules found</div>{active.rules.length}</div><div><div className="text-xs text-white/40">Review notes</div>{active.issues.length}</div></div>
              : <p className="text-sm text-white/50">Upload the official PKM-PI guide (PDF) as “Official guideline”. The first guideline becomes active automatically; later versions wait for the team leader.</p>}
          </Card>
          <Card title="Search the knowledge base">
            <form className="flex flex-wrap items-center gap-2"><input className="input min-w-0 basis-full sm:flex-1 sm:basis-auto" name="q" defaultValue={sp.q} placeholder="e.g. batas biaya iklan sosial media, syarat BAB 1, TIDAK LOLOS" /><label className="flex items-center gap-1 whitespace-nowrap text-xs text-white/50"><input type="checkbox" name="all" value="1" defaultChecked={sp.all === '1'} /> older versions</label><button className="btn-ghost">Search</button></form>
            {sp.q && (hits.length ? <ul className="mt-3 space-y-2">{hits.map((h, i) => <li key={i} className="rounded-lg bg-white/[0.03] p-3 text-sm"><div className="mb-1 flex flex-wrap gap-2 text-xs"><Link className="font-mono text-sky-300" href={`/knowledge/${h.docId}?page=${h.page}`}>[{h.cite}]</Link><span className="text-white/45">{h.doc}{h.version ? ` · ${h.version}` : ''}</span><span className="text-white/35">{h.section}</span>{h.collection === 'guideline' && !h.active && <Badge tone="gray">superseded</Badge>}</div><p className="whitespace-pre-wrap text-white/75">{h.text.slice(0, 700)}</p></li>)}</ul> : <p className="mt-3 text-sm text-white/45">No matching passage.</p>)}
          </Card>
          <Card title="Documents">
            {docs.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>ID</th><th>Title</th><th>Type</th><th>Version</th><th>Status</th><th>Pages</th><th>Uploaded</th></tr></thead>
              <tbody>{docs.map((d) => <tr key={d.id}><td className="font-mono text-xs"><Link className="text-sky-300" href={`/knowledge/${d.id}`}>{kbCode(d.id)}</Link></td><td><Link href={`/knowledge/${d.id}`} className="hover:underline">{d.title}</Link> {d.active && <Badge tone="green">active</Badge>}</td><td className="text-xs">{COLLECTIONS[d.collection as keyof typeof COLLECTIONS] ?? d.collection}</td><td className="text-xs">{d.versionLabel || '—'}</td><td><Badge tone={ST[d.status]}>{d.status}</Badge>{(d.status === 'processing' || d.status === 'queued') && d.progress.total ? <div className="mt-0.5 text-[10px] text-white/45">OCR {d.progress.done}/{d.progress.total} pages</div> : null}</td><td className="text-xs">{d.pageCount}</td><td className="text-xs text-white/45">{d.uploadedBy} · {fmtDateTime(d.createdAt)}</td></tr>)}</tbody></table></div> : <Empty title="Belum ada dokumen di Basis Pengetahuan" action={<a href="#unggah-pengetahuan" className="btn text-xs">Unggah dokumen pertama</a>}>Unggah panduan resmi PKM-PI (PDF) atau dokumen kerja tim di panel “Unggah dokumen” agar bisa dipakai AI sebagai sumber jawaban.</Empty>}
          </Card>
        </div>
        <Card title="Unggah dokumen" className="scroll-mt-24">
          <div id="unggah-pengetahuan" className="scroll-mt-24" />
          {largeUploadsEnabled() ? <>
            <LargeUpload purpose="knowledge" register={registerUploadAction} maxMb={Math.round(largeUploadBytes() / 1048576)} accept=".pdf,.docx,.doc,.xlsx,.xls,.csv,.txt,.md,.pptx,.png,.jpg,.jpeg,.webp,.zip" hint={`PDF (digital or scanned), DOCX/DOC, PPTX, XLSX/XLS/CSV, TXT, photos, ZIP · up to ${Math.round(largeUploadBytes() / 1048576)} MB each, sent directly to private storage`}
              extraFields={<>
              <Field label="Type"><select className="input" name="collection" defaultValue={me.role === 'ADMIN' ? 'guideline' : 'working'}>{Object.entries(COLLECTIONS).map(([k, v]) => <option key={k} value={k} disabled={k === 'guideline' && me.role !== 'ADMIN'}>{v}</option>)}</select></Field>
              <Field label="Title (optional)"><input className="input" name="title" placeholder="Panduan PKM-PI 2026" /></Field>
              <Field label="Version label (optional)"><input className="input" name="versionLabel" placeholder="2026 · fix 1" /></Field>
            </>} />
            <p className="mt-2 text-[11px] text-white/35">Scanned pages and photos are read with free OCR (Indonesian + English) in the background, page by page; each page keeps its confidence and low-confidence pages are flagged. Tables are rebuilt where the PDF has a text layer. Nothing incomplete is marked “ready”.</p>
          </> : filesEnabled() ? <ActionForm action={uploadKnowledgeAction} className="space-y-2">
            <Dropzone multiple accept=".pdf,.docx,.doc,.xlsx,.xls,.csv,.txt,.md,.pptx,.png,.jpg,.jpeg,.webp,.zip" hint={`max ${Math.round(maxUploadBytes() / 1024 / 1024)} MB (local mode)`} />
            <Field label="Type"><select className="input" name="collection" defaultValue={me.role === 'ADMIN' ? 'guideline' : 'working'}>{Object.entries(COLLECTIONS).map(([k, v]) => <option key={k} value={k} disabled={k === 'guideline' && me.role !== 'ADMIN'}>{v}</option>)}</select></Field>
              <Field label="Title (optional)"><input className="input" name="title" placeholder="Panduan PKM-PI 2026" /></Field>
              <Field label="Version label (optional)"><input className="input" name="versionLabel" placeholder="2026 · fix 1" /></Field>
            <Submit>Upload & process</Submit>
          </ActionForm> : <p className="text-sm text-amber-300">File storage is not connected on this deployment.</p>}
        </Card>
      </div>
    </div>
  );
}
