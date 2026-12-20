import Link from 'next/link';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { db, schema } from '@/db';
import { dashboardData } from '@/lib/services/dashboard';
import { pendingApprovals } from '@/lib/services/core';
import { canDecide } from '@/lib/rbac';
import { Badge, Card, Empty, PageHeader, Progress, Stat } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { fmtDate, fmtDateTime, rupiah, taskCode } from '@/lib/util';
import { ActionForm, Submit } from '@/components/ActionForm';
import { captureAction, undoCaptureAction } from '../actions3';
import { recentCaptures } from '@/lib/capture/service';
import { requireMember } from '@/lib/auth';
import { QUICK_START, EXECUTION_STATUSES } from '@/lib/guide/content';
import { SocialStatusBadge } from '@/components/guide/StatusBadge';
import { agentStatusLabel } from '@/lib/guide/errors';
import { Bot, FileText, FolderOpen, Image, ListChecks, Megaphone, Sheet, ShieldCheck, Sparkles, ArrowRight, Clock, CheckCircle2 } from 'lucide-react';

export const dynamic = 'force-dynamic';

const ICONS: Record<string, any> = { bot: Bot, file: FileText, image: Image, sheet: Sheet, megaphone: Megaphone, check: ListChecks, folder: FolderOpen };
const statusLabel = (key: string) => EXECUTION_STATUSES.find((s) => s.key === key)?.label ?? key.replace(/_/g, ' ').toLowerCase();
const statusTone = (key: string) => EXECUTION_STATUSES.find((s) => s.key === key)?.tone;
const TASK_STATUS_LABEL: Record<string, string> = { pending: 'Menunggu', in_progress: 'Sedang dikerjakan', blocked: 'Terhambat', review: 'Perlu ditinjau', done: 'Selesai' };
const TASK_STATUS_TONE: Record<string, string> = { pending: 'amber', in_progress: 'blue', blocked: 'red', review: 'violet', done: 'green' };
const CAPTURE_LABEL: Record<string, string> = { pending: 'Sedang diproses', chat: 'Obrolan', request: 'Permintaan', applied: 'Sudah dicatat', needs_approval: 'Menunggu persetujuan', ignored: 'Tidak diubah', undone: 'Dibatalkan' };
const CAPTURE_TONE: Record<string, string> = { pending: 'blue', chat: 'gray', request: 'gray', applied: 'green', needs_approval: 'amber', ignored: 'gray', undone: 'gray' };

