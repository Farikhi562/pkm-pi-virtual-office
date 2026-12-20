import Link from 'next/link';
import { notFound } from 'next/navigation';
import { desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { canUseAgent } from '@/lib/rbac';
import { agentDetail } from '@/lib/services/office';
import { jobEvents } from '@/lib/agents/orchestrator';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { ExecStatusBadge } from '@/components/guide/StatusBadge';
import { PromptExamples } from '@/components/guide/PromptExamples';
import { AGENT_GUIDES } from '@/lib/guide/content';
import { agentStatusLabel, humanizeError } from '@/lib/guide/errors';
import { askAgentAction, retryJobAction } from '../../actions';
import { fmtDateTime, jobCode } from '@/lib/util';
import { toolsFor } from '@/lib/exec/tools';

export const dynamic = 'force-dynamic';

const KIND_LABELS: Record<string, string> = {
  DELEGATE: 'Delegasikan pekerjaan',
  ASK: 'Tanya jawab',
  RESEARCH: 'Riset dari data tim',
  REPORT: 'Minta laporan',
};

export default async function AgentPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMember();
  const id = (await params).id;
  const d = await agentDetail(id);
  if (!d) notFound();
  const actor = { id: me.id, role: me.role, division: me.division };
  const usable = canUseAgent(actor, id);
  const guide = AGENT_GUIDES[id];
  const tools = toolsFor(d.agent.id);
  const jobs = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.agentId, id)).orderBy(desc(schema.agentJobs.id)).limit(20);
  const evs = Object.fromEntries(await Promise.all(jobs.slice(0, 8).map(async (j) => [j.id, await jobEvents(j.id)] as const)));

  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <Link href="/agents" className="text-xs text-sky-300 hover:underline">← Semua AI Agents</Link>
      <div className="mt-1">
        <PageHeader
          title={`${d.agent.name} — ${d.agent.role}`}
          subtitle={d.agent.supports ? `Mendampingi ${d.agent.supports}` : undefined}
          actions={
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={d.agent.status === 'IDLE' ? 'gray' : d.agent.status === 'BLOCKED' ? 'red' : d.agent.status === 'WAITING_APPROVAL' ? 'amber' : 'blue'}>{agentStatusLabel(d.agent.status)}</Badge>
              <Badge tone={usable ? 'green' : 'gray'}>{usable ? 'Bisa kamu tugaskan' : 'Hanya divisi terkait / ketua tim'}</Badge>
            </div>
          }
        />
      </div>
      <PageIntro module="agents" />

      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          {guide && (
            <Card title={`Profil singkat ${guide.name}`}>
              <p className="text-sm leading-relaxed text-white/75">{guide.short}</p>
              <p className="mt-1 text-xs text-white/50">Mendampingi: {guide.supports}</p>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div>
                  <div className="label">Yang bisa dilakukan</div>
                  <ul className="space-y-1 text-sm text-white/70">{guide.canDo.map((c) => <li key={c}>✓ {c}</li>)}</ul>
                </div>
                <div>
                  <div className="label">Yang tidak bisa dilakukan</div>
                  <ul className="space-y-1 text-sm text-amber-200/85">{guide.cannotDo.map((c) => <li key={c}>✕ {c}</li>)}</ul>
                </div>
              </div>
              <div className="mt-3">
                <div className="label">Tanggung jawab utama</div>
                <div className="flex flex-wrap gap-1.5">{guide.responsibilities.map((r) => <span key={r} className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-white/60">{r}</span>)}</div>
              </div>
            </Card>
          )}

          <div>
            <h2 className="mb-2 text-sm font-semibold text-white/90">Riwayat tugas {d.agent.name}</h2>
            {jobs.length === 0 ? (
              <Empty
                title={`Belum ada tugas untuk ${d.agent.name}`}
                action={<a href="#beri-tugas" className="btn text-xs">Beri tugas pertama</a>}
              >
                Tulis instruksi di panel “Beri tugas” di samping. Mulai dari contoh instruksi yang tersedia, lalu sesuaikan dengan kebutuhanmu.
              </Empty>
            ) : (
              <div className="space-y-3">
                {jobs.map((j) => {
                  const friendly = j.error ? humanizeError(j.error) : null;
                  return (
                    <Card key={j.id} title={<span className="font-mono text-xs">{jobCode(j.id)} · {fmtDateTime(j.createdAt)}</span>} actions={<ExecStatusBadge status={j.status} />}>
                      <div className="mb-2 rounded-lg bg-white/5 p-2 text-sm">› {j.prompt}</div>
                      {friendly && <div className="mb-2 rounded-lg bg-amber-500/10 p-2 text-sm text-amber-200">{friendly}</div>}
                      {j.error && (
                        <details className="mb-2 text-xs text-white/45">
                          <summary className="cursor-pointer text-sky-300">Detail teknis error</summary>
                          <pre className="mt-1 whitespace-pre-wrap break-words rounded bg-black/25 p-2 text-[11px]">{j.error}</pre>
                        </details>
                      )}
                      {j.result && <div className="prose-report text-sm text-white/85">{j.result}</div>}
                      {j.provider && <div className="mt-2 text-xs text-white/40">Dijawab oleh {j.provider} · {j.model}</div>}
                      {evs[j.id] && evs[j.id].length > 0 && (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs text-sky-300">Riwayat langkah teknis</summary>
                          {evs[j.id].map((e) => <div key={e.id} className="font-mono text-[11px] text-white/55">{e.createdAt.toISOString().slice(11, 19)} {e.type} — {e.message}</div>)}
                        </details>
                      )}
                      {['WAITING_PROVIDER', 'FAILED'].includes(j.status) && (
                        <ActionForm action={retryJobAction} className="mt-2">
                          <input type="hidden" name="jobId" value={j.id} />
                          <button className="btn-ghost text-xs">Coba lagi</button>
                        </ActionForm>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <Card title={`Beri tugas ${d.agent.name}`} className="scroll-mt-20">
            <div id="beri-tugas" className="scroll-mt-24" />
            {usable ? (
              <ActionForm action={askAgentAction} className="space-y-2">
                <input type="hidden" name="agentId" value={id} />
                <textarea id="agent-prompt" className="input min-h-[130px]" name="prompt" required minLength={3} placeholder={guide?.prompts[0] ?? 'Tulis instruksi untuk agen ini…'} />
                {guide && <PromptExamples prompts={guide.prompts} />}
                <label className="block">
                  <span className="label">Jenis permintaan</span>
                  <select className="input" name="kind">
                    {Object.entries(KIND_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
                <Submit className="w-full">Kirim tugas</Submit>
                <p className="text-[11px] leading-relaxed text-white/45">
                  Tulis hasil yang diinginkan, untuk siapa, dari data mana, dan batas waktunya. Setelah dikirim, pantau prosesnya di halaman ini atau di menu Pekerjaan AI.
                </p>
              </ActionForm>
            ) : (
              <p className="text-sm leading-relaxed text-white/60">
                Peranmu belum bisa memberi tugas langsung ke {d.agent.name}. {guide ? `${guide.name} mendampingi ${guide.supports}.` : ''} Kamu tetap bisa membaca hasilnya di halaman ini atau meminta ketua tim memberi tugas.
              </p>
            )}
            <div className="mt-4 border-t border-white/10 pt-3 text-xs text-white/55">
              Butuh pekerjaan bertahap yang menghasilkan file? Gunakan <Link className="text-sky-300 hover:underline" href="/executions">Pekerjaan AI</Link> atau minta dokumen lewat menu <Link className="text-sky-300 hover:underline" href="/documents">Dokumen</Link>.
            </div>
            <details className="mt-3 text-xs text-white/45">
              <summary className="cursor-pointer text-sky-300">Detail teknis: izin & tool ({tools.length})</summary>
              <div className="mt-2 space-y-1.5">
                <div>Kapabilitas: {d.agent.capabilities.join(', ') || '—'}</div>
                <div>Tool yang diizinkan: <span className="font-mono text-white/40">{tools.map((t) => t.name).join(' · ')}</span></div>
              </div>
            </details>
            <ExecQueue agentId={d.agent.id} />
          </Card>
        </div>
      </div>
    </div>
  );
}

async function ExecQueue({ agentId }: { agentId: string }) {
  const rows = await db.select().from(schema.executions).where(eq(schema.executions.agentId, agentId)).orderBy(desc(schema.executions.id)).limit(10);
  if (!rows.length) return null;
  return (
    <div className="mt-4 border-t border-white/10 pt-3">
      <div className="mb-1.5 text-xs font-medium text-white/60">Pekerjaan AI terbaru ({rows.length})</div>
      <ul className="space-y-1.5 text-xs">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-1.5">
            <Link className="text-sky-300 hover:underline" href={`/executions/${r.id}`}>EXEC-{String(r.id).padStart(3, '0')}</Link>
            <ExecStatusBadge status={r.status} />
            <span className="min-w-0 flex-1 truncate text-white/55">{r.instruction}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
