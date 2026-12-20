import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '@/lib/auth';
import { execCode, executionDetail } from '@/lib/exec/engine';
import { artCode } from '@/lib/files';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { ExecStatusBadge, statusToneClass } from '@/components/guide/StatusBadge';
import { execControlAction } from '../../actions3';
import { fmtDateTime } from '@/lib/util';
import { humanizeError, statusHelpOf } from '@/lib/guide/errors';

export const dynamic = 'force-dynamic';

const AGENT_NAME: Record<string, string> = { coordinator: 'Lumi', operations: 'Raka', product: 'Nara', finance: 'Sena', technical: 'Bima' };
const STEP_TONE: Record<string, string> = { pending: 'gray', running: 'blue', done: 'green', failed: 'red', skipped: 'gray', waiting_approval: 'amber', waiting_child: 'violet' };
const STEP_LABEL: Record<string, string> = {
  pending: 'Menunggu', running: 'Sedang berjalan', done: 'Selesai', failed: 'Gagal', skipped: 'Dilewati',
  waiting_approval: 'Menunggu persetujuan', waiting_child: 'Menunggu sub-tugas',
};
const APPROVAL_TONE: Record<string, string> = { pending: 'amber', approved: 'green', rejected: 'red', failed: 'red' };
const APPROVAL_LABEL: Record<string, string> = { pending: 'Menunggu keputusan', approved: 'Disetujui', rejected: 'Ditolak', failed: 'Gagal dijalankan' };

function Output({ v }: { v: any }) {
  if (!v) return null;
  if (v.markdown) return <div className="prose-report mt-2 max-h-[420px] overflow-y-auto whitespace-pre-wrap rounded bg-black/20 p-3 text-[13px]">{v.markdown}</div>;
  const json = JSON.stringify(v, null, 1);
  return <details className="mt-1"><summary className="cursor-pointer text-xs text-white/40">Keluaran teknis tool ({Math.round(json.length / 1024)} kB)</summary><pre className="mt-1 max-h-72 overflow-auto rounded bg-black/30 p-2 text-[11px] text-white/60">{json.slice(0, 20000)}</pre></details>;
}

