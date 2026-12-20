import Link from 'next/link';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { canUseAgent } from '@/lib/rbac';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { WorkflowSteps } from '@/components/guide/WorkflowSteps';
import { AGENT_GUIDES } from '@/lib/guide/content';
import { agentStatusLabel } from '@/lib/guide/errors';
import { toolsFor } from '@/lib/exec/tools';

export const dynamic = 'force-dynamic';

export default async function AgentsPage() {
  const me = await requireMember();
  const actor = { id: me.id, role: me.role, division: me.division };
  const [agents, jobs] = await Promise.all([db.select().from(schema.agents), db.select().from(schema.agentJobs)]);

  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="AI Agents" subtitle="Lima asisten AI yang membantu pekerjaan tim. Pilih agen sesuai kebutuhan, beri instruksi yang jelas, lalu periksa hasilnya." />
      <PageIntro module="agents" />

      {/* Raka vs Lumi — the two agents most members use first */}
      <div className="mb-5 grid gap-3 md:grid-cols-2">
        {(['operations', 'coordinator'] as const).map((id) => {
          const g = AGENT_GUIDES[id];
          return (
            <div key={id} className="rounded-2xl border border-brand-400/25 bg-brand-500/[0.06] p-4">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-brand-300">Paling sering dipakai</div>
              <h2 className="mt-1 text-base font-semibold text-white">{g.name} <span className="font-normal text-white/50">· {g.role}</span></h2>
              <p className="mt-1.5 text-sm leading-relaxed text-white/75">{g.short}</p>
              <p className="mt-1.5 text-xs text-white/50">Mendampingi: {g.supports}</p>
              <ul className="mt-2 space-y-1 text-xs text-white/65">
                {g.canDo.slice(0, 3).map((c) => <li key={c}>• {c}</li>)}
              </ul>
              <p className="mt-2 text-[11px] leading-relaxed text-amber-200/75">Tidak bisa: {g.cannotDo.join('; ')}.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={`/agents/${id}`} className="btn text-xs">Beri tugas ke {g.name}</Link>
                <Link href="/guide#agen" className="btn-ghost text-xs">Bandingkan semua agen</Link>
              </div>
            </div>
          );
        })}
      </div>

      <h2 className="mb-2 text-sm font-semibold text-white/90">Semua asisten AI</h2>
      {agents.length === 0 ? (
        <Empty title="Belum ada agen AI" action={<Link className="btn text-xs" href="/guide#agen">Baca panduan agen</Link>}>
          Data agen belum tersedia di deployment ini. Hubungi ketua tim untuk menyelesaikan setup.
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {agents.map((a) => {
            const j = jobs.filter((x) => x.agentId === a.id);
            const c = (s: string) => j.filter((x) => x.status === s).length;
            const g = AGENT_GUIDES[a.id];
            const usable = canUseAgent(actor, a.id);
            return (
              <Link key={a.id} href={`/agents/${a.id}`} className="card block transition hover:border-brand-400/50">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 shrink-0 rounded-full" style={{ background: a.appearance.outfit }} />
                  <div className="min-w-0">
                    <div className="font-semibold">{a.name} {g && <span className="font-normal text-white/45">· {g.role}</span>}</div>
                    <div className="truncate text-xs text-white/50">{a.role}</div>
                  </div>
                  <div className="ml-auto"><Badge tone={a.status === 'IDLE' ? 'gray' : a.status === 'BLOCKED' ? 'red' : a.status === 'WAITING_APPROVAL' ? 'amber' : 'blue'}>{agentStatusLabel(a.status)}</Badge></div>
                </div>
                {g && <p className="mt-2 text-sm leading-relaxed text-white/70">{g.short}</p>}
                {a.statusDetail && <div className="mt-2 line-clamp-2 text-xs text-white/50">{a.statusDetail}</div>}
                <div className="mt-3 flex flex-wrap gap-1 text-[11px] text-white/60">
                  <span className="rounded bg-white/5 px-2">antre {c('QUEUED')}</span>
                  <span className="rounded bg-white/5 px-2">menunggu penyedia {c('WAITING_PROVIDER')}</span>
                  <span className="rounded bg-white/5 px-2">selesai {c('COMPLETED')}</span>
                  <span className="rounded bg-white/5 px-2">gagal {c('FAILED')}</span>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className={usable ? 'text-emerald-300/80' : 'text-white/40'}>{usable ? 'Kamu bisa memberi tugas' : 'Hanya divisi terkait / ketua tim'}</span>
                  <span className="text-sky-300">{toolsFor(a.id).length} tool · buka profil →</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <Card title="Bagaimana agen bekerja" className="mt-5">
        <WorkflowSteps title="Alur singkat" />
        <ul className="mt-4 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-white/65">
          <li>Permintaanmu disimpan sebagai pekerjaan lalu diantrekan. Agen mulai bekerja saat penyedia AI gratis tersedia — kamu bisa memantau statusnya di halaman ini dan di <Link className="text-sky-300 hover:underline" href="/executions">Pekerjaan AI</Link>.</li>
          <li>Agen hanya membaca data proyek yang diizinkan dan hanya memakai tool yang terdaftar untuknya. Angka keuangan dihitung oleh aplikasi, bukan oleh AI.</li>
          <li>Tindakan berisiko — mengubah keuangan, mengirim pesan ke luar, memublikasikan konten — selalu menunggu <Link className="text-sky-300 hover:underline" href="/approvals">persetujuan manusia</Link>.</li>
          <li>Bila semua penyedia AI gratis sedang tidak tersedia, pekerjaan menunggu (“Menunggu penyedia AI”). Sistem tidak pernah mengarang jawaban palsu.</li>
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href="/guide#alur-ai" className="btn-ghost text-xs">Pelajari alur AI</Link>
          <Link href="/guide#agen" className="btn-ghost text-xs">Arti setiap status</Link>
        </div>
      </Card>
    </div>
  );
}
