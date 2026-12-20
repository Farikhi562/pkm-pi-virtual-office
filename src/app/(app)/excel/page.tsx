import Link from 'next/link';
import { desc, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { artCode, filesEnabled, largeUploadBytes, largeUploadsEnabled } from '@/lib/files';
import { LargeUpload } from '@/components/LargeUpload';
import { isUp, loadIntegration } from '@/lib/channels/integrations';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { PageIntro } from '@/components/guide/PageIntro';
import { Dropzone } from '@/components/Dropzone';
import { generateSheetAction, onedriveAction, registerUploadAction, uploadSheetAction } from '../actions3';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';

export default async function ExcelPage() {
  await requireMember();
  const files = await db.select().from(schema.artifacts).where(inArray(schema.artifacts.kind, ['xlsx', 'csv', 'xls'])).orderBy(desc(schema.artifacts.id)).limit(100);
  const ms = await loadIntegration('msgraph');
  let oneDrive: any[] | null = null; let odError = '';
  if (isUp(ms.status)) { try { const { listWorkbooks } = await import('@/lib/channels/msgraph'); oneDrive = await listWorkbooks(); } catch (e: any) { odError = e.message; } }
  return (
    <div className="p-4 md:p-6">
      <PageHeader title="Excel — data & anggaran" subtitle="Unggah, analisis, dan buat workbook .xlsx asli. Angka dihitung oleh aplikasi, bukan AI; file asli tidak pernah ditimpa — setiap perubahan menjadi versi baru." />
      <PageIntro module="excel" />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Card title="Workbook" actions={<a href="#unggah-excel" className="btn-ghost text-xs">+ Unggah file</a>}>
            {files.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>ID</th><th>File</th><th>Source</th><th>Ver.</th><th>Verified</th><th>By</th><th>Date</th><th></th></tr></thead>
              <tbody>{files.map((a) => <tr key={a.id}><td className="font-mono text-xs"><Link className="text-sky-300" href={`/excel/${a.id}`}>{artCode(a.id)}</Link></td><td><Link className="hover:underline" href={`/excel/${a.id}`}>{a.fileName}</Link>{a.executionId ? <Link className="ml-1 text-[11px] text-white/40" href={`/executions/${a.executionId}`}>EXEC-{a.executionId}</Link> : null}</td><td><Badge tone={a.source === 'generated' ? 'violet' : 'gray'}>{a.source}</Badge></td><td className="text-xs">v{a.version}</td><td>{a.source === 'generated' ? <Badge tone={a.verified ? 'green' : 'amber'}>{a.verified ? 'yes' : 'no'}</Badge> : '—'}</td><td className="text-xs">{a.agentId ?? a.createdBy}</td><td className="text-xs text-white/45">{fmtDateTime(a.createdAt)}</td><td><a className="text-xs text-sky-300" href={`/api/artifacts/${a.id}`}>Download</a></td></tr>)}</tbody></table></div> : <Empty title="Belum ada workbook" action={<a href="#unggah-excel" className="btn text-xs">Unggah RAB atau rekap pengeluaran</a>}>Unggah file Excel/CSV di panel “Unggah”, atau buat workbook baru dari template di “Buat workbook sekarang”.</Empty>}
          </Card>
          <Card title="Microsoft OneDrive / Excel Online (optional)">
            {!isUp(ms.status) ? <p className="text-sm text-white/50">Not connected ({ms.status.replace(/_/g, ' ')}). Local upload and download work without it. Connect it in <Link className="text-sky-300" href="/integrations">Integrations</Link>.</p>
              : odError ? <p className="text-sm text-rose-300">{odError}</p>
              : <>{oneDrive!.length ? <ul className="space-y-1 text-sm">{oneDrive!.map((f) => <li key={f.id} className="flex items-center gap-2"><span className="flex-1 truncate">{f.name}</span><span className="text-xs text-white/40">{fmtDateTime(f.lastModifiedDateTime)}</span><ActionForm action={onedriveAction}><input type="hidden" name="op" value="import" /><input type="hidden" name="itemId" value={f.id} /><button className="btn-ghost py-1 text-xs">Import copy</button></ActionForm></li>)}</ul> : <p className="text-sm text-white/45">No .xlsx files found in OneDrive.</p>}
                <p className="mt-2 text-[11px] text-white/35">Imports are copies with a sync history; later edits in OneDrive are not pulled automatically. Export any workbook from its page.</p></>}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Unggah" className="scroll-mt-24">
            <div id="unggah-excel" className="scroll-mt-24" />
            {largeUploadsEnabled() ? <LargeUpload purpose="excel" register={registerUploadAction} maxMb={Math.round(largeUploadBytes() / 1048576)} accept=".xlsx,.xls,.csv" hint=".xlsx, .xls or .csv — the original is always kept" extraFields={<Field label="Title (optional)"><input className="input" name="title" /></Field>} />
              : filesEnabled() ? <ActionForm action={uploadSheetAction} className="space-y-2"><Dropzone accept=".xlsx,.csv,.xls" hint=".xlsx, .xls or .csv" /><Field label="Title (optional)"><input className="input" name="title" /></Field><Submit>Upload</Submit></ActionForm> : <p className="text-sm text-amber-300">File storage not connected.</p>}
          </Card>
          <Card title="Buat workbook sekarang">
            <ActionForm action={generateSheetAction} className="space-y-2">
              <Field label="Template"><select className="input" name="template"><option value="budget">Budget: RAB, Realisasi, Perbandingan, Ringkasan, Bukti</option><option value="evidence_tracking">Evidence tracking per proposal section</option><option value="task_tracker">Task tracker</option></select></Field>
              <Field label="Title"><input className="input" name="title" defaultValue="PKM-PI Workbook" /></Field>
              <Submit>Generate & verify</Submit>
            </ActionForm>
            <p className="mt-2 text-[11px] text-white/35">Built from the app&apos;s records with formulas, totals, filters, data validation and conditional formatting; then re-opened and every formula recomputed. Includes native Excel charts (column, bar, line, pie, area) and named ranges.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