export default async function Dashboard() {
  const [d, me] = await Promise.all([dashboardData(), requireMember()]);
  const [caps, myTasks, running, latest, pending] = await Promise.all([
    recentCaptures(me.role === 'ADMIN' ? undefined : me.id, 5),
    db.select().from(schema.tasks).where(and(eq(schema.tasks.ownerMemberId, me.id), ne(schema.tasks.status, 'done'))).orderBy(asc(schema.tasks.dueDate), desc(schema.tasks.id)).limit(6),
    db.select().from(schema.executions).where(inArray(schema.executions.status, ['QUEUED', 'PLANNING', 'EXECUTING', 'VERIFYING', 'WAITING_APPROVAL', 'WAITING_INPUT', 'BLOCKED'])).orderBy(desc(schema.executions.id)).limit(5),
    db.select().from(schema.artifacts).orderBy(desc(schema.artifacts.id)).limit(6),
    pendingApprovals(),
  ]);
  const mineApprovals = pending.filter((a) => canDecide(me, a.domain));
  const name = (id: string | null) => d.members.find((m) => m.id === id)?.fullName.split(' ')[0] ?? '—';
  const agentName = (id: string) => d.agents.find((a) => a.id === id)?.name ?? id;
  const firstName = me.fullName.split(' ')[0];

  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Dashboard" subtitle="Pusat aktivitas tim — mulai dari sini setiap hari." />

      {/* A. What is this place */}
      <section className="mb-5 overflow-hidden rounded-2xl border border-brand-400/25 bg-gradient-to-br from-brand-500/15 via-ink-800 to-ink-800 p-5 md:p-6">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] uppercase tracking-widest text-brand-300">Selamat datang, {firstName}</div>
            <h2 className="mt-1 text-lg font-semibold text-white md:text-xl">PKM-PI Virtual Office</h2>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-white/75">
              Ruang kerja digital tim untuk mengelola kegiatan PKM-PI: berkolaborasi, menggunakan AI, membuat dokumen,
              memantau pekerjaan, dan mengelola publikasi.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href="/guide" className="btn text-xs"><Sparkles size={14} /> Mulai dari Panduan</Link>
              <Link href="/agents" className="btn-ghost text-xs"><Bot size={14} /> Tanya AI</Link>
              <Link href="/office" className="btn-ghost text-xs">Lihat Ruang Kantor</Link>
            </div>
          </div>
          <div className="grid w-full gap-2 sm:w-auto sm:grid-cols-3">
            {[['1', 'Lihat', 'pekerjaan & persetujuan'], ['2', 'Pilih', 'pekerjaan di bawah'], ['3', 'Minta AI', 'atau kerjakan sendiri']].map(([n, a, b]) => (
              <div key={n} className="rounded-xl border border-white/10 bg-black/15 p-2.5 text-center">
                <div className="mx-auto flex h-6 w-6 items-center justify-center rounded-full bg-brand-500/25 text-xs font-bold text-brand-300">{n}</div>
                <div className="mt-1 text-xs font-medium text-white/85">{a}</div>
                <div className="text-[11px] leading-tight text-white/45">{b}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* C. Start work */}
      <section className="mb-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white/90">Mulai pekerjaan</h2>
          <span className="text-[11px] text-white/40">Semua tombol membuka fitur yang benar-benar berfungsi.</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-7">
          {QUICK_START.map((q) => {
            const Icon = ICONS[q.icon] ?? Sparkles;
            return (
              <Link key={q.href} href={q.href} className="group rounded-xl border border-white/10 bg-white/[0.03] p-3 transition hover:border-brand-400/40 hover:bg-white/[0.06]">
                <Icon size={18} className="text-brand-300" />
                <div className="mt-2 text-sm font-medium text-white/90">{q.label}</div>
                <div className="mt-0.5 text-[11px] leading-snug text-white/45">{q.hint}</div>
                <ArrowRight size={12} className="mt-2 text-white/25 transition group-hover:text-brand-300" />
              </Link>
            );
          })}
        </div>
      </section>

      {/* B. What should I do */}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><ListChecks size={15} /> Pekerjaan saya</span>} actions={<Link href="/tasks?owner=me" className="text-xs text-sky-300">semua tugas</Link>}>
          {myTasks.length ? (
            <ul className="space-y-2">
              {myTasks.map((t) => {
                const late = t.dueDate && t.dueDate < new Date().toISOString().slice(0, 10);
                return (
                  <li key={t.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-white/[0.03] p-2 text-sm">
                    <span className="font-mono text-[11px] text-white/40">{taskCode(t.id)}</span>
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                    <Badge tone={TASK_STATUS_TONE[t.status]} title={t.status}>{TASK_STATUS_LABEL[t.status] ?? t.status}</Badge>
                    <span className={`text-xs ${late ? 'text-rose-300' : 'text-white/45'}`}><Clock size={11} className="mr-0.5 inline" />{fmtDate(t.dueDate)}</span>
                  </li>
                );
              })}
            </ul>
          ) : <Empty title="Belum ada tugas untukmu" action={<Link href="/tasks" className="btn text-xs">Buat tugas</Link>}>Tugas yang ditugaskan kepadamu akan muncul di sini. Kamu juga bisa membuat tugas sendiri.</Empty>}
        </Card>

        <Card title={<span className="flex items-center gap-2"><ShieldCheck size={15} /> Menunggu persetujuan</span>} actions={<Link href="/approvals" className="text-xs text-sky-300">buka</Link>}>
          {mineApprovals.length ? (
            <ul className="space-y-2">
              {mineApprovals.slice(0, 4).map((a) => (
                <li key={a.id} className="rounded-lg border border-amber-400/20 bg-amber-500/5 p-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><Badge tone="amber">{a.domain}</Badge><span className="min-w-0 flex-1">{a.summary}</span></div>
                  <div className="mt-1 text-[11px] text-white/40">{a.requestedBy} · {fmtDateTime(a.createdAt)}</div>
                </li>
              ))}
            </ul>
          ) : pending.length ? <p className="text-sm text-white/55">{pending.length} persetujuan menunggu, tetapi bukan untuk peranmu. Buka halaman Persetujuan untuk melihat siapa yang berwenang.</p>
            : <Empty title="Tidak ada yang menunggu" action={<Link href="/guide#approvals" className="btn-ghost text-xs">Apa itu approval?</Link>}>Semua permintaan sudah diputuskan. Persetujuan baru akan muncul di sini.</Empty>}
        </Card>

        <Card title={<span className="flex items-center gap-2"><Bot size={15} /> Pekerjaan AI yang berjalan</span>} actions={<Link href="/executions" className="text-xs text-sky-300">semua</Link>}>
          {running.length ? (
            <ul className="space-y-2">
              {running.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-white/[0.03] p-2 text-sm">
                  <span className="text-xs text-white/50">{agentName(r.agentId)}</span>
                  <Link href={`/executions/${r.id}`} className="min-w-0 flex-1 truncate hover:underline">{r.instruction}</Link>
                  <Badge tone={statusTone(r.status)}>{statusLabel(r.status)}</Badge>
                </li>
              ))}
            </ul>
          ) : <Empty title="Tidak ada pekerjaan AI yang berjalan" action={<Link href="/agents" className="btn text-xs">Minta AI mengerjakan sesuatu</Link>}>Saat AI bekerja, statusnya muncul di sini. Kamu bisa memantau atau membuka detailnya.</Empty>}
        </Card>

        <Card title={<span className="flex items-center gap-2"><CheckCircle2 size={15} /> Hasil terbaru</span>} actions={<Link href="/files" className="text-xs text-sky-300">semua file</Link>}>
          {latest.length ? (
            <ul className="space-y-2">
              {latest.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-white/[0.03] p-2 text-sm">
                  <Badge tone="gray">{a.kind}</Badge>
                  <a className="min-w-0 flex-1 truncate text-sky-300 hover:underline" href={`/api/artifacts/${a.id}`}>{a.fileName}</a>
                  <Badge tone={a.verified ? 'green' : 'amber'}>{a.verified ? 'terverifikasi' : 'belum diverifikasi'}</Badge>
                </li>
              ))}
            </ul>
          ) : <Empty title="Belum ada hasil" action={<Link href="/documents" className="btn text-xs">Buat dokumen pertama</Link>}>Dokumen, Excel, gambar, dan video yang dibuat AI akan muncul di sini.</Empty>}
        </Card>
      </div>

      {/* Progress */}
      <Card title="Progres program PKM-PI" className="mt-4" actions={<Link href="/intelligence" className="text-xs text-sky-300">analisis proyek</Link>}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Progres keseluruhan" value={`${d.overall}%`} hint={<Progress value={d.overall} />} />
          <Stat label="Proposal" value={`${d.prog.percent}%`} hint={<Progress value={d.prog.percent} />} />
          <Stat label="Tugas selesai" value={`${d.counts.done}/${d.counts.total}`} hint={`${d.taskPct}% selesai`} />
          <Stat label="Perlu perhatian" value={d.counts.overdue + d.counts.blocked} hint={`${d.counts.overdue} terlambat · ${d.counts.blocked} terhambat`} />
        </div>
      </Card>

      <Card title="Aktivitas tim terbaru" className="mt-4" actions={<Link href="/activity" className="text-xs text-sky-300">riwayat lengkap</Link>}>
        {d.activity.length ? d.activity.slice(0, 8).map((x) => (
          <div key={x.id} className="flex flex-wrap gap-2 border-b border-white/5 py-1.5 text-sm last:border-0">
            <span className="w-32 shrink-0 text-xs text-white/40">{fmtDateTime(x.createdAt)}</span>
            <span className="w-24 shrink-0 text-xs text-white/55">{x.actorType}:{x.actorId}</span>
            <span className="min-w-0 flex-1 text-white/80">{x.action}</span>
            <span className="w-full truncate text-white/45 sm:w-auto sm:max-w-[45%]">{x.detail}</span>
          </div>
        )) : <Empty title="Belum ada aktivitas">Aktivitas anggota dan AI akan tercatat di sini.</Empty>}
      </Card>

      {/* Secondary details, collapsed to keep the dashboard calm */}
      <details className="mt-4 rounded-2xl border border-white/10 bg-ink-800/60">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-white/70">Ringkasan lain: tenggat, keuangan, konten, teknis, dan status AI</summary>
        <div className="grid gap-4 p-4 pt-0 lg:grid-cols-3">
          <Card title="Catat cepat">
            <ActionForm action={captureAction} className="flex flex-col gap-2 sm:flex-row">
              <textarea name="text" rows={2} className="input min-w-0 flex-1" placeholder='Tulis kabar apa saja, mis. "mitraku udah ketemu Warung Cirebonan, lanjut Minggu depan"' />
              <Submit>Catat</Submit>
            </ActionForm>
            <p className="mt-1 text-[11px] text-white/40">AI membaca kabarnya lalu mencatat ke data mitra, kegiatan, tugas, teknis, atau catatan. Pengeluaran menunggu persetujuan keuangan.</p>
            {caps.length > 0 && <ul className="mt-3 space-y-1.5 text-xs">{caps.map((c) => <li key={c.id} className="flex items-start gap-2 rounded-lg bg-white/[0.03] p-2">
              <Badge tone={CAPTURE_TONE[c.status]} title={c.status}>{CAPTURE_LABEL[c.status] ?? c.status}</Badge>
              <div className="min-w-0 flex-1"><div className="text-white/80">CAP-{c.id} · {name(c.memberId)} · {c.text.slice(0, 100)}</div>{c.applied.length > 0 && <div className="text-white/45">{c.applied.map((a) => a.label).join(' · ')}</div>}</div>
              {['applied', 'needs_approval'].includes(c.status) && (c.memberId === me.id || me.role === 'ADMIN') && <ActionForm action={undoCaptureAction}><input type="hidden" name="id" value={c.id} /><button className="text-rose-300">batal</button></ActionForm>}
            </li>)}</ul>}
          </Card>
          <Card title="Tenggat 7 hari">
            {d.upcoming.length || d.overdue.length ? <ul className="space-y-1.5 text-sm">
              {d.overdue.map((t) => <li key={t.id} className="flex gap-2"><Badge tone="red">terlambat</Badge><span className="min-w-0 flex-1 truncate">{taskCode(t.id)} {t.title}</span><span className="text-white/50">{name(t.ownerMemberId)}</span></li>)}
              {d.upcoming.map((t) => <li key={t.id} className="flex gap-2"><span className="w-20 shrink-0 text-white/50">{fmtDate(t.dueDate)}</span><span className="min-w-0 flex-1 truncate">{taskCode(t.id)} {t.title}</span><span className="text-white/50">{name(t.ownerMemberId)}</span></li>)}
            </ul> : <Empty title="Tidak ada tenggat dekat">Tenggat 7 hari ke depan akan muncul di sini.</Empty>}
          </Card>
          <Card title="Keuangan" actions={<Link href="/finance" className="text-xs text-sky-300">buka</Link>}>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div><div className="label">Total RAB</div>{rupiah(d.fin.budget.total)}</div><div><div className="label">Terpakai</div>{rupiah(d.fin.ledger.expense)} ({d.fin.ledger.spentPct}%)</div>
              <div><div className="label">Sisa</div>{rupiah(d.fin.ledger.remainingBudget)}</div><div><div className="label">Cek aturan</div>{d.fin.checks.filter((c) => c.ok).length}/{d.fin.checks.length} lolos</div>
            </div>
          </Card>
          <Card title="Konten media sosial" actions={<Link href="/social" className="text-xs text-sky-300">buka</Link>}>
            <div className="mb-2 flex flex-wrap items-center gap-1 text-xs">{Object.entries(d.socialCounts).map(([k, v]) => <span key={k} className="inline-flex items-center gap-1 rounded bg-white/5 px-2 py-0.5"><SocialStatusBadge status={k} /> {v}</span>)}</div>
            {d.social.length ? d.social.map((c) => <div key={c.id} className="mb-1 flex gap-2 text-sm"><span className="w-20 text-white/50">{fmtDate(c.scheduledAt)}</span><span className="min-w-0 flex-1 truncate">{c.title}</span><SocialStatusBadge status={c.status} /></div>) : <p className="text-xs text-white/45">Belum ada konten terjadwal.</p>}
          </Card>
          <Card title="Status agen AI" actions={<Link href="/agents" className="text-xs text-sky-300">profil</Link>}>
            {d.agents.map((a) => <div key={a.id} className="mb-1.5 flex items-center gap-2 text-sm"><span className="w-14 shrink-0">{a.name}</span><Badge title={a.status}>{agentStatusLabel(a.status)}</Badge><span className="min-w-0 truncate text-xs text-white/45">{a.statusDetail}</span></div>)}
          </Card>
          <Card title="Penyedia AI" actions={<Link href="/settings/providers" className="text-xs text-sky-300">pengaturan</Link>}>
            {d.providers.map((p) => <div key={p.id} className="mb-1.5 flex items-center gap-2 text-sm"><span className="w-20 shrink-0">{p.id}</span>
              {!p.enabled ? <Badge tone="gray">nonaktif</Badge> : p.rateLimitedUntil && new Date(p.rateLimitedUntil) > new Date() ? <Badge tone="amber">dibatasi</Badge> : p.row.lastHealthOk === false ? <Badge tone="red">bermasalah</Badge> : p.row.lastHealthOk ? <Badge tone="green">sehat</Badge> : <Badge tone="gray">belum dicek</Badge>}
              <span className="truncate text-xs text-white/45">{p.model ?? ''}</span></div>)}
          </Card>
        </div>
      </details>
    </div>
  );
}
