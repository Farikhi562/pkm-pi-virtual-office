import Link from 'next/link';
import { requireMember } from '@/lib/auth';
import { listMembers, listTasks, TASK_STATUSES, PRIORITIES } from '@/lib/services/core';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { createTaskAction, updateTaskAction } from '../actions';
import { fmtDate, taskCode } from '@/lib/util';

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<string, string> = {
  pending: 'Menunggu', in_progress: 'Sedang dikerjakan', blocked: 'Terhambat', review: 'Perlu ditinjau', done: 'Selesai',
};
const PRIORITY_LABEL: Record<string, string> = {
  low: 'Rendah', medium: 'Sedang', high: 'Tinggi', critical: 'Mendesak',
};
const STATUS_TONE: Record<string, string> = { pending: 'amber', in_progress: 'blue', blocked: 'red', review: 'violet', done: 'green' };
const PRIORITY_TONE: Record<string, string> = { low: 'gray', medium: 'blue', high: 'amber', critical: 'red' };

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ status?: string; owner?: string; q?: string }> }) {
  const sp = await searchParams;
  const me = await requireMember();
  const [tasks, members] = await Promise.all([listTasks({ status: sp.status || undefined, ownerMemberId: sp.owner === 'me' ? me.id : sp.owner || undefined, q: sp.q || undefined }), listMembers()]);
  const name = (id: string | null) => members.find((m) => m.id === id)?.fullName ?? '—';
  const today = new Date().toISOString().slice(0, 10);
  const filtered = !!(sp.q || sp.status || sp.owner);
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Tugas" subtitle="Daftar pekerjaan bersama tim dan AI: penanggung jawab, tenggat, prioritas, dan hambatan." />
      <PageIntro module="tasks" />
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Card>
          <form className="mb-3 flex flex-wrap gap-2">
            <input className="input w-48" name="q" placeholder="Cari tugas" defaultValue={sp.q} />
            <select className="input w-44" name="status" defaultValue={sp.status ?? ''}><option value="">Semua status</option>{TASK_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s] ?? s}</option>)}</select>
            <select className="input w-48" name="owner" defaultValue={sp.owner ?? ''}><option value="">Semua anggota</option><option value="me">Tugas saya</option>{members.map((m) => <option key={m.id} value={m.id}>{m.fullName}</option>)}</select>
            <button className="btn-ghost">Filter</button>
          </form>
          {tasks.length === 0 ? (
            filtered ? (
              <Empty title="Tidak ada tugas yang cocok" action={<Link href="/tasks" className="btn text-xs">Reset filter</Link>}>
                Coba hapus filter atau gunakan kata kunci lain.
              </Empty>
            ) : (
              <Empty title="Belum ada tugas" action={<a href="#tugas-baru" className="btn text-xs">Buat tugas pertama</a>}>
                Buat tugas di panel “Tugas baru” di samping, atau minta AI membuatkannya dari menu <Link href="/agents" className="text-sky-300 hover:underline">AI Agents</Link>.
              </Empty>
            )
          ) : (
            <div className="space-y-2">
              {tasks.map((t) => (
                <details key={t.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono text-xs text-white/45">{taskCode(t.id)}</span>
                    <span className="flex-1 font-medium">{t.title}</span>
                    <Badge tone={PRIORITY_TONE[t.priority]} title={t.priority}>{PRIORITY_LABEL[t.priority] ?? t.priority}</Badge><Badge tone={STATUS_TONE[t.status]} title={t.status}>{STATUS_LABEL[t.status] ?? t.status}</Badge>
                    <span className={`text-xs ${t.dueDate && t.dueDate < today && t.status !== 'done' ? 'text-rose-300' : 'text-white/50'}`}>{fmtDate(t.dueDate)}</span>
                    <span className="text-xs text-white/50">{name(t.ownerMemberId)}</span>
                  </summary>
                  <div className="mt-3 text-sm text-white/70">{t.description || <span className="text-white/35">Belum ada deskripsi.</span>}</div>
                  {t.blocker && <div className="mt-2 text-sm text-rose-300">Hambatan: {t.blocker}</div>}
                  <div className="mt-1 text-xs text-white/40">Dibuat oleh {t.createdBy}{t.assigneeAgentId ? ` · AI: ${t.assigneeAgentId}` : ''}</div>
                  <ActionForm action={updateTaskAction} className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-5" resetOnSuccess={false}>
                    <input type="hidden" name="id" value={t.id} />
                    <select className="input" name="status" defaultValue={t.status} aria-label="Status">{TASK_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s] ?? s}</option>)}</select>
                    <select className="input" name="priority" defaultValue={t.priority} aria-label="Prioritas">{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p] ?? p}</option>)}</select>
                    <input className="input" type="date" name="due" defaultValue={t.dueDate ?? ''} aria-label="Tenggat" />
                    <input className="input" name="blocker" placeholder="Hambatan (bila terhambat)" defaultValue={t.blocker ?? ''} />
                    <Submit>Simpan</Submit>
                  </ActionForm>
                </details>
              ))}
            </div>
          )}
        </Card>
        <Card title="Tugas baru" className="scroll-mt-24">
          <div id="tugas-baru" className="scroll-mt-24" />
          <ActionForm action={createTaskAction} className="space-y-3">
            <Field label="Judul"><input className="input" name="title" required minLength={3} /></Field>
            <Field label="Deskripsi"><textarea className="input" name="description" rows={3} /></Field>
            <Field label="Penanggung jawab"><select className="input" name="owner" defaultValue={me.id}><option value="">Belum ditentukan</option>{members.map((m) => <option key={m.id} value={m.id}>{m.fullName}</option>)}</select></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Prioritas"><select className="input" name="priority" defaultValue="medium">{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p] ?? p}</option>)}</select></Field>
              <Field label="Tenggat"><input className="input" type="date" name="due" /></Field>
            </div>
            <Submit className="w-full">Buat tugas</Submit>
          </ActionForm>
        </Card>
      </div>
    </div>
  );
}
