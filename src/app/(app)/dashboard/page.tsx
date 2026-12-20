import Link from 'next/link';
import { dashboardData } from '@/lib/services/dashboard';
import { Badge, Card, Empty, PageHeader, Progress, Stat } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { fmtDate, fmtDateTime, rupiah, taskCode } from '@/lib/util';
import { ActionForm, Submit } from '@/components/ActionForm';
import { captureAction, undoCaptureAction } from '../actions3';
import { recentCaptures } from '@/lib/capture/service';
import { requireMember } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export default async function Dashboard() {
  const [d, me] = await Promise.all([dashboardData(), requireMember()]);
  const caps = await recentCaptures(me.role === 'ADMIN' ? undefined : me.id, 6);
  const fails = d.fin.checks.filter((c) => !c.ok);
  const name = (id: string | null) => d.members.find((m) => m.id === id)?.fullName.split(' ')[0] ?? '—';
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Project dashboard" subtitle="Every figure on this page comes from the application database." />
      <Card title="Catat cepat" className="mb-4">
        <ActionForm action={captureAction} className="flex flex-col gap-2 sm:flex-row">
          <textarea name="text" rows={2} className="input min-w-0 flex-1" placeholder='Tulis kabar apa saja, mis. "mitraku udah ketemu Warung Cirebonan, pemiliknya Bu Sari, lanjut Minggu depan" atau "tadi beli kardus 150rb"' />
          <Submit>Catat</Submit>
        </ActionForm>
        <p className="mt-1 text-[11px] text-white/40">AI membaca kabarnya lalu mencatat ke data mitra, kegiatan, tugas, teknis, atau catatan. Pengeluaran menunggu persetujuan keuangan. Bisa juga lewat Telegram (kirim pesan biasa) atau /catat.</p>
        {caps.length > 0 && <ul className="mt-3 space-y-1.5 text-xs">{caps.map((c) => <li key={c.id} className="flex items-start gap-2 rounded-lg bg-white/[0.03] p-2">
          <Badge tone={c.status === 'applied' ? 'green' : c.status === 'needs_approval' ? 'amber' : c.status === 'pending' ? 'blue' : 'gray'}>{c.status}</Badge>
          <div className="min-w-0 flex-1"><div className="text-white/80">CAP-{c.id} · {name(c.memberId)} · {c.text.slice(0, 120)}</div>{c.applied.length > 0 && <div className="text-white/45">{c.applied.map((a) => a.label).join(' · ')}</div>}</div>
          {['applied', 'needs_approval'].includes(c.status) && (c.memberId === me.id || me.role === 'ADMIN') && <ActionForm action={undoCaptureAction}><input type="hidden" name="id" value={c.id} /><button className="text-rose-300">batal</button></ActionForm>}
        </li>)}</ul>}
      </Card>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Overall progress" value={`${d.overall}%`} hint={<Progress value={d.overall} />} />
        <Stat label="Active tasks" value={d.counts.active} hint={`${d.counts.total} total`} />
        <Stat label="Completed" value={d.counts.done} hint={`${d.taskPct}% of tasks`} />
        <Stat label="Overdue" value={<span className={d.counts.overdue ? 'text-rose-300' : ''}>{d.counts.overdue}</span>} hint={`${d.counts.blocked} blocked`} />
        <Stat label="Approvals" value={d.approvals} hint={<Link className="text-sky-300" href="/approvals">review</Link>} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Upcoming deadlines (7 days)">
          {d.upcoming.length || d.overdue.length ? <ul className="space-y-2 text-sm">
            {d.overdue.map((t) => <li key={t.id} className="flex gap-2"><Badge tone="red">overdue</Badge><span className="flex-1">{taskCode(t.id)} {t.title}</span><span className="text-white/50">{name(t.ownerMemberId)}</span></li>)}
            {d.upcoming.map((t) => <li key={t.id} className="flex gap-2"><span className="w-20 text-white/50">{fmtDate(t.dueDate)}</span><span className="flex-1">{taskCode(t.id)} {t.title}</span><span className="text-white/50">{name(t.ownerMemberId)}</span></li>)}
          </ul> : <Empty>No deadlines in the next 7 days.</Empty>}
          {d.conflicts.length > 0 && <div className="mt-3 text-xs text-amber-300">{d.conflicts.map((c) => <div key={c}>⚠ {c}</div>)}</div>}
        </Card>
        <Card title={`Proposal — ${d.prog.percent}%`} actions={<Link href="/proposal" className="text-xs text-sky-300">open</Link>}>
          <Progress value={d.prog.percent} />
          <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">{Object.entries(d.prog.counts).map(([k, v]) => <div key={k} className="rounded-lg bg-white/5 p-2"><div className="text-lg font-semibold">{v}</div><div className="text-white/50">{k.replace('_', ' ')}</div></div>)}</div>
          <div className="mt-3 flex flex-wrap gap-1">{d.sections.map((s) => <span key={s.id} title={`${s.code} ${s.title} — ${s.status}`} className={`rounded px-1.5 py-0.5 text-[10px] ${s.status === 'final' ? 'bg-emerald-500/30' : s.status === 'review' ? 'bg-violet-500/30' : s.status === 'drafting' ? 'bg-sky-500/30' : 'bg-white/5 text-white/40'}`}>{s.code}</span>)}</div>
        </Card>
        <Card title="Division status">
          <table className="tbl"><thead><tr><th>Division</th><th>Open</th><th>Done</th><th>Blocked</th><th>Overdue</th></tr></thead>
            <tbody>{d.divisions.map((x) => <tr key={x.division}><td>{x.division}</td><td>{x.open}</td><td>{x.done}</td><td className={x.blocked ? 'text-rose-300' : ''}>{x.blocked}</td><td className={x.overdue ? 'text-rose-300' : ''}>{x.overdue}</td></tr>)}</tbody></table>
        </Card>
        <Card title="Finance" actions={<Link href="/finance" className="text-xs text-sky-300">open</Link>}>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div><div className="label">RAB total</div>{rupiah(d.fin.budget.total)}</div><div><div className="label">Spent</div>{rupiah(d.fin.ledger.expense)} ({d.fin.ledger.spentPct}%)</div>
            <div><div className="label">Remaining</div>{rupiah(d.fin.ledger.remainingBudget)}</div><div><div className="label">Rule checks</div>{d.fin.checks.length - fails.length}/{d.fin.checks.length} pass</div>
          </div>
          {d.fin.items.length === 0 ? <p className="mt-3 text-xs text-white/40">No RAB items yet.</p> : fails.slice(0, 4).map((c) => <div key={c.key} className="mt-2 text-xs text-amber-300">⚠ {c.label}: {c.message}</div>)}
        </Card>
        <Card title="Partner follow-ups (14 days)" actions={<Link href="/partners" className="text-xs text-sky-300">open</Link>}>
          {d.follow.length ? d.follow.map((p) => <div key={p.id} className="mb-1 flex gap-2 text-sm"><span className="w-20 text-white/50">{fmtDate(p.nextFollowUp)}</span><span className="flex-1">{p.name}</span><Badge>{p.status}</Badge></div>) : <Empty>No follow-ups scheduled.</Empty>}
        </Card>
        <Card title="Social media calendar" actions={<Link href="/social" className="text-xs text-sky-300">open</Link>}>
          <div className="mb-2 flex flex-wrap gap-1 text-xs">{Object.entries(d.socialCounts).map(([k, v]) => <span key={k} className="rounded bg-white/5 px-2 py-0.5">{k} {v}</span>)}</div>
          {d.social.length ? d.social.map((c) => <div key={c.id} className="mb-1 flex gap-2 text-sm"><span className="w-20 text-white/50">{fmtDate(c.scheduledAt)}</span><span className="flex-1">{c.title}</span><Badge>{c.status}</Badge></div>) : <Empty>Nothing scheduled.</Empty>}
        </Card>
        <Card title="Technical backlog" actions={<Link href="/tech" className="text-xs text-sky-300">open</Link>}>
          <div className="grid grid-cols-4 gap-2 text-center text-xs">{[['open', d.issues.open], ['bugs', d.issues.bugs], ['testing', d.issues.testing], ['done', d.issues.done]].map(([k, v]) => <div key={k as string} className="rounded-lg bg-white/5 p-2"><div className="text-lg font-semibold">{v}</div><div className="text-white/50">{k}</div></div>)}</div>
        </Card>
        <Card title="AI employees" actions={<Link href="/office" className="text-xs text-sky-300">office</Link>}>
          {d.agents.map((a) => <div key={a.id} className="mb-1.5 flex items-center gap-2 text-sm"><span className="w-20">{a.name}</span><Badge>{a.status}</Badge><span className="truncate text-xs text-white/50">{a.statusDetail}</span></div>)}
        </Card>
        <Card title="LLM provider health" actions={<Link href="/settings/providers" className="text-xs text-sky-300">settings</Link>}>
          {d.providers.map((p) => <div key={p.id} className="mb-1.5 flex items-center gap-2 text-sm"><span className="w-24">{p.id}</span>
            {!p.enabled ? <Badge tone="gray">disabled</Badge> : p.rateLimitedUntil && new Date(p.rateLimitedUntil) > new Date() ? <Badge tone="amber">rate-limited</Badge> : p.row.lastHealthOk === false ? <Badge tone="red">unhealthy</Badge> : p.row.lastHealthOk ? <Badge tone="green">healthy</Badge> : <Badge tone="gray">not checked</Badge>}
            <span className="truncate text-xs text-white/45">{p.model ?? ''}</span></div>)}
        </Card>
        <Card title="Recent activity" className="lg:col-span-3" actions={<Link href="/activity" className="text-xs text-sky-300">all</Link>}>
          {d.activity.length ? d.activity.map((x) => <div key={x.id} className="flex gap-3 border-b border-white/5 py-1.5 text-sm"><span className="w-28 shrink-0 text-xs text-white/45">{fmtDateTime(x.createdAt)}</span><span className="w-28 shrink-0 text-xs text-white/60">{x.actorType}:{x.actorId}</span><span className="text-white/80">{x.action}</span><span className="truncate text-white/55">{x.detail}</span></div>) : <Empty>No activity yet.</Empty>}
        </Card>
      </div>
    </div>
  );
}
