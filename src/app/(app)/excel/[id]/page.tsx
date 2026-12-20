import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { artCode, getArtifact, readArtifactBytes } from '@/lib/files';
import { analyzeSheet, readWorkbook } from '@/lib/excel/workbook';
import { loadIntegration } from '@/lib/channels/integrations';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, PageHeader } from '@/components/ui';
import { Dropzone } from '@/components/Dropzone';
import { generateSheetAction, onedriveAction, requestImportAction, uploadSheetAction } from '../../actions3';

export const dynamic = 'force-dynamic';

export default async function SheetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sheet?: string }> }) {
  await requireMember();
  const a = await getArtifact(Number((await params).id)).catch(() => null);
  if (!a) notFound();
  const sp = await searchParams;
  let wb: Awaited<ReturnType<typeof readWorkbook>> | null = null; let err = '';
  if (a.kind === 'xlsx' || a.kind === 'csv') { try { wb = await readWorkbook(a.kind, await readArtifactBytes(a)); } catch (e: any) { err = e.message; } } else err = 'Legacy .xls files cannot be read. Save as .xlsx and upload a new version.';
  const sheet = wb?.sheets.find((s) => s.name === sp.sheet) ?? wb?.sheets[0];
  const an = sheet ? analyzeSheet(sheet) : null;
  const versions = await db.select().from(schema.artifacts).where(eq(schema.artifacts.title, a.title));
  const ms = await loadIntegration('msgraph');
  const v: any = a.verification;
  return (
    <div className="p-4 md:p-6">
      <PageHeader title={`${artCode(a.id)} · ${a.fileName}`} subtitle={`${a.source} · v${a.version}${a.parentId ? ` (previous: ${artCode(a.parentId)})` : ''} · ${Math.round(a.size / 1024)} kB`} actions={<div className="flex gap-2"><a className="btn" href={`/api/artifacts/${a.id}`}>Download</a>{ms.status === 'connected' && <ActionForm action={onedriveAction}><input type="hidden" name="op" value="export" /><input type="hidden" name="artifactId" value={a.id} /><button className="btn-ghost">Export to OneDrive</button></ActionForm>}</div>} />
      {err && <p className="mb-3 text-sm text-rose-300">{err}</p>}
      {v && <Card title="Verification" className="mb-4"><p className="text-sm">{v.ok ? <Badge tone="green">verified</Badge> : <Badge tone="red">problems</Badge>} {v.checked !== undefined ? `${v.checked}/${v.formulas} formulas recomputed${v.mismatches?.length ? `, ${v.mismatches.length} mismatch(es)` : ', all match'}` : ''} {v.notes?.join(' ')}</p></Card>}
      {wb && <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1">{wb.sheets.map((s) => <a key={s.name} href={`?sheet=${encodeURIComponent(s.name)}`} className={`rounded px-2 py-1 text-xs ${s.name === sheet?.name ? 'bg-brand-500/40' : 'bg-white/5 text-white/60'}`}>{s.name} ({s.rowCount})</a>)}</div>
          {sheet && <Card title={`${sheet.name} — ${sheet.rowCount} rows, header on row ${sheet.headerRow}${sheet.formulas ? `, ${sheet.formulas} formula cells` : ''}`}>
            <div className="max-h-[520px] overflow-auto"><table className="tbl text-xs"><thead><tr><th>#</th>{sheet.headers.map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>{sheet.rows.slice(0, 200).map((r, i) => <tr key={i}><td className="text-white/30">{i + sheet.headerRow + 1}</td>{r.map((c, j) => <td key={j} className={typeof c === 'number' ? 'text-right font-mono' : ''}>{c === null ? '' : typeof c === 'number' ? c.toLocaleString('id-ID') : String(c)}</td>)}</tr>)}</tbody></table></div>
            {sheet.rowCount > 200 && <p className="mt-1 text-xs text-white/40">Showing 200 of {sheet.rowCount} rows.</p>}
          </Card>}
        </div>
        <div className="space-y-4">
          {an && <Card title="Analysis (deterministic)">
            {an.warnings.length ? <ul className="mb-2 space-y-1 text-xs text-amber-300">{an.warnings.map((w, i) => <li key={i}>⚠ {w}</li>)}</ul> : <p className="mb-2 text-xs text-emerald-300">No problems detected.</p>}
            <table className="tbl text-xs"><thead><tr><th>Column</th><th>Type</th><th>Empty</th><th>Sum</th></tr></thead><tbody>{an.columns.map((c) => <tr key={c.header}><td>{c.header}</td><td>{c.type}</td><td>{c.missing || ''}</td><td className="text-right font-mono">{c.sum !== undefined ? c.sum.toLocaleString('id-ID') : ''}</td></tr>)}</tbody></table>
            {an.columns.some((c) => c.outliers?.length) && <div className="mt-2 text-xs text-white/60">Unusual values: {an.columns.filter((c) => c.outliers?.length).map((c) => `${c.header} rows ${c.outliers!.map((o) => o.row).join(', ')}`).join('; ')}</div>}
          </Card>}
          <Card title="Actions">
            <ActionForm action={generateSheetAction} className="mb-3"><input type="hidden" name="template" value="analysis" /><input type="hidden" name="artifactId" value={a.id} /><input type="hidden" name="title" value={`Analisis ${a.fileName}`} /><Submit>Create analysis workbook</Submit></ActionForm>
            <ActionForm action={requestImportAction} className="mb-3"><input type="hidden" name="artifactId" value={a.id} /><input type="hidden" name="sheet" value={sheet?.name ?? ''} /><button className="btn-ghost w-full">Import as expenses (needs finance approval)</button></ActionForm>
            <p className="mb-1 text-xs text-white/50">Upload a corrected version (keeps this one):</p>
            <ActionForm action={uploadSheetAction} className="space-y-2"><input type="hidden" name="parentId" value={a.id} /><input type="hidden" name="title" value={a.title} /><Dropzone accept=".xlsx,.csv" /><button className="btn-ghost w-full">Upload new version</button></ActionForm>
          </Card>
          {versions.length > 1 && <Card title="Versions"><ul className="text-xs">{versions.sort((x, y) => x.version - y.version).map((x) => <li key={x.id}><a className="text-sky-300" href={`/excel/${x.id}`}>{artCode(x.id)}</a> v{x.version} · {x.source}</li>)}</ul></Card>}
        </div>
      </div>}
    </div>
  );
}
