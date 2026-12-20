import Link from 'next/link';
import { requireMember } from '@/lib/auth';
import { COLLECTIONS, kbCode, listKnowledge, searchKnowledge } from '@/lib/knowledge/service';
import { filesEnabled, maxUploadBytes } from '@/lib/files';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { Dropzone } from '@/components/Dropzone';
import { LiveRefresh } from '@/components/LiveRefresh';
import { uploadKnowledgeAction } from '../actions3';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
const ST: Record<string, string> = { ready: 'green', needs_review: 'amber', processing: 'violet', uploaded: 'gray', failed: 'red' };

export default async function KnowledgePage({ searchParams }: { searchParams: Promise<{ q?: string; all?: string }> }) {
  const me = await requireMember();
  const sp = await searchParams;
  const docs = await listKnowledge();
  const hits = sp.q ? await searchKnowledge(sp.q, { limit: 12, includeInactive: sp.all === '1' }) : [];
  const active = docs.find((d) => d.collection === 'guideline' && d.active);
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="PKM-PI Knowledge Base" subtitle="The official guideline and team documents every AI employee works from. Answers cite document, page and section; nothing that is not in a source is presented as a rule." />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Card title={active ? <>Active guideline: <Link className="text-sky-300" href={`/knowledge/${active.id}`}>{kbCode(active.id)} {active.title}</Link> {active.versionLabel && <Badge tone="blue">{active.versionLabel}</Badge>}</> : 'No active guideline yet'}>
            {active ? <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4"><div><div className="text-xs text-white/40">Pages</div>{active.pageCount}</div><div><div className="text-xs text-white/40">Headings</div>{active.headings.length}</div><div><div className="text-xs text-white/40">Rules found</div>{active.rules.length}</div><div><div className="text-xs text-white/40">Review notes</div>{active.issues.length}</div></div>
              : <p className="text-sm text-white/50">Upload the official PKM-PI guide (PDF) as “Official guideline”. The first guideline becomes active automatically; later versions wait for the team leader.</p>}
          </Card>
          <Card title="Search the knowledge base">
            <form className="flex gap-2"><input className="input" name="q" defaultValue={sp.q} placeholder="e.g. batas biaya iklan sosial media, syarat BAB 1, TIDAK LOLOS" /><label className="flex items-center gap-1 whitespace-nowrap text-xs text-white/50"><input type="checkbox" name="all" value="1" defaultChecked={sp.all === '1'} /> older versions</label><button className="btn-ghost">Search</button></form>
            {sp.q && (hits.length ? <ul className="mt-3 space-y-2">{hits.map((h, i) => <li key={i} className="rounded-lg bg-white/[0.03] p-3 text-sm"><div className="mb-1 flex flex-wrap gap-2 text-xs"><Link className="font-mono text-sky-300" href={`/knowledge/${h.docId}?page=${h.page}`}>[{h.cite}]</Link><span className="text-white/45">{h.doc}{h.version ? ` · ${h.version}` : ''}</span><span className="text-white/35">{h.section}</span>{h.collection === 'guideline' && !h.active && <Badge tone="gray">superseded</Badge>}</div><p className="whitespace-pre-wrap text-white/75">{h.text.slice(0, 700)}</p></li>)}</ul> : <p className="mt-3 text-sm text-white/45">No matching passage.</p>)}
          </Card>
          <Card title="Documents">
            {docs.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>ID</th><th>Title</th><th>Type</th><th>Version</th><th>Status</th><th>Pages</th><th>Uploaded</th></tr></thead>
              <tbody>{docs.map((d) => <tr key={d.id}><td className="font-mono text-xs"><Link className="text-sky-300" href={`/knowledge/${d.id}`}>{kbCode(d.id)}</Link></td><td><Link href={`/knowledge/${d.id}`} className="hover:underline">{d.title}</Link> {d.active && <Badge tone="green">active</Badge>}</td><td className="text-xs">{COLLECTIONS[d.collection as keyof typeof COLLECTIONS] ?? d.collection}</td><td className="text-xs">{d.versionLabel || '—'}</td><td><Badge tone={ST[d.status]}>{d.status}</Badge></td><td className="text-xs">{d.pageCount}</td><td className="text-xs text-white/45">{d.uploadedBy} · {fmtDateTime(d.createdAt)}</td></tr>)}</tbody></table></div> : <Empty>No documents yet.</Empty>}
          </Card>
        </div>
        <Card title="Upload">
          {filesEnabled() ? <ActionForm action={uploadKnowledgeAction} className="space-y-2">
            <Dropzone multiple accept=".pdf,.docx,.doc,.xlsx,.xls,.csv,.txt,.md,.pptx,.png,.jpg,.jpeg,.webp,.zip" hint={`PDF, DOCX, PPTX, XLSX/CSV, TXT, images, ZIP · max ${Math.round(maxUploadBytes() / 1024 / 1024)} MB`} />
            <Field label="Type"><select className="input" name="collection" defaultValue={me.role === 'ADMIN' ? 'guideline' : 'working'}>{Object.entries(COLLECTIONS).map(([k, v]) => <option key={k} value={k} disabled={k === 'guideline' && me.role !== 'ADMIN'}>{v}</option>)}</select></Field>
            <Field label="Title (optional)"><input className="input" name="title" placeholder="Panduan PKM-PI 2026" /></Field>
            <Field label="Version label (optional)"><input className="input" name="versionLabel" placeholder="2026 · fix 1" /></Field>
            <Submit>Upload & process</Submit>
            <p className="text-[11px] text-white/35">Processing extracts text per page, headings, rules, evaluation weights and dates. Tables and unreadable pages are flagged for a person to check — they are never silently treated as complete. Bigger files can be sent through the Telegram bot (up to 20 MB).</p>
          </ActionForm> : <p className="text-sm text-amber-300">File storage is not connected on this deployment.</p>}
        </Card>
      </div>
    </div>
  );
}
