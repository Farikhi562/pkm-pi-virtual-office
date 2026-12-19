'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { TerminalSquare } from 'lucide-react';

interface Cat { path: string; usage: string; summary: string; flags: { name: string; values: string[] | null }[] }
interface Out { id: number; input?: string; ok?: boolean; text: string; table?: { columns: string[]; rows: (string | number)[][] }; needsConfirm?: boolean }

const HISTORY_KEY = 'pkm-terminal-history';

export function Terminal({ onFocusAgent, className, compact }: { onFocusAgent?: (id: string) => void; className?: string; compact?: boolean }) {
  const [cat, setCat] = useState<Cat[]>([]);
  const [lines, setLines] = useState<Out[]>([{ id: 0, text: 'PKM-PI Command Center — type /help. Tab completes, ↑/↓ browse history.' }]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState<string[]>([]);
  const [hi, setHi] = useState(-1);
  const [sel, setSel] = useState(0);
  const endRef = useRef<HTMLDivElement>(null);
  const inRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch('/api/commands').then((r) => r.json()).then((d) => setCat(d.commands ?? [])).catch(() => {});
    try { setHist(JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]')); } catch {}
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [lines]);

  const suggestions = useMemo(() => {
    if (!input.startsWith('/')) return [];
    const typed = input.slice(1);
    const words = typed.split(/\s+/);
    const cmd = cat.filter((c) => typed.toLowerCase().startsWith(c.path + ' ') || typed.toLowerCase() === c.path).sort((a, b) => b.path.length - a.path.length)[0];
    if (cmd && typed.length > cmd.path.length) {
      const last = words[words.length - 1];
      const prev = words[words.length - 2];
      const flag = cmd.flags.find((f) => '--' + f.name === prev);
      if (flag?.values) return flag.values.filter((v) => v.startsWith(last)).map((v) => ({ label: v, insert: typed.slice(0, typed.length - last.length) + v + ' ', hint: '' }));
      if (last.startsWith('--')) return cmd.flags.filter((f) => ('--' + f.name).startsWith(last)).map((f) => ({ label: '--' + f.name, insert: typed.slice(0, typed.length - last.length) + '--' + f.name + ' ', hint: f.values?.join('|') ?? '' }));
      return [];
    }
    return cat.filter((c) => c.path.startsWith(typed.toLowerCase())).slice(0, 8).map((c) => ({ label: '/' + c.path, insert: c.path + ' ', hint: c.summary }));
  }, [input, cat]);

  async function run(cmd: string) {
    const text = cmd.trim(); if (!text) return;
    const nh = [text, ...hist.filter((h) => h !== text)].slice(0, 100);
    setHist(nh); setHi(-1); try { localStorage.setItem(HISTORY_KEY, JSON.stringify(nh)); } catch {}
    setBusy(true); setInput('');
    try {
      const r = await fetch('/api/commands', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: text }) });
      const d = await r.json();
      if (d.clear) { setLines([]); return; }
      setLines((l) => [...l.slice(-200), { id: Date.now(), input: text, ok: d.ok, text: d.text, table: d.table, needsConfirm: d.needsConfirm }]);
      if (d.focusAgent && onFocusAgent) onFocusAgent(d.focusAgent);
    } catch (e: any) {
      setLines((l) => [...l, { id: Date.now(), input: text, ok: false, text: 'Network error: ' + (e?.message ?? e) }]);
    } finally { setBusy(false); inRef.current?.focus(); }
  }

  return (
    <div className={clsx('flex min-h-0 flex-col rounded-2xl border border-white/10 bg-[#070a14] font-mono text-[12.5px]', className)}>
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2 text-xs text-white/50"><TerminalSquare size={14} /> Command Center {busy && <span className="ml-auto animate-pulse text-sky-300">running…</span>}</div>
      <div className={clsx('min-h-0 flex-1 overflow-y-auto px-3 py-2', compact ? 'max-h-[40vh]' : '')} onClick={() => inRef.current?.focus()}>
        {lines.map((l) => (
          <div key={l.id} className="mb-2">
            {l.input && <div className="text-sky-300">› {l.input}</div>}
            {l.text && <div className={clsx('whitespace-pre-wrap', l.ok === false ? 'text-rose-300' : l.needsConfirm ? 'text-amber-300' : 'text-white/85')}>{l.text}</div>}
            {l.needsConfirm && l.input && <button className="mt-1 rounded bg-amber-500 px-2 py-0.5 text-[11px] font-semibold text-black" onClick={() => run(l.input + ' --confirm')}>Confirm</button>}
            {l.table && l.table.rows.length > 0 && (
              <div className="mt-1 overflow-x-auto">
                <table className="min-w-full text-[11.5px]">
                  <thead><tr>{l.table.columns.map((c) => <th key={c} className="whitespace-nowrap border-b border-white/10 pr-4 text-left font-normal text-white/45">{c}</th>)}</tr></thead>
                  <tbody>{l.table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="whitespace-nowrap pr-4 text-white/80">{String(c)}</td>)}</tr>)}</tbody>
                </table>
              </div>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="relative border-t border-white/10">
        {suggestions.length > 0 && (
          <div className="absolute bottom-full left-0 right-0 max-h-56 overflow-y-auto border border-white/10 bg-ink-800 shadow-xl">
            {suggestions.map((s, i) => (
              <button key={s.label} className={clsx('flex w-full gap-3 px-3 py-1 text-left', i === sel ? 'bg-brand-500/25' : 'hover:bg-white/5')} onMouseDown={(e) => { e.preventDefault(); setInput('/' + s.insert); setSel(0); inRef.current?.focus(); }}>
                <span className="text-sky-300">{s.label}</span><span className="truncate text-white/40">{s.hint}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2 px-3 py-2">
          <span className="text-emerald-400">$</span>
          <input ref={inRef} value={input} disabled={busy} spellCheck={false} autoCapitalize="off" autoComplete="off" placeholder='/agent ask product "Analyze our project priorities."'
            className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-white/25"
            onChange={(e) => { setInput(e.target.value); setSel(0); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); run(input); }
              else if (e.key === 'Tab' && suggestions.length) { e.preventDefault(); setInput('/' + suggestions[sel].insert); setSel(0); }
              else if (e.key === 'ArrowDown' && suggestions.length) { e.preventDefault(); setSel((s) => (s + 1) % suggestions.length); }
              else if (e.key === 'ArrowUp' && suggestions.length && input.length > 1) { e.preventDefault(); setSel((s) => (s - 1 + suggestions.length) % suggestions.length); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); const n = Math.min(hist.length - 1, hi + 1); if (hist[n]) { setHi(n); setInput(hist[n]); } }
              else if (e.key === 'ArrowDown') { e.preventDefault(); const n = hi - 1; setHi(n); setInput(n >= 0 ? hist[n] : ''); }
            }} />
        </div>
      </div>
    </div>
  );
}
