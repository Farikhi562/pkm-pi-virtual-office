'use client';
import Link from 'next/link';
import { STATUS_COLOR } from './Character';
import type { SceneData } from './OfficeScene';

/** Accessible workspace without WebGL: the same live data as the 3D office, as plain cards. */
export function Office2D({ data, selected, onSelect, noGl }: { data: SceneData; selected: string | null; onSelect: (id: string) => void; noGl: boolean }) {
  const w = data.wall;
  return (
    <div className="h-full overflow-y-auto p-4 pt-24 md:pt-14">
      {noGl && <p className="mb-3 rounded-lg bg-amber-500/15 p-2 text-xs text-amber-200">3D graphics (WebGL) are not available in this browser, so the office is shown as a workspace list.</p>}
      <h2 className="sr-only">AI employees</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.agents.map((a) => (
          <button key={a.id} onClick={() => onSelect(a.id)} aria-pressed={selected === a.id} className={`rounded-xl border p-3 text-left ${selected === a.id ? 'border-brand-400 bg-white/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'}`}>
            <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLOR[a.status] }} aria-hidden /><span className="font-medium">{a.name}</span><span className="text-xs text-white/45">{a.role}</span></div>
            <div className="mt-1 text-xs"><span className="rounded bg-white/10 px-1.5 py-0.5">{a.status.replace('_', ' ')}</span> {a.statusDetail && <span className="text-white/60">{a.statusDetail}</span>}</div>
            <div className="mt-1 text-[11px] text-white/40">{a.currentJob ? `JOB-${String(a.currentJob.id).padStart(3, '0')}: ${a.currentJob.prompt.slice(0, 80)}` : 'No job'} · queue {a.queued}{a.pendingApprovals ? ` · ${a.pendingApprovals} approval(s)` : ''}</div>
          </button>
        ))}
      </div>
      {w && <div className="mt-4 grid gap-3 md:grid-cols-2">
        <section className="rounded-xl border border-white/10 p-3"><h3 className="mb-1 text-sm font-medium">Progress</h3><p className="text-sm">{w.progress.done}/{w.progress.total} tasks done · proposal final {data.stats.proposalFinal}/{data.stats.proposalTotal} · approvals {data.stats.approvals}</p></section>
        <section className="rounded-xl border border-white/10 p-3"><h3 className="mb-1 text-sm font-medium">Critical & high risks</h3>{w.critical.length ? <ul className="text-xs">{w.critical.map((c) => <li key={c.code}>{c.level.toUpperCase()} {c.code} {c.title}</li>)}</ul> : <p className="text-xs text-white/45">None</p>}</section>
        <section className="rounded-xl border border-white/10 p-3"><h3 className="mb-1 text-sm font-medium">Upcoming deadlines</h3>{w.deadlines.length ? <ul className="text-xs">{w.deadlines.map((d) => <li key={d.code}>{d.due} {d.code} {d.title} — {d.owner}</li>)}</ul> : <p className="text-xs text-white/45">None</p>}</section>
        <section className="rounded-xl border border-white/10 p-3"><h3 className="mb-1 text-sm font-medium">Blocked</h3>{w.blocked.length ? <ul className="text-xs">{w.blocked.map((b) => <li key={b.code}>{b.code} {b.title}{b.blocker ? ` — ${b.blocker}` : ''}</li>)}</ul> : <p className="text-xs text-white/45">Nothing is blocked</p>}</section>
      </div>}
      <Link href="/executions" className="mt-4 inline-block text-xs text-sky-300">Open the Agent Execution Center →</Link>
    </div>
  );
}
