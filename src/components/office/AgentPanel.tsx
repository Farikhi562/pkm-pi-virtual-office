'use client';
import { useCallback, useEffect, useState } from 'react';
import { X, Send, RotateCw } from 'lucide-react';
import { Badge } from '@/components/ui';
import { STATUS_COLOR } from './Character';

interface Detail {
  agent: { id: string; name: string; role: string; status: string; statusDetail: string; capabilities: string[]; permissions: string[]; supports: string | null };
  queue: { id: number; kind: string; status: string; prompt: string; error: string | null }[];
  history: { id: number; kind: string; status: string; prompt: string; provider: string | null; model: string | null }[];
  events: { id: number; jobId: number | null; type: string; message: string; createdAt: string }[];
  lastReport: { id: number; prompt: string; result: string | null; provider: string | null; model: string | null; finishedAt: string | null } | null;
  approvals: { id: number; domain: string; summary: string }[];
}

export function AgentPanel({ agentId, version, status, onClose }: { agentId: string; version: number; status?: string; onClose: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [tab, setTab] = useState<'overview' | 'report' | 'history' | 'events'>('overview');
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState('DELEGATE');
  const [msg, setMsg] = useState('');
  const load = useCallback(() => fetch(`/api/agents/${agentId}`).then((r) => r.json()).then(setD).catch(() => {}), [agentId]);
  useEffect(() => { load(); }, [load, version, status]);

  async function send() {
    setMsg('');
    const r = await fetch(`/api/agents/${agentId}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, kind }) });
    const j = await r.json();
    if (!r.ok) setMsg(j.error ?? 'Failed'); else { setMsg(j.duplicate ? 'The same request is already queued.' : `JOB-${String(j.jobId).padStart(3, '0')} queued.`); setPrompt(''); load(); }
  }
  async function decide(id: number, approve: boolean) {
    const r = await fetch(`/api/approvals/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ approve }) });
    const j = await r.json(); setMsg(r.ok ? `#${id} ${j.status}. ${j.resultNote ?? ''}` : j.error); load();
  }
  async function retry(id: number) {
    const r = await fetch('/api/commands', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: `/agent retry JOB-${id}` }) });
    const j = await r.json(); setMsg(j.text); load();
  }

  if (!d) return <div className="card text-sm text-white/50">Loading…</div>;
  const a = d.agent;
  return (
    <div className="card flex max-h-full min-h-0 flex-col p-0">
      <div className="flex items-start gap-3 border-b border-white/10 p-4">
        <div className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: STATUS_COLOR[a.status], boxShadow: `0 0 10px ${STATUS_COLOR[a.status]}` }} />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{a.name} <span className="font-normal text-white/50">· {a.role}</span></div>
          <div className="text-xs text-white/50">AI employee{a.supports ? ` supporting ${a.supports}` : ''}</div>
          <div className="mt-1 flex flex-wrap items-center gap-2"><Badge>{a.status}</Badge>{a.statusDetail && <span className="truncate text-xs text-white/60">{a.statusDetail}</span>}</div>
        </div>
        <button onClick={onClose} className="text-white/50 hover:text-white" aria-label="Close"><X size={18} /></button>
      </div>
      <div className="flex gap-1 border-b border-white/10 px-3 pt-2 text-xs">
        {(['overview', 'report', 'history', 'events'] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded-t-md px-3 py-1.5 capitalize ${tab === t ? 'bg-white/10 text-white' : 'text-white/50'}`}>{t}</button>)}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
        {tab === 'overview' && (
          <div className="space-y-4">
            {d.approvals.length > 0 && (
              <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3">
                <div className="mb-2 text-xs font-semibold uppercase text-amber-300">Pending approvals</div>
                {d.approvals.map((p) => (
                  <div key={p.id} className="mb-2 flex items-center gap-2"><span className="flex-1 text-xs">#{p.id} {p.summary}</span>
                    <button className="rounded bg-emerald-600 px-2 py-0.5 text-xs" onClick={() => decide(p.id, true)}>Approve</button>
                    <button className="rounded bg-white/10 px-2 py-0.5 text-xs" onClick={() => decide(p.id, false)}>Reject</button></div>
                ))}
              </div>
            )}
            <div>
              <div className="label">Current assignment & queue</div>
              {d.queue.length ? d.queue.map((j) => (
                <div key={j.id} className="mb-2 rounded-lg bg-white/5 p-2 text-xs">
                  <div className="flex items-center gap-2"><span className="font-mono text-white/50">JOB-{String(j.id).padStart(3, '0')}</span><Badge>{j.status}</Badge><span className="text-white/40">{j.kind}</span>
                    {j.status === 'WAITING_PROVIDER' && <button className="ml-auto flex items-center gap-1 text-sky-300" onClick={() => retry(j.id)}><RotateCw size={12} /> retry</button>}</div>
                  <div className="mt-1 text-white/80">{j.prompt}</div>
                  {j.error && <div className="mt-1 text-amber-300/80">{j.error}</div>}
                </div>
              )) : <div className="text-xs text-white/40">No queued work.</div>}
            </div>
            <div>
              <div className="label">Delegate work</div>
              <textarea className="input min-h-[70px]" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={`e.g. ${a.id === 'finance' ? 'Summarize expenditure and budget status.' : a.id === 'operations' ? 'Prepare the next partner meeting checklist.' : 'Review the current priorities and risks.'}`} />
              <div className="mt-2 grid grid-cols-[120px_1fr] gap-2">
                <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="DELEGATE">Delegate</option><option value="ASK">Ask</option><option value="RESEARCH">Research</option><option value="REPORT">Report</option></select>
                <button className="btn" disabled={prompt.trim().length < 3} onClick={send}><Send size={14} /> Send to {a.name}</button>
              </div>
              {msg && <div className="mt-2 text-xs text-sky-300">{msg}</div>}
            </div>
            <div><div className="label">Capabilities</div><div className="flex flex-wrap gap-1">{a.capabilities.map((c) => <span key={c} className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-white/70">{c}</span>)}</div></div>
            <div><div className="label">Allowed actions</div><div className="text-xs text-white/60">{a.permissions.join(', ') || 'text only'} · external, financial and publishing actions always need human approval</div></div>
          </div>
        )}
        {tab === 'report' && (d.lastReport ? (
          <div><div className="mb-2 text-xs text-white/45">JOB-{String(d.lastReport.id).padStart(3, '0')} · {d.lastReport.provider}/{d.lastReport.model}</div>
            <div className="mb-3 rounded-lg bg-white/5 p-2 text-xs text-white/70">› {d.lastReport.prompt}</div>
            <div className="prose-report text-[13px] text-white/90">{d.lastReport.result}</div></div>
        ) : <div className="text-white/40">No report yet.</div>)}
        {tab === 'history' && (d.history.length ? d.history.map((j) => (
          <div key={j.id} className="mb-2 border-b border-white/5 pb-2 text-xs"><div className="flex items-center gap-2"><span className="font-mono text-white/50">JOB-{String(j.id).padStart(3, '0')}</span><Badge>{j.status}</Badge><span className="text-white/40">{j.provider ? `${j.provider}/${j.model}` : ''}</span></div><div className="mt-1 text-white/75">{j.prompt}</div></div>
        )) : <div className="text-white/40">No history yet.</div>)}
        {tab === 'events' && (d.events.length ? d.events.map((e) => (
          <div key={e.id} className="mb-1.5 font-mono text-[11px]"><span className="text-white/40">{new Date(e.createdAt).toLocaleTimeString()} </span><span className="text-sky-300">{e.type}</span> <span className="text-white/75">{e.message}</span></div>
        )) : <div className="text-white/40">No execution events yet.</div>)}
      </div>
    </div>
  );
}