export default async function ExecutionPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMember();
  const d = await executionDetail(Number((await params).id)).catch(() => null);
  if (!d) notFound();
  const { ex, steps, artifacts, children, approvals } = d;
  const mine = ex.requestedBy === me.id || me.role === 'ADMIN';
  const terminal = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(ex.status);
  const help = statusHelpOf(ex.status) ?? (ex.status === 'WAITING_PROVIDER'
    ? { key: ex.status, label: 'Menunggu penyedia AI', meaning: 'Semua penyedia AI gratis sedang tidak tersedia; pekerjaan akan dicoba lagi.', tone: 'amber' as const }
    : null);
  const agentName = AGENT_NAME[ex.agentId] ?? ex.agentId;
  const friendlyExError = humanizeError(ex.error);
  const planSource = ex.plan?.source === 'ai' ? 'Rencana disusun AI lalu divalidasi' : ex.plan?.source === 'workflow' ? 'Workflow divisi siap pakai' : 'Playbook otomatis';

  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <Link href="/executions" className="text-xs text-sky-300 hover:underline">← Semua pekerjaan AI</Link>
      <div className="mt-1">
        <PageHeader
          title={`${execCode(ex.id)} · ${agentName}`}
          subtitle={ex.instruction}
          actions={<ExecStatusBadge status={ex.status} />}
        />
      </div>

      {help && (
        <div className={`mb-4 flex flex-wrap items-start gap-3 rounded-xl border p-3 ${statusToneClass(help.tone)}`}>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider opacity-70">Status saat ini</div>
            <div className="text-sm font-semibold">{help.label}</div>
            <p className="mt-0.5 text-xs leading-relaxed opacity-80">{help.meaning}</p>
          </div>
          {ex.status === 'WAITING_APPROVAL' && <Link href="/approvals" className="btn text-xs">Buka Persetujuan</Link>}
        </div>
      )}

      <PageIntro module="executions" />

      <details className="mb-4 rounded-xl border border-white/10 bg-black/10 p-3">
        <summary className="cursor-pointer text-xs font-medium text-sky-300">Cara membaca halaman ini & arti status</summary>
        <p className="mt-2 text-xs leading-relaxed text-white/60">
          Halaman ini adalah detail teknis pekerjaan AI. Bagian “Langkah” menunjukkan apa yang sudah dan belum dikerjakan. Kamu bisa mengunduh hasil di panel “Hasil file” di samping. Bila ada error, penjelasan sederhana ditampilkan lebih dulu dan detail teknisnya bisa dibuka bila diperlukan.
        </p>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          <Link href="/guide#executions" className="text-sky-300 hover:underline">Panduan Pekerjaan AI</Link>
          <Link href="/guide#alur-ai" className="text-sky-300 hover:underline">Alur AI</Link>
        </div>
      </details>

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {ex.status === 'WAITING_INPUT' && (
            <Card title="AI membutuhkan jawabanmu" className="border-amber-400/30">
              <p className="mb-2 whitespace-pre-wrap text-sm text-amber-200">{ex.waitingFor}</p>
              {mine
                ? <ActionForm action={execControlAction} className="space-y-2"><input type="hidden" name="id" value={ex.id} /><input type="hidden" name="op" value="input" /><textarea className="input" name="text" rows={3} required placeholder="Tulis jawabanmu, atau jelaskan file yang sudah kamu unggah…" /><Submit>Kirim jawaban & lanjutkan</Submit></ActionForm>
                : <p className="text-xs text-white/50">Hanya peminta pekerjaan ini atau ketua tim yang dapat mengirim jawaban.</p>}
            </Card>
          )}

          {ex.finalReport && (
            <Card title="Laporan akhir (disusun dari langkah yang tercatat)">
              <pre className="whitespace-pre-wrap text-[13px] text-white/80">{ex.finalReport}</pre>
            </Card>
          )}

          <Card title={<span>{ex.plan?.goal ?? 'Rencana kerja'} {ex.plan && <span className="ml-1 text-xs font-normal text-white/40">· {planSource}</span>}</span>}>
            {steps.length ? (
              <ol className="space-y-2">
                {steps.map((s) => (
                  <li key={s.id} className="rounded-lg bg-white/[0.03] p-3">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="text-xs font-semibold text-white/70">Langkah {s.idx + 1}</span>
                      <Badge tone={STEP_TONE[s.status]}>{STEP_LABEL[s.status] ?? s.status}</Badge>
                      <span className="font-mono text-[11px] text-white/35">{s.stepKey} · {s.tool}</span>
                      {s.childExecutionId ? <Link className="text-xs text-sky-300 hover:underline" href={`/executions/${s.childExecutionId}`}>{execCode(s.childExecutionId)}</Link> : null}
                      {s.approvalId ? <Link className="text-xs text-amber-300 hover:underline" href="/approvals">Persetujuan #{s.approvalId}</Link> : null}
                      {s.errorClass ? <Badge tone="gray">{s.errorClass}</Badge> : null}
                      {(s.attempts ?? 0) > 1 ? <span className="text-[11px] text-white/40">{s.attempts} percobaan</span> : null}
                      <span className="ml-auto text-[11px] text-white/35">{s.finishedAt ? fmtDateTime(s.finishedAt) : ''}</span>
                    </div>
                    <div className="mt-1 text-sm text-white/65">{s.summary}</div>
                    {s.error && s.status !== 'done' && (
                      <div className="mt-2 rounded-lg bg-rose-500/10 p-2 text-xs text-rose-200">
                        <div>{humanizeError(s.error)}</div>
                        <details className="mt-1 text-white/45">
                          <summary className="cursor-pointer text-sky-300">Detail teknis error</summary>
                          <pre className="mt-1 whitespace-pre-wrap break-words text-[11px]">{s.error}</pre>
                        </details>
                      </div>
                    )}
                    <Output v={s.output} />
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-white/45">{ex.status === 'QUEUED' || ex.status === 'PLANNING' ? 'AI sedang menyusun rencana…' : 'Belum ada langkah.'}</p>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Hasil file">
            {artifacts.length ? (
              <ul className="space-y-2 text-sm">
                {artifacts.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-2">
                    <a className="text-sky-300 hover:underline" href={`/api/artifacts/${a.id}`}>{artCode(a.id)} {a.fileName}</a>
                    <Badge tone={a.verified ? 'green' : 'amber'}>{a.verified ? 'terverifikasi' : 'belum terverifikasi'}</Badge>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-white/45">Belum ada file. File hanya ditampilkan bila benar-benar berhasil dibuat dan disimpan.</p>}
            <p className="mt-2 text-[11px] leading-relaxed text-white/40">“Terverifikasi” berarti file berhasil dibuka ulang dan diperiksa secara teknis — tetap periksa isinya sebelum dipakai.</p>
          </Card>

          <Card title="Rincian pekerjaan">
            <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-xs">
              <dt className="text-white/40">Diminta oleh</dt><dd>{ex.requestedBy ?? (ex.parentId ? `${execCode(ex.parentId)}` : 'sistem')}</dd>
              <dt className="text-white/40">Saluran</dt><dd>{ex.channel}</dd>
              <dt className="text-white/40">Dibuat</dt><dd>{fmtDateTime(ex.createdAt)}</dd>
              <dt className="text-white/40">Mulai</dt><dd>{fmtDateTime(ex.startedAt)}</dd>
              <dt className="text-white/40">Selesai</dt><dd>{fmtDateTime(ex.finishedAt)}</dd>
              <dt className="text-white/40">Percobaan</dt><dd>{ex.attempts} kali</dd>
              {ex.parentId ? <><dt className="text-white/40">Induk</dt><dd><Link className="text-sky-300 hover:underline" href={`/executions/${ex.parentId}`}>{execCode(ex.parentId)}</Link></dd></> : null}
              {ex.waitingFor ? <><dt className="text-white/40">Menunggu</dt><dd className="text-amber-300">{ex.waitingFor}</dd></> : null}
              {ex.error ? <><dt className="text-white/40">Kendala</dt><dd className="text-rose-200">{friendlyExError}<details className="mt-1 text-white/45"><summary className="cursor-pointer text-sky-300">Detail teknis error</summary><pre className="mt-1 whitespace-pre-wrap break-words text-[11px]">{ex.error}</pre></details></dd></> : null}
            </dl>
          </Card>

          {children.length > 0 && (
            <Card title="Didelegasikan ke">
              <ul className="space-y-1.5 text-sm">
                {children.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-1.5">
                    <Link className="text-sky-300 hover:underline" href={`/executions/${c.id}`}>{execCode(c.id)}</Link>
                    <span className="text-white/60">{AGENT_NAME[c.agentId] ?? c.agentId}</span>
                    <ExecStatusBadge status={c.status} />
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {approvals.length > 0 && (
            <Card title="Persetujuan terkait">
              <ul className="space-y-1.5 text-xs">
                {approvals.map((a) => (
                  <li key={a.id}>#{a.id} <Badge tone={APPROVAL_TONE[a.status]}>{APPROVAL_LABEL[a.status] ?? a.status}</Badge> {a.summary}{a.resultNote ? <div className="text-white/45">{a.resultNote}</div> : null}</li>
                ))}
              </ul>
            </Card>
          )}

          {mine && !terminal && (
            <ActionForm action={execControlAction} confirm="Batalkan pekerjaan AI ini? Langkah yang sudah selesai tetap tersimpan.">
              <input type="hidden" name="id" value={ex.id} /><input type="hidden" name="op" value="cancel" />
              <button className="btn-danger w-full">Batalkan pekerjaan</button>
            </ActionForm>
          )}
          {mine && ['FAILED', 'PARTIAL', 'BLOCKED'].includes(ex.status) && (
            <ActionForm action={execControlAction}>
              <input type="hidden" name="id" value={ex.id} /><input type="hidden" name="op" value="retry" />
              <button className="btn-ghost w-full">Coba lagi dari checkpoint</button>
            </ActionForm>
          )}
        </div>
      </div>
    </div>
  );
}
