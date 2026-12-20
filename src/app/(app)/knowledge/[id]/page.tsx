/* eslint-disable @next/next/no-img-element -- page images come from a private, authenticated route (not optimisable by next/image) */
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { COLLECTIONS, getKnowledge, kbCode } from '@/lib/knowledge/service';
import type { Rule } from '@/lib/knowledge/extract';
import { ActionForm } from '@/components/ActionForm';
import { Badge, Card, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { knowledgeAdminAction } from '../../actions3';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
const KIND_LABEL: Record<string, string> = { disqualification: 'Disqualification (TIDAK LOLOS)', budget: 'Budget & funding', format: 'Format', eligibility: 'Eligibility', output: 'Outputs & reporting', content: 'Required content', deadline: 'Dates & deadlines', evaluation: 'Evaluation criteria (weights)', requirement: 'Other requirements' };

export default async function KnowledgeDoc({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const me = await requireMember();
  const d = await getKnowledge(Number((await params).id)).catch(() => null);
  if (!d) notFound();
  const page = Number((await searchParams).page ?? 0);
  const chunks = await db.select().from(schema.knowledgeChunks).where(eq(schema.knowledgeChunks.docId, d.id)).orderBy(asc(schema.knowledgeChunks.page), asc(schema.knowledgeChunks.id));
  const pages = [...new Set(chunks.map((c) => c.page))];
  const allPages = d.pageCount ? Array.from({ length: d.pageCount }, (_, i) => i + 1) : pages;
  const curPage = page || pages[0] || 1;
  const shown = chunks.filter((c) => c.page === curPage);
  const ocrInfo = (d.ocr as any)[String(curPage)] as { confidence: number } | undefined;
  const [art] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, d.artifactId));
  const canImage = !!art && ['pdf', 'png', 'jpg', 'webp'].includes(art.kind);
  const rules = d.rules as Rule[];
  const kinds = Object.keys(KIND_LABEL).filter((k) => rules.some((r) => r.kind === k));
  const diff: any = d.diff;
  const leader = me.role === 'ADMIN';
  const op = (o: string, label: string, cls = 'btn-ghost', confirm?: string) => <ActionForm action={knowledgeAdminAction} confirm={confirm}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="op" value={o} /><button className={cls}>{label}</button></ActionForm>;
  return (
    <div className="p-4 md:p-6">
      {(d.status === 'processing' || d.status === 'queued') && <LiveRefresh />}
      <PageHeader title={`${kbCode(d.id)} · ${d.title}`} subtitle={`${COLLECTIONS[d.collection as keyof typeof COLLECTIONS]} · ${d.versionLabel || 'no version label'} · uploaded by ${d.uploadedBy} ${fmtDateTime(d.createdAt)}`}
        actions={<div className="flex flex-wrap gap-2">{d.active ? <Badge tone="green">active guideline</Badge> : null}<Badge>{d.status}</Badge><a className="btn-ghost" href={`/api/artifacts/${d.artifactId}?inline=1`} target="_blank">Original file</a>
          {leader && d.collection === 'guideline' && !d.active && d.status !== 'failed' && op('activate', 'Make active guideline', 'btn', 'Make this version the active guideline? Older versions stay available.')}
          {leader && d.status === 'needs_review' && op('reviewed', 'I checked the flagged pages', 'btn-ghost')}
          {leader && op('reprocess', 'Re-process')}</div>} />
      <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
        <div className="space-y-4">
          {diff && <Card title={`Changes compared with ${kbCode(diff.against)} (the active version)`}>
            <p className="mb-2 text-xs text-white/50">{diff.added.length} added · {diff.removed.length} removed · {diff.changed.length} changed · {diff.unchanged} unchanged rules. The active guideline only changes when the team leader confirms.</p>
            {diff.changed.slice(0, 20).map((c: any, i: number) => <div key={i} className="mb-2 rounded bg-white/[0.03] p-2 text-xs"><div className="text-rose-300/80 line-through">{c.from.text}</div><div className="text-emerald-300">{c.to.text}</div><div className="text-white/35">p.{c.to.page}</div></div>)}
            {diff.added.slice(0, 20).map((r: any, i: number) => <div key={'a' + i} className="mb-1 text-xs text-emerald-300">+ {r.text} <span className="text-white/35">p.{r.page}</span></div>)}
            {diff.removed.slice(0, 20).map((r: any, i: number) => <div key={'r' + i} className="mb-1 text-xs text-rose-300">− {r.text} <span className="text-white/35">p.{r.page}</span></div>)}
          </Card>}
          {d.issues.length > 0 && <Card title="Needs human review" className="border-amber-400/20"><ul className="space-y-1 text-xs text-amber-200">{d.issues.map((i, k) => <li key={k}>{i.page ? <a className="mr-1 text-sky-300" href={`?page=${i.page}`}>p.{i.page}</a> : null}{i.issue}</li>)}</ul></Card>}
          {(d.status === 'processing' || d.status === 'queued') && <Card title="Processing" className="border-violet-400/20"><p className="text-sm">Stage: {d.progress.stage || 'starting'} · OCR {d.progress.done}/{d.progress.total} page(s). Processing continues in the background; this page refreshes.</p></Card>}
          <Card title={`Page ${curPage}${shown[0]?.printed ? ` (printed ${shown[0].printed})` : ''}${ocrInfo ? ` · OCR ${ocrInfo.confidence}%` : ''}${shown.some((c) => c.kind === 'table') ? ' · table layout' : ''}`}>
            <div className="mb-2 flex flex-wrap gap-1">{allPages.map((p) => <a key={p} href={`?page=${p}`} className={`rounded px-1.5 py-0.5 text-[11px] ${p === curPage ? 'bg-brand-500/40' : (d.ocr as any)[String(p)] ? 'bg-violet-500/20 text-white/70' : 'bg-white/5 text-white/50'}`}>{p}</a>)}</div>
            <div className="grid gap-3 lg:grid-cols-2">
              {canImage && <a href={`/api/knowledge/${d.id}/page/${curPage}`} target="_blank" className="block rounded-lg bg-white p-1"><img src={`/api/knowledge/${d.id}/page/${curPage}`} alt={`Original page ${curPage}`} loading="lazy" className="w-full" /></a>}
              <div>{shown.length ? shown.map((c) => <div key={c.id} className="mb-3"><div className="text-[11px] text-white/35">{c.section}</div><p className={`whitespace-pre-wrap text-sm text-white/80 ${c.kind === 'table' ? 'font-mono text-[12px]' : ''}`}>{c.text}</p></div>) : <p className="text-sm text-white/45">No text extracted on this page.</p>}</div>
            </div>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title={`Rules found (${rules.length})`}>
            <p className="mb-2 text-[11px] text-white/40">Sentences copied from the document that state an obligation, limit, prohibition, date or evaluation weight. Detected automatically — the original document remains the authority.</p>
            {kinds.map((k) => <details key={k} className="mb-2" open={['disqualification', 'evaluation', 'budget'].includes(k)}><summary className="cursor-pointer text-sm">{KIND_LABEL[k]} <span className="text-white/40">({rules.filter((r) => r.kind === k).length})</span></summary>
              <ul className="mt-1 space-y-1">{rules.filter((r) => r.kind === k).map((r) => <li key={r.id} className="rounded bg-white/[0.03] p-2 text-xs"><a className="font-mono text-sky-300" href={`?page=${r.page}`}>p.{r.page}{r.printed ? ` (hal. ${r.printed})` : ''}</a> <span className="text-white/35">{r.section}</span><div className="text-white/75">{r.text}</div></li>)}</ul></details>)}
          </Card>
          <Card title={`Headings (${d.headings.length})`}><ul className="max-h-80 space-y-0.5 overflow-y-auto text-xs">{d.headings.map((h, i) => <li key={i}><a className="text-white/35" href={`?page=${h.page}`}>p.{h.page}</a> {h.title}</li>)}</ul></Card>
        </div>
      </div>
    </div>
  );
}
