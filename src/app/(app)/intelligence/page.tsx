import Link from 'next/link';
import { requireMember } from '@/lib/auth';
import { intelSnapshot, latestBriefing, listRecommendations, renderBriefing } from '@/lib/intel/service';
import { listMembers } from '@/lib/services/core';
import { db, schema } from '@/db';
import { eq } from 'drizzle-orm';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { DependencyGraph } from '@/components/intel/DependencyGraph';
import { askAiNextAction, briefingAction, decideRecAction, refreshNextAction, saveMilestoneAction, setDependenciesAction } from '../actions2';
import { fmtDate, fmtDateTime, taskCode } from '@/lib/util';

export const dynamic = 'force-dynamic';
const TONE: Record<string, string> = { none: 'gray', low: 'blue', moderate: 'amber', high: 'red', critical: 'red' };
const TABS = [['overview', 'Ringkasan risiko'], ['next', 'Apa langkah berikutnya?'], ['briefing', 'Briefing harian'], ['dependencies', 'Ketergantungan & milestone']] as const;

export default async function IntelligencePage({ searchParams }: { searchParams: Promise<{ tab?: string; member?: string }> }) {
  const me = await requireMember();
  const sp = await searchParams;
  const tab = sp.tab ?? 'overview';
  const leader = me.role === 'ADMIN';
  const member = leader ? (sp.member ?? me.id) : me.id;
  const [snap, members] = await Promise.all([intelSnapshot(), listMembers()]);
  const name = (id: string | null) => members.find((m) => m.id === id)?.fullName.split(' ')[0] ?? '—';
  const t = (id: number) => snap.tasks.find((x) => x.id === id)!;
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Analisis Proyek" subtitle="Tingkat risiko, ketergantungan, dan tenggat dihitung dengan aturan tetap dari data proyek. AI hanya menjelaskan dan menyarankan — dengan wajib merujuk data nyata." />
      <PageIntro module="intelligence" />
      <div className="mb-4 flex flex-wrap gap-1">
        {TABS.map(([id, label]) => <Link key={id} href={`/intelligence?tab=${id}${leader && sp.member ? `&member=${sp.member}` : ''}`} className={`rounded-lg px-3 py-1.5 text-sm ${tab === id ? 'bg-brand-500/25 text-white' : 'text-white/60 hover:bg-white/5'}`}>{label}</Link>)}
      </div>
      {(tab === 'next' || tab === 'briefing') && leader && (
        <div className="mb-4 flex flex-wrap gap-1 text-xs">{members.map((m) => <Link key={m.id} href={`/intelligence?tab=${tab}&member=${m.id}`} className={`rounded-full border px-3 py-1 ${member === m.id ? 'border-brand-400 bg-brand-500/20' : 'border-white/10 text-white/60'}`}>{m.fullName.split(' ')[0]}</Link>)}</div>
      )}

      {tab === 'overview' && (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="grid grid-cols-2 gap-3 xl:col-span-3 md:grid-cols-5">
            {(['critical', 'high', 'moderate', 'low'] as const).map((l) => <div key={l} className="card"><div className="text-xs uppercase text-white/45">{l} risk</div><div className={`mt-1 text-2xl font-semibold ${l === 'critical' || l === 'high' ? 'text-rose-300' : ''}`}>{snap.counts[l]}</div></div>)}
            <div className="card"><div className="text-xs uppercase text-white/45">Blocked · waiting approval</div><div className="mt-1 text-2xl font-semibold">{snap.blocked.length} · {snap.waitingApproval.length}</div></div>
          </div>
          <Card title="Tasks at risk" className="xl:col-span-2">
            {snap.top.length ? <table className="tbl"><thead><tr><th>Task</th><th>Owner</th><th>Due</th><th>Risk</th><th>Why (rules)</th></tr></thead>
              <tbody>{snap.top.map((r) => <tr key={r.taskId}><td><span className="font-mono text-xs text-white/45">{taskCode(r.taskId)}</span> {t(r.taskId).title}</td><td>{name(t(r.taskId).ownerMemberId)}</td><td>{fmtDate(t(r.taskId).dueDate)}</td><td><Badge tone={TONE[r.level]}>{r.level}</Badge></td><td className="text-xs text-white/65">{r.reasons.join('; ')}</td></tr>)}</tbody></table>
              : <Empty title="Tidak ada risiko tinggi atau kritis saat ini">Semua tugas berjalan sesuai tenggat. Periksa kembali setelah ada perubahan tugas atau tenggat.</Empty>}
            {snap.conflicts.length > 0 && <div className="mt-3 text-xs text-amber-300">{snap.conflicts.map((c) => <div key={c}>⚠ {c}</div>)}</div>}
          </Card>
          <Card title="Milestones">
            {snap.milestones.length ? snap.milestones.map((m) => <div key={m.id} className="mb-2 rounded-lg bg-white/5 p-2 text-sm"><div className="flex items-center gap-2"><span className="flex-1">{m.title}</span><Badge tone={TONE[m.risk.level]}>{m.risk.level === 'none' ? m.status : m.risk.level}</Badge></div><div className="text-xs text-white/50">due {fmtDate(m.dueDate)} · {m.risk.open} open / {m.risk.done} done</div>{m.risk.reasons.length > 0 && <div className="text-xs text-amber-300/80">{m.risk.reasons.join('; ')}</div>}</div>) : <Empty title="Belum ada milestone" action={<Link href="/intelligence?tab=dependencies" className="btn-ghost text-xs">Buka tab Ketergantungan & milestone</Link>}>Tambahkan milestone agar tenggat utama proyek bisa dipantau.</Empty>}
          </Card>
          <Card title="All open tasks by risk" className="xl:col-span-3">
            <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Task</th><th>Status</th><th>Owner</th><th>Due</th><th>Depends on</th><th>Risk</th><th>Reasons</th></tr></thead>
              <tbody>{snap.risks.filter((r) => r.level !== 'none').sort((a, b) => ['critical', 'high', 'moderate', 'low'].indexOf(a.level) - ['critical', 'high', 'moderate', 'low'].indexOf(b.level)).map((r) => <tr key={r.taskId}><td><span className="font-mono text-xs text-white/45">{taskCode(r.taskId)}</span> {t(r.taskId).title}</td><td>{t(r.taskId).status}</td><td>{name(t(r.taskId).ownerMemberId)}</td><td>{fmtDate(t(r.taskId).dueDate)}</td><td className="text-xs">{t(r.taskId).dependsOn.map(taskCode).join(', ') || '—'}</td><td><Badge tone={TONE[r.level]}>{r.level}</Badge></td><td className="text-xs text-white/60">{r.reasons.join('; ')}</td></tr>)}</tbody></table></div>
          </Card>
        </div>
      )}

      {tab === 'next' && <NextActions member={member} me={me} name={name} />}
      {tab === 'briefing' && <Briefing member={member} />}

      {tab === 'dependencies' && (
        <div className="space-y-4">
          <Card title="Dependency graph"><DependencyGraph tasks={snap.tasks as any} riskOf={snap.riskOf} chain={snap.chain} /></Card>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="Manage a task's dependencies & milestone">
              {leader ? <ActionForm action={setDependenciesAction} className="space-y-2" resetOnSuccess={false}>
                <Field label="Task"><select className="input" name="taskId">{snap.tasks.filter((x) => x.status !== 'done').map((x) => <option key={x.id} value={x.id}>{taskCode(x.id)} {x.title}</option>)}</select></Field>
                <Field label="Depends on (task codes, comma separated — replaces the current list)"><input className="input" name="deps" placeholder="TASK-002, TASK-005" /></Field>
                <Field label="Milestone"><select className="input" name="milestoneId"><option value="">(keep)</option><option value="none">No milestone</option>{snap.milestones.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></Field>
                <Submit>Save</Submit><p className="text-xs text-white/45">Circular dependencies are refused.</p>
              </ActionForm> : <p className="text-sm text-white/50">Only the team leader manages dependencies.</p>}
            </Card>
            <Card title="Milestones">
              {leader ? <ActionForm action={saveMilestoneAction} className="grid grid-cols-2 gap-2">
                <input className="input col-span-2" name="title" placeholder="Milestone (e.g. Proposal submitted to university)" required />
                <input className="input" type="date" name="dueDate" required />
                <select className="input" name="status"><option>planned</option><option>in_progress</option><option>done</option></select>
                <input className="input col-span-2" name="description" placeholder="Description" />
                <Submit className="col-span-2">Add milestone</Submit>
              </ActionForm> : <p className="text-sm text-white/50">Only the team leader manages milestones.</p>}
              <div className="mt-3 space-y-1 text-sm">{snap.milestones.map((m) => <div key={m.id} className="flex gap-2"><span className="flex-1">{m.title}</span><span className="text-white/50">{fmtDate(m.dueDate)}</span><Badge>{m.status}</Badge></div>)}</div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

async function NextActions({ member, me, name }: { member: string; me: { id: string; role: string }; name: (id: string | null) => string }) {
  const recs = await listRecommendations(member);
  const open = recs.filter((r) => r.status === 'proposed' || r.status === 'accepted');
  const done = recs.filter((r) => r.status === 'converted' || r.status === 'rejected');
  const jobs = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.kind, 'NEXT_ACTIONS'));
  const lastJob = jobs.filter((j: any) => j.payload?.memberId === member).sort((a, b) => b.id - a.id)[0];
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
      <Card title={`Next actions for ${name(member)}`}>
        {open.length ? open.map((r) => (
          <div key={r.id} className="mb-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <div className="flex flex-wrap items-center gap-2"><Badge>{r.priority}</Badge><Badge tone={r.source === 'ai' ? 'violet' : 'blue'}>{r.source === 'ai' ? 'AI suggestion' : 'rule-based'}</Badge>{r.status === 'accepted' && <Badge tone="green">accepted</Badge>}<span className="font-medium">{r.title}</span></div>
            <p className="mt-1 text-sm text-white/70">{r.reason}</p>
            <div className="mt-1 text-xs text-white/45">Evidence: {r.evidence.join(', ') || '—'}{r.dependency ? ` · Depends on: ${r.dependency}` : ''} · Suggested owner: {name(r.suggestedOwner)}{r.milestoneId ? ` · Milestone #${r.milestoneId}` : ''}</div>
            <details className="mt-2"><summary className="cursor-pointer text-xs text-sky-300">Edit / convert</summary>
              <ActionForm action={decideRecAction} className="mt-2 grid grid-cols-2 gap-2" resetOnSuccess={false}>
                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="action" value="convert" />
                <input className="input col-span-2" name="title" defaultValue={r.title} />
                <textarea className="input col-span-2" name="reason" defaultValue={r.reason} rows={2} />
                <select className="input" name="priority" defaultValue={r.priority}><option>low</option><option>medium</option><option>high</option><option>critical</option></select>
                <input className="input" name="owner" defaultValue={r.suggestedOwner ?? ''} placeholder="owner id" />
                <input className="input" type="date" name="due" />
                <Submit>Convert to task</Submit>
              </ActionForm>
            </details>
            <div className="mt-2 flex gap-2">
              {r.status === 'proposed' && <ActionForm action={decideRecAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="action" value="accept" /><button className="btn-ghost text-xs">Accept</button></ActionForm>}
              <ActionForm action={decideRecAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="action" value="reject" /><button className="btn-ghost text-xs text-rose-300">Reject</button></ActionForm>
            </div>
          </div>
        )) : <Empty title="Belum ada rekomendasi terbuka" action={<Link href={`/intelligence?tab=next&member=${member}`} className="btn-ghost text-xs">Muat ulang halaman</Link>}>Tekan “Perbarui dari data” di panel kanan untuk menyusun rekomendasi dari data proyek terbaru.</Empty>}
        {done.length > 0 && <details className="mt-3"><summary className="cursor-pointer text-xs text-white/50">History ({done.length})</summary>{done.map((r) => <div key={r.id} className="text-xs text-white/50">#{r.id} {r.status}{r.taskId ? ` → ${taskCode(r.taskId)}` : ''}: {r.title}</div>)}</details>}
      </Card>
      <div className="space-y-4">
        <Card title="Perbarui rekomendasi">
          {(member === me.id || me.role === 'ADMIN') && <>
            <ActionForm action={refreshNextAction}><input type="hidden" name="memberId" value={member} /><button className="btn w-full">Perbarui dari data proyek</button></ActionForm>
            <ActionForm action={askAiNextAction} className="mt-2"><input type="hidden" name="memberId" value={member} /><button className="btn-ghost w-full">Minta saran Nara (AI)</button></ActionForm>
          </>}
          <p className="mt-2 text-xs text-white/45">Rule-based items come from overdue/blocked tasks, missing evidence, unverified evidence, follow-ups, finance rules and bugs. AI suggestions without valid record references are discarded.</p>
          {lastJob && <div className="mt-2 text-xs text-white/55">Last AI run: JOB-{String(lastJob.id).padStart(3, '0')} · {lastJob.status}{lastJob.error ? ` — ${lastJob.error}` : ''}</div>}
        </Card>
      </div>
    </div>
  );
}

async function Briefing({ member }: { member: string }) {
  const b = await latestBriefing(member);
  const job = b?.jobId ? (await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.id, b.jobId)))[0] : null;
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
      <Card title={b ? `Briefing ${fmtDate(b.day)} · generated ${fmtDateTime(b.createdAt)}` : 'Daily briefing'}>
        {b ? <>
          {b.aiSummary ? <div className="mb-4 rounded-xl border border-violet-400/20 bg-violet-500/10 p-3"><div className="mb-1 text-xs uppercase text-violet-300">AI narrative ({job?.provider}/{job?.model}) — based only on the facts below</div><div className="prose-report text-sm">{b.aiSummary}</div></div>
            : job ? <p className="mb-3 text-xs text-amber-300">AI narrative: JOB-{String(job.id).padStart(3, '0')} is {job.status.toLowerCase().replace('_', ' ')}{job.error ? ` — ${job.error}` : ''}.</p> : null}
          <div className="prose-report rounded-xl bg-black/20 p-3 font-mono text-[12.5px] text-white/85">{renderBriefing(b.facts)}</div>
        </> : <Empty>No briefing yet. Generate one on the right.</Empty>}
      </Card>
      <Card title="Generate">
        <ActionForm action={briefingAction} className="space-y-2"><input type="hidden" name="memberId" value={member} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="ai" defaultChecked /> Add AI narrative (Lumi walks to the monitoring wall)</label>
          <Submit className="w-full">Generate today&apos;s briefing</Submit></ActionForm>
        <p className="mt-2 text-xs text-white/45">The facts part is always computed from the database. The AI narrative is optional and waits if no free provider is available.</p>
      </Card>
    </div>
  );
}
