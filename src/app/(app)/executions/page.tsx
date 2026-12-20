import Link from 'next/link';
import { desc, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { canUseAgent } from '@/lib/rbac';
import { execCode, listExecutions } from '@/lib/exec/engine';
import { toolsFor } from '@/lib/exec/tools';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { StatusLegend } from '@/components/guide/StatusLegend';
import { ExecStatusBadge } from '@/components/guide/StatusBadge';
import { assignWorkAction, startWorkflowAction } from '../actions3';
import { WORKFLOWS } from '@/lib/exec/workflows';
import { EXECUTION_STATUSES } from '@/lib/guide/content';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';

const EXAMPLES = [
  ['coordinator', 'Review proposal kita dengan panduan PKM-PI aktif, identifikasi bukti yang belum ada, dan siapkan sheet Excel pelacakan.'],
  ['product', 'Analisis panduan PKM-PI untuk BAB 1, bandingkan dengan proposal kita, dan buat dokumen analisis kesenjangan.'],
  ['finance', 'Siapkan analisis keuangan PKM-PI dari catatan Excel yang diunggah dan RAB saat ini.'],
  ['coordinator', 'Siapkan tinjauan operasional lengkap untuk minggu ini dari semua divisi.'],
];

const MEMBER: Record<string, string> = { fauzan: 'Fauzan · Ketua tim', chantika: 'Chantika · Operasional', dian: 'Dian · Keuangan', fawwaz: 'Fawwaz · Teknis' };
const AGENT_NAME: Record<string, string> = { coordinator: 'Lumi', operations: 'Raka', product: 'Nara', finance: 'Sena', technical: 'Bima' };

export default async function ExecutionsPage() {
  const me = await requireMember();
  const actor = { id: me.id, role: me.role, division: me.division };
  const [rows, agents] = await Promise.all([listExecutions(80), db.select().from(schema.agents)]);
  const ids = rows.map((r) => r.id);
  const steps = ids.length ? await db.select({ executionId: schema.executionSteps.executionId, status: schema.executionSteps.status }).from(schema.executionSteps).where(inArray(schema.executionSteps.executionId, ids)) : [];
  const files = ids.length ? await db.select({ executionId: schema.artifacts.executionId }).from(schema.artifacts).where(inArray(schema.artifacts.executionId, ids)) : [];
  const usable = agents.filter((a) => canUseAgent(actor, a.id));
  const sheets = await db.select({ id: schema.artifacts.id, fileName: schema.artifacts.fileName }).from(schema.artifacts).where(inArray(schema.artifacts.kind, ['xlsx', 'csv', 'xls'])).orderBy(desc(schema.artifacts.id)).limit(15);
  const active = (id: string) => rows.filter((r) => r.agentId === id && !['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(r.status)).length;

  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Pekerjaan AI" subtitle="Beri agen AI pekerjaan nyata: AI merencanakan langkah, memakai tool yang diizinkan, membuat file, memeriksa ulang, lalu melapor — atau berhenti untuk bertanya kepadamu." />
      <PageIntro module="executions" />

      <details className="mb-4 rounded-xl border border-white/10 bg-black/10 p-3">
        <summary className="cursor-pointer text-xs font-medium text-sky-300">Arti setiap status pekerjaan ({EXECUTION_STATUSES.length} status)</summary>
        <div className="mt-3"><StatusLegend compact /></div>
      </details>

      {agents.length > 0 && (
        <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-5">
          {agents.map((a) => (
            <Link key={a.id} href={`/agents/${a.id}`} className="card py-3 transition hover:border-brand-400/40">
              <div className="text-sm font-medium">{a.name}</div>
              <div className="text-xs text-white/45">{a.role}</div>
              <div className="mt-1 text-xs"><span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] ${active(a.id) ? 'border-sky-400/20 bg-sky-500/15 text-sky-300' : 'border-white/10 bg-white/5 text-white/60'}`}>{active(a.id)} sedang berjalan</span> <span className="text-white/35">{toolsFor(a.id).length} tool</span></div>
            </Link>
          ))}
        </div>
      )}

      <Card title="Workflow divisi siap pakai" className="mb-4">
        <p className="mb-3 text-xs leading-relaxed text-white/55">
          Rencana tetap per divisi untuk pekerjaan yang sering berulang. Setiap proses menghasilkan file nyata yang dibuka ulang dan diperiksa; teks laporan memakai AI gratis dari data yang tercatat. Perubahan keuangan dan pengiriman pesan tetap menunggu persetujuan.
        </p>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {Object.entries(MEMBER).map(([m, label]) => {
            const canRun = m === me.id || me.role === 'ADMIN';
            return (
              <div key={m} className={`rounded-xl border p-3 ${m === me.id ? 'border-brand-400/40 bg-brand-500/5' : 'border-white/10'}`}>
                <div className="mb-2 text-sm font-medium">{label}</div>
                <div className="space-y-2">
                  {WORKFLOWS.filter((w) => w.member === m).map((w) => (
                    <ActionForm key={w.id} action={startWorkflowAction} className="rounded-lg bg-white/[0.03] p-2" resetOnSuccess={false}>
                      <input type="hidden" name="workflowId" value={w.id} />
                      <div className="text-sm font-medium">{w.title}</div>
                      <div className="mt-0.5 text-[11px] leading-relaxed text-white/50">{w.description}</div>
                      <div className="mt-1.5 text-[11px] text-white/40">Hasil: {w.deliverables.join(' · ')}</div>
                      {w.id === 'ops.weekly_instagram' && <div className="mt-1 text-[11px] text-amber-200/75">Tidak pernah memublikasikan sendiri. Untuk menjalankan dari halaman Media Sosial, buka <Link href="/social#studio" className="text-sky-300 hover:underline">Studio Konten</Link>.</div>}
                      {w.needsSpreadsheet && (
                        <select className="input mt-1.5 py-1 text-xs" name="artifactId" defaultValue="">
                          {[<option key="" value="">Spreadsheet terbaru yang diunggah</option>, ...sheets.map((x) => <option key={x.id} value={x.id}>ART-{String(x.id).padStart(3, '0')} {x.fileName}</option>)]}
                        </select>
                      )}
                      {canRun
                        ? <button className="btn mt-2 w-full py-1 text-xs">Jalankan workflow</button>
                        : <p className="mt-1.5 text-[11px] leading-snug text-white/35">Hanya {label.split(' · ')[0]} atau ketua tim yang dapat menjalankan workflow ini.</p>}
                    </ActionForm>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
        <Card title="Beri pekerjaan baru" className="scroll-mt-20">
          <div id="beri-pekerjaan" className="scroll-mt-24" />
          {usable.length ? (
            <ActionForm action={assignWorkAction} className="space-y-2" resetOnSuccess={false}>
              <Field label="Agen AI"><select className="input" name="agentId" defaultValue="coordinator">{usable.map((a) => <option key={a.id} value={a.id}>{a.name} — {a.role}</option>)}</select></Field>
              <Field label="Instruksi"><textarea className="input" name="instruction" rows={5} required placeholder="Jelaskan hasil yang kamu butuhkan, untuk siapa, dari data mana…" /></Field>
              <Submit>Mulai pekerjaan</Submit>
            </ActionForm>
          ) : <p className="text-sm text-white/55">Peranmu belum bisa memberi pekerjaan baru di sini. Kamu tetap bisa melihat dan mengunduh hasil pekerjaan yang sudah ada.</p>}
          <div className="mt-3 space-y-1 text-xs text-white/50">
            <div className="font-medium text-white/60">Contoh instruksi</div>
            {EXAMPLES.map(([a, t], i) => <div key={i} className="rounded bg-white/[0.03] p-2"><span className="text-white/35">{AGENT_NAME[a] ?? a}:</span> {t}</div>)}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-white/40">Agen hanya memakai tool yang diizinkan. Perhitungan angka dilakukan aplikasi, bukan AI. Catatan keuangan, pesan ke luar, dan publikasi selalu menunggu persetujuan manusia.</p>
        </Card>

        <Card title={`Daftar pekerjaan (${rows.length})`}>
          {rows.length ? (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>ID</th><th>Agen</th><th>Instruksi</th><th>Status</th><th>Langkah</th><th>File</th><th>Dari</th><th>Dibuat</th></tr></thead>
                <tbody>
                  {rows.map((r) => {
                    const st = steps.filter((s) => s.executionId === r.id);
                    return (
                      <tr key={r.id}>
                        <td className="font-mono text-xs"><Link className="text-sky-300 hover:underline" href={`/executions/${r.id}`}>{execCode(r.id)}</Link>{r.parentId ? <div className="text-[10px] text-white/35">dari {execCode(r.parentId)}</div> : null}</td>
                        <td className="text-xs">{AGENT_NAME[r.agentId] ?? agents.find((a) => a.id === r.agentId)?.name ?? r.agentId}</td>
                        <td className="max-w-[420px]">
                          <Link href={`/executions/${r.id}`} className="line-clamp-2 hover:underline">{r.instruction}</Link>
                          {r.waitingFor ? <div className="mt-0.5 text-xs text-amber-300">Menunggu: {r.waitingFor.slice(0, 120)}</div> : null}
                        </td>
                        <td><ExecStatusBadge status={r.status} /></td>
                        <td className="text-xs">{st.filter((s) => s.status === 'done').length}/{st.length}</td>
                        <td className="text-xs">{files.filter((f) => f.executionId === r.id).length}</td>
                        <td className="text-xs">{r.channel}</td>
                        <td className="text-xs text-white/45">{fmtDateTime(r.createdAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty
              title="Belum ada pekerjaan AI"
              action={<a href="#beri-pekerjaan" className="btn text-xs">Beri pekerjaan pertama</a>}
            >
              Mulai dengan menulis instruksi di panel “Beri pekerjaan baru”, atau pilih workflow divisi di atas. Hasil dan prosesnya akan muncul di tabel ini.
            </Empty>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-white/40">
            Bila pekerjaan menunggu persetujuan, buka menu <Link href="/approvals" className="text-sky-300 hover:underline">Persetujuan</Link>. Bila AI butuh jawabanmu, buka detail pekerjaan lalu isi jawabannya.
          </p>
        </Card>
      </div>
    </div>
  );
}
