import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { artCode, getArtifact, readArtifactBytes } from '@/lib/files';
import { analyzeSheet, readWorkbook } from '@/lib/excel/workbook';
import { isUp, loadIntegration } from '@/lib/channels/integrations';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, PageHeader } from '@/components/ui';
import { Dropzone } from '@/components/Dropzone';
import { convertXlsAction, generateSheetAction, onedriveAction, requestImportAction, summarizeSheetAction, uploadSheetAction } from '../../actions3';

export const dynamic = 'force-dynamic';

export default async function SheetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sheet?: string }> }) {
  await requireMember();
  const a = await getArtifact(Number((await params).id)).catch(() => null);
  if (!a) notFound();
  const sp = await searchParams;
  let wb: Awaited<ReturnType<typeof readWorkbook>> | null = null; let err = '';
  if (a.kind === 'xlsx' || a.kind === 'csv' || a.kind === 'xls') { try { wb = await readWorkbook(a.kind, await readArtifactBytes(a)); } catch (e: any) { err = e.message; } } else err = 'Not a spreadsheet.';
  const sheet = wb?.sheets.find((s) => s.name === sp.sheet) ?? wb?.sheets[0];
  const an = sheet ? analyzeSheet(sheet) : null;
  const versions = await db.select().from(schema.artifacts).where(eq(schema.artifacts.title, a.title));
  const ms = await loadIntegration('msgraph');
  const sync = isUp(ms.status) ? await import('@/lib/channels/msgraph').then((m) => m.syncStatus(a.id)).catch(() => null) : null;
  const v: any = a.verification;
  return (
    <div className="p-4 md:p-6">
      <PageHeader title={`${artCode(a.id)} · ${a.fileName}`} subtitle={`${a.source} · v${a.version}${a.parentId ? ` (previous: ${artCode(a.parentId)})` : ''} · ${Math.round(a.size / 1024)} kB`} actions={<div className="flex gap-2"><a className="btn" href={`/api/artifacts/${a.id}`}>Download</a>{isUp(ms.status) && <ActionForm action={onedriveAction}><input type="hidden" name="op" value="export" /><input type="hidden" name="artifactId" value={a.id} /><button className="btn-ghost">Export to OneDrive (new copy)</button></ActionForm>}{isUp(ms.status) && sync && sync.state !== 'not_from_onedrive' && <ActionForm action={onedriveAction} confirm="Overwrite the original OneDrive file with this version? It is blocked automatically if the file changed in OneDrive."><input type="hidden" name="op" value="sync" /><input type="hidden" name="artifactId" value={a.id} /><button className="btn-ghost">Sync back to original</button></ActionForm>}</div>} />
      {err && <p className="mb-3 text-sm text-rose-300">{err}</p>}
      {sync && sync.state !== 'not_from_onedrive' && <Card title="OneDrive sync" className="mb-4"><p className="text-sm"><Badge tone={sync.state === 'in_sync' ? 'green' : sync.state === 'unknown' ? 'gray' : 'amber'}>{sync.state.replace(/_/g, ' ')}</Badge> <span className="text-white/70">{sync.detail}</span> {sync.webUrl && <a className="text-sky-300" href={sync.webUrl} target="_blank" rel="noreferrer">open</a>}</p></Card>}
      {a.kind === 'xls' && <Card title="Legacy .xls" className="mb-4 border-amber-400/20"><p className="mb-2 text-sm text-white/70">Read with a converter (values only). Convert to .xlsx to edit, summarise or import — the original stays unchanged.</p><ActionForm action={convertXlsAction}><input type="hidden" name="artifactId" value={a.id} /><button className="btn">Convert to .xlsx</button></ActionForm></Card>}
      {v && <Card title="Verification" className="mb-4"><p className="text-sm">{v.ok ? <Badge tone="green">verified</Badge> : <Badge tone="red">problems</Badge>} {v.checked !== undefined ? `${v.checked}/${v.formulas} formulas recomputed${v.mismatches?.length ? `, ${v.mismatches.length} mismatch(es)` : ', all match'}` : ''} {v.notes?.join(' ')}</p>
        {v.charts?.length ? <ul className="mt-1 text-xs text-white/60">{v.charts.map((c: any, i: number) => <li key={i}>{c.ok ? '✓' : '✗'} chart “{c.title}” ({c.type.replace('Chart', '')}) on {c.sheet}{c.problem ? ` — ${c.problem}` : ''}</li>)}</ul> : null}</Card>}
      {Array.isArray((a.meta as any)?.history) && <Card title="History" className="mb-4"><ul className="text-xs text-white/60">{(a.meta as any).history.map((h: any, i: number) => <li key={i}>{h.at?.slice(0, 16).replace('T', ' ')} · {h.action} by {h.by}{h.reason ? ` — ${h.reason}` : ''}{h.changes ? ` (${h.changes.length} cell(s))` : ''}{h.webUrl ? ` → ${h.webUrl}` : ''}</li>)}</ul></Card>}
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
            {sheet && a.kind !== 'xls' && <ActionForm action={summarizeSheetAction} className="mb-3 space-y-1 rounded-lg bg-white/[0.03] p-2"><div className="text-xs text-white/60">Pivot summary + native chart</div><input type="hidden" name="artifactId" value={a.id} /><input type="hidden" name="sheet" value={sheet.name} />
              <select className="input py-1 text-xs" name="groupBy">{sheet.headers.map((h) => <option key={h}>{h}</option>)}</select>
              <select className="input py-1 text-xs" name="sum">{(an?.columns.filter((c) => c.type === 'number' || c.type === 'mixed') ?? []).map((c) => <option key={c.header}>{c.header}</option>)}</select>
              <select className="input py-1 text-xs" name="chart"><option value="column">Column chart</option><option value="bar">Bar chart</option><option value="pie">Pie chart</option><option value="line">Line chart</option><option value="area">Area chart</option></select>
              <button className="btn w-full py-1 text-xs">Create summary workbook</button></ActionForm>}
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
