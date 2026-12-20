'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Info, TerminalSquare, Building2, UserRound, Monitor, Users, LayoutGrid, HelpCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { ROOMS } from '@/lib/office/layout';
import { Terminal } from '@/components/Terminal';
import { AgentPanel } from './AgentPanel';
import { STATUS_COLOR, type Quality } from './Character';
import type { PerfReport, SceneData, ViewMode } from './OfficeScene';
import { Office2D } from './Office2D';

const OfficeScene = dynamic(() => import('./OfficeScene').then((m) => m.OfficeScene), { ssr: false, loading: () => <div className="flex h-full items-center justify-center text-sm text-white/40">Building the office…</div> });

export function OfficeClient({ initial }: { initial: SceneData }) {
  const [data, setData] = useState<SceneData>(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [room, setRoom] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [feed, setFeed] = useState<{ id: number; text: string; color: string }[]>([]);
  const [termOpen, setTermOpen] = useState(true);
  const [view, setView] = useState<ViewMode>('overview');
  const [quality, setQuality] = useState<Quality>('balanced');
  const [paused, setPaused] = useState(false);
  const [flat, setFlat] = useState(false);
  const [noGl, setNoGl] = useState(false);
  const [perf, setPerf] = useState<PerfReport | null>(null);
  const [showHint, setShowHint] = useState(false);
  const dismissHint = () => { setShowHint(false); try { localStorage.setItem('office-hint-seen-v1', '1'); } catch {} };
  const onPerf = useCallback((r: PerfReport) => setPerf(r), []);
  useEffect(() => {
    try { const c = document.createElement('canvas'); if (!(c.getContext('webgl2') || c.getContext('webgl'))) { setNoGl(true); setFlat(true); } } catch { setNoGl(true); setFlat(true); }
    try { if (localStorage.getItem('office-2d') === '1') setFlat(true); if (localStorage.getItem('office-hint-seen-v1') !== '1') setShowHint(true); } catch {}
  }, []);
  const toggleFlat = () => { const v = !flat; setFlat(v); try { localStorage.setItem('office-2d', v ? '1' : '0'); } catch {} };
  useEffect(() => {
    try { const q = localStorage.getItem('office-quality'); if (q === 'high' || q === 'balanced' || q === 'performance') setQuality(q); else if ((navigator.hardwareConcurrency ?? 8) <= 4) setQuality('performance'); } catch {}
    const onVis = () => setPaused(document.visibilityState !== 'visible');
    onVis(); document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  const pickQuality = (q: Quality) => { setQuality(q); try { localStorage.setItem('office-quality', q); } catch {} };
  const pickView = (v: ViewMode) => { setView(v); setRoom(null); if ((v === 'agent' || v === 'workstation') && !selected) setSelected('product'); if (v === 'overview' || v === 'meeting') setSelected(null); };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const names = useRef<Record<string, string>>({});
  names.current = Object.fromEntries(data.agents.map((a) => [a.id, a.name]));

  const refresh = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => fetch('/api/office').then((r) => r.json()).then((d) => { setData(d); setVersion((v) => v + 1); }).catch(() => {}), 250);
  }, []);

  // Polling keeps the office in sync with the database (required on serverless hosting). Adaptive: 3 s while agents work,
  // 8 s when everyone is idle, paused while the tab is hidden; unchanged snapshots do not re-render React.
  const seen = useRef(0);
  const lastJson = useRef('');
  useEffect(() => {
    let stop = false; let t: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      let busy = true;
      if (!stop && document.visibilityState === 'visible') {
        try {
          const text = await (await fetch('/api/office', { cache: 'no-store' })).text();
          const d = JSON.parse(text);
          if (d?.agents) {
            busy = d.agents.some((a: any) => a.status !== 'IDLE') || d.agents.some((a: any) => a.queued > 0);
            if (text !== lastJson.current) {
              lastJson.current = text;
              setData(d); setVersion((v) => v + 1);
              const fresh = (d.recentEvents ?? []).filter((e: any) => e.id > seen.current).reverse();
              if (fresh.length) {
                if (seen.current) setFeed((f) => [...fresh.map((e: any) => ({ id: e.id, text: `${names.current[e.agentId] ?? e.agentId}: ${e.message}`, color: /failed/.test(e.type) ? '#ef4444' : /waiting/.test(e.type) ? '#f4b400' : /completed/.test(e.type) ? '#22c55e' : '#7aa2ff' })).reverse(), ...f].slice(0, 6));
                seen.current = Math.max(seen.current, ...fresh.map((e: any) => e.id));
              }
            }
          }
        } catch {}
      }
      if (!stop) t = setTimeout(tick, document.visibilityState !== 'visible' ? 15000 : busy ? 3000 : 8000);
    };
    seen.current = Math.max(0, ...((initial as any).recentEvents ?? []).map((e: any) => e.id));
    t = setTimeout(tick, 3000);
    const onVis = () => { if (document.visibilityState === 'visible') { if (t) clearTimeout(t); tick(); } };
    document.addEventListener('visibilitychange', onVis);
    return () => { stop = true; if (t) clearTimeout(t); document.removeEventListener('visibilitychange', onVis); };
  }, [initial]);

  useEffect(() => {
    const es = new EventSource('/api/events');
    es.onmessage = (m) => {
      let e: any; try { e = JSON.parse(m.data); } catch { return; }
      if (e.type === 'agent') {
        setData((d) => ({ ...d, agents: d.agents.map((a) => (a.id === e.agentId ? { ...a, status: e.status, statusDetail: e.statusDetail } : a)) }));
        refresh();
      } else if (e.type === 'job') {
        refresh();
      } else if (e.type === 'approval' || e.type === 'data' || e.type === 'provider') refresh();
    };
    return () => es.close();
  }, [refresh]);

  const roomInfo = ROOMS.find((r) => r.id === room);

  return (
    <div className="flex h-[calc(100vh-108px)] flex-col gap-3 p-3 md:h-screen lg:flex-row">
      <div className="relative min-h-[52vh] flex-1 overflow-hidden rounded-2xl border border-white/10 bg-[#0c0f1c] lg:min-h-0">
        {flat ? <Office2D data={data} selected={selected} onSelect={(id) => setSelected(id)} noGl={noGl} /> : <OfficeScene data={data} selected={selected} view={view} quality={quality} paused={paused} onPerf={onPerf}
          onSelect={(id) => { setSelected(id || null); if (id) { setRoom(null); if (view === 'overview' || view === 'meeting') setView('agent'); } else if (view === 'agent') setView('overview'); }}
          focusRoom={room} onRoom={(id) => { setRoom(id); setSelected(null); }} />}
        {!flat && perf?.recommend && perf.recommend !== quality && <button onClick={() => pickQuality(perf.recommend!)} className="absolute bottom-14 left-1/2 z-10 -translate-x-1/2 rounded-full bg-amber-500/90 px-3 py-1 text-xs text-black shadow">Measured {perf.fps} FPS — switch to {perf.recommend} quality?</button>}
        {/* overlays */}
        <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-2">
          <div className={`pointer-events-auto max-w-[48vw] truncate rounded-full px-3 py-1 text-xs md:max-w-none ${data.provider.ready ? 'bg-emerald-500/20 text-emerald-200' : 'bg-amber-500/20 text-amber-200'}`} title={data.provider.reason}>
            {data.provider.ready ? `AI online · ${data.provider.reason}` : 'AI provider unavailable — agents will not start work'}
          </div>
          <AnimatePresence initial={false}>
            {feed.map((f) => (
              <motion.div key={f.id} layout initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}
                className="max-w-[340px] truncate rounded-lg bg-black/60 px-2 py-1 text-[11px] text-white/85" style={{ borderLeft: `3px solid ${f.color}` }}>{f.text}</motion.div>
            ))}
          </AnimatePresence>
        </div>
        {showHint && (
          <div className="absolute bottom-16 left-1/2 z-20 w-[min(92%,560px)] -translate-x-1/2 rounded-2xl border border-brand-400/30 bg-ink-900/95 p-3 shadow-2xl backdrop-blur">
            <div className="text-sm font-semibold text-white">Selamat datang di Ruang Kantor</div>
            <p className="mt-1 text-xs leading-relaxed text-white/65">
              Klik karakter atau nama agen di bagian bawah untuk melihat statusnya dan memberi perintah. Seret untuk memutar tampilan, gulir untuk zoom. Bila perangkat terasa berat, klik ikon grid di kanan atas untuk beralih ke tampilan 2D.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={dismissHint} className="btn px-3 py-1 text-xs">Mengerti</button>
              <Link href="/guide#office" onClick={dismissHint} className="btn-ghost px-3 py-1 text-xs">Panduan lengkap</Link>
            </div>
          </div>
        )}
        <div className="absolute right-3 top-3 flex flex-wrap justify-end gap-1">
          <Link href="/guide#office" title="Panduan Ruang Kantor" aria-label="Panduan Ruang Kantor" className="rounded-lg border border-white/10 bg-ink-900/90 p-1.5 text-white/60 hover:text-white"><HelpCircle size={14} /></Link>
          <button onClick={toggleFlat} title={flat ? 'Back to 3D office' : '2D workspace (no 3D)'} className={`rounded-lg border border-white/10 px-2 py-1.5 text-[11px] ${flat ? 'bg-white/15 text-white' : 'bg-ink-900/90 text-white/60'}`} disabled={noGl}><LayoutGrid size={13} /></button>
          <div className="flex overflow-hidden rounded-lg border border-white/10 bg-ink-900/90">
            {([['overview', Building2, 'Full office'], ['agent', UserRound, 'Focus agent'], ['workstation', Monitor, 'Workstation'], ['meeting', Users, 'Meeting room']] as const).map(([v, Icon, label]) => (
              <button key={v} title={label} aria-label={label} onClick={() => pickView(v)} className={`flex items-center gap-1 px-2 py-1.5 text-[11px] ${view === v && !room ? 'bg-white/15 text-white' : 'text-white/60'}`}><Icon size={13} /><span className="hidden xl:inline">{label}</span></button>
            ))}
          </div>
          <select className="rounded-lg border border-white/10 bg-ink-900/90 px-2 py-1 text-xs" title="Graphics quality" value={quality} onChange={(e) => pickQuality(e.target.value as Quality)}>
            <option value="high">High</option><option value="balanced">Balanced</option><option value="performance">Performance</option>
          </select>
          <select className="rounded-lg border border-white/10 bg-ink-900/90 px-2 py-1 text-xs" value={room ?? ''} onChange={(e) => { setRoom(e.target.value || null); setSelected(null); }}>
            <option value="">Whole office</option>{ROOMS.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <button className="rounded-lg border border-white/10 bg-ink-900/90 p-1.5" title="Reset view" onClick={() => { setRoom(null); setSelected(null); setView('overview'); }}><Maximize2 size={14} /></button>
          <button className="rounded-lg border border-white/10 bg-ink-900/90 p-1.5 lg:hidden" title="Terminal" onClick={() => setTermOpen((o) => !o)}><TerminalSquare size={14} /></button>
        </div>
        <div className="absolute bottom-3 left-3 flex flex-wrap gap-1.5">
          {data.agents.map((a) => (
            <button key={a.id} onClick={() => { setSelected(a.id); setRoom(null); if (view === 'overview' || view === 'meeting') setView('agent'); }} className={`flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] ${selected === a.id ? 'border-white/40 bg-white/15' : 'border-white/10 bg-ink-900/85'}`}>
              <span className="h-2 w-2 rounded-full" style={{ background: STATUS_COLOR[a.status] }} />{a.name}
            </button>
          ))}
        </div>
        <div className="pointer-events-none absolute bottom-3 right-3 hidden text-[11px] text-white/35 md:block">Drag to rotate · scroll to zoom · right-drag to pan · click a character or desk · double-click a room</div>
      </div>
      <div className="flex min-h-0 flex-col gap-3 lg:w-[380px] lg:shrink-0">
        {selected ? <div className="min-h-0 flex-1"><AgentPanel agentId={selected} version={version} status={data.agents.find((x) => x.id === selected)?.status} onClose={() => setSelected(null)} /></div>
          : roomInfo ? (
            <div className="card"><div className="mb-1 flex items-center gap-2 font-semibold"><Info size={15} /> {roomInfo.name}</div><p className="text-sm text-white/60">{roomInfo.description}</p>
              {roomInfo.ownerAgent && <button className="btn mt-3" onClick={() => setSelected(roomInfo.ownerAgent!)}>Open workstation</button>}
              {roomInfo.id === 'meeting' && <div className="mt-3 text-sm">{data.meetings.length ? data.meetings.map((m) => <div key={m.id} className="mb-1 text-white/70">{m.active ? '● ' : ''}{m.title} — {new Date(m.startAt).toLocaleString()} {m.agentIds.length ? `(${m.agentIds.join(', ')})` : ''}</div>) : <span className="text-white/40">No meetings in the next 24 hours. Schedule one with /ops meeting add.</span>}</div>}
            </div>
          ) : null}
        {(termOpen || selected === null) && <Terminal className={selected ? 'h-[38vh] shrink-0' : 'min-h-[300px] flex-1'} onFocusAgent={(id) => { setSelected(id); setRoom(null); }} />}
      </div>
    </div>
  );
}
