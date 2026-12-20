import Link from 'next/link';
import { desc } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { canDecide } from '@/lib/rbac';
import { ActionForm } from '@/components/ActionForm';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { decideApprovalAction } from '../actions';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function ApprovalsPage() {
  const me = await requireMember();
  const rows = await db.select().from(schema.approvals).orderBy(desc(schema.approvals.id)).limit(100);
  const pending = rows.filter((r) => r.status === 'pending');
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Persetujuan" subtitle="AI tidak dapat mengubah catatan keuangan, mengirim pesan ke luar, atau memublikasikan konten tanpa keputusan manusia." />
      <PageIntro module="approvals" />
      <Card title={`Menunggu keputusan (${pending.length})`}>
        {pending.length ? pending.map((a) => (
          <div key={a.id} className="mb-3 rounded-xl border border-amber-400/20 bg-amber-500/5 p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-mono text-xs text-white/45">#{a.id}</span><Badge tone="amber">{a.domain}</Badge><span className="flex-1">{a.summary}</span><span className="text-xs text-white/45">{a.requestedBy} · {fmtDateTime(a.createdAt)}</span></div>
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-sky-300">Lihat rincian teknis permintaan</summary>
              <pre className="mt-1 overflow-x-auto rounded bg-black/30 p-2 text-[11px] text-white/60">{JSON.stringify(a.payload, null, 2)}</pre>
            </details>
            {canDecide(me, a.domain) ? <div className="mt-2 flex flex-wrap items-center gap-2">
              <ActionForm action={decideApprovalAction} confirm={`Setujui permintaan #${a.id}? Tindakan akan langsung dijalankan.`}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="decision" value="approve" /><button className="btn">Setujui</button></ActionForm>
              <ActionForm action={decideApprovalAction} confirm={`Tolak permintaan #${a.id}? Tindakan tidak akan dijalankan.`}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="decision" value="reject" /><button className="btn-ghost">Tolak</button></ActionForm>
              <span className="text-[11px] text-white/45">Periksa ringkasan dan rincian sebelum memutuskan.</span>
            </div> : <p className="mt-2 text-xs text-white/50">Menunggu keputusan anggota dengan hak persetujuan bidang <b className="text-white/70">{a.domain}</b>. Kamu tetap bisa membaca ringkasannya di sini.</p>}
          </div>
        )) : <Empty title="Tidak ada yang menunggu persetujuan" action={<Link href="/guide#approvals" className="btn-ghost text-xs">Pelajari cara menyetujui</Link>}>Semua permintaan sudah diputuskan. Kamu akan mendapat notifikasi bila ada permintaan baru.</Empty>}
      </Card>
      <Card title="Riwayat keputusan" className="mt-4">
        {rows.filter((r) => r.status !== 'pending').length === 0 && <p className="text-sm text-white/45">Belum ada keputusan tercatat.</p>}
        {rows.filter((r) => r.status !== 'pending').map((a) => <div key={a.id} className="flex flex-wrap gap-2 border-b border-white/5 py-1.5 text-sm"><span className="font-mono text-xs text-white/45">#{a.id}</span><Badge>{a.status}</Badge><span className="flex-1">{a.summary}</span><span className="text-xs text-white/45">{a.decidedBy} · {fmtDateTime(a.decidedAt)}</span>{a.resultNote && <div className="w-full text-xs text-white/55">{a.resultNote}</div>}</div>)}
      </Card>
    </div>
  );
}
