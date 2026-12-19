'use client';
/**
 * Procedural textures (no downloads): material surfaces and the live screens of the office.
 * Every screen is drawn from real snapshot data; when there is no data, the screen says so.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { OfficeAgent } from './Character';

export type Wall = {
  today: string; counts: Record<string, number>;
  milestones: { title: string; due: string; status: string; risk: string; open: number; done: number }[];
  deadlines: { code: string; title: string; due: string; owner: string; risk: string }[];
  workload: { member: string; open: number }[];
  critical: { code: string; title: string; level: string; reason: string }[];
  blocked: { code: string; title: string; blocker: string }[];
  byDivision: { division: string; open: number; done: number; blocked: number; next: { code: string; title: string; status: string; due: string | null }[] }[];
  progress: { done: number; total: number };
};

export const RISK_COLOR: Record<string, string> = { none: '#6b7280', low: '#38bdf8', moderate: '#f4b400', high: '#f97316', critical: '#ef4444' };
const FONT = 'Inter, "Segoe UI", Roboto, Arial, sans-serif';
const MONO = '"JetBrains Mono", Consolas, "DejaVu Sans Mono", monospace';

// ---------------- generic helpers ----------------
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function canvas(w: number, h: number) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c: HTMLCanvasElement, repeat?: [number, number]) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let s = text; while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s + '…';
}
function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
const shortDate = (d: string | null) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—');

// ---------------- surface materials (cached once per page) ----------------
const cache = new Map<string, THREE.Texture>();
export function surface(kind: 'oak' | 'walnut' | 'concrete' | 'carpet' | 'carpetWarm' | 'fabric' | 'marble', repeat: [number, number] = [1, 1]): THREE.Texture {
  const key = `${kind}:${repeat}`;
  if (cache.has(key)) return cache.get(key)!;
  const base = cache.get(kind) ?? drawSurface(kind);
  cache.set(kind, base);
  const t = base.clone(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); t.needsUpdate = true;
  cache.set(key, t);
  return t;
}
function drawSurface(kind: string) {
  const S = 512; const c = canvas(S, S); const g = c.getContext('2d')!; const r = rng(kind.length * 7919);
  if (kind === 'oak' || kind === 'walnut') {
    const [a, b] = kind === 'oak' ? ['#b48a5e', '#9c7448'] : ['#5b3b27', '#47301f'];
    const planks = 4; const ph = S / planks;
    for (let p = 0; p < planks; p++) {
      const shade = (r() - 0.5) * 18;
      g.fillStyle = shiftHex(a, shade); g.fillRect(0, p * ph, S, ph);
      for (let i = 0; i < 46; i++) {
        g.strokeStyle = shiftHex(b, (r() - 0.5) * 20) + Math.floor(40 + r() * 60).toString(16).padStart(2, '0');
        g.lineWidth = 0.6 + r() * 1.6; g.beginPath();
        const y0 = p * ph + r() * ph; const amp = 1 + r() * 4; const f = 0.004 + r() * 0.01; const off = r() * 100;
        for (let x = 0; x <= S; x += 8) g.lineTo(x, y0 + Math.sin(x * f + off) * amp);
        g.stroke();
      }
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, p * ph, S, 1.5);
      const seam = r() * S; g.fillRect(seam, p * ph, 1.5, ph);
    }
  } else if (kind === 'concrete' || kind === 'marble') {
    g.fillStyle = kind === 'concrete' ? '#8c8f94' : '#e9e6e1'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 260; i++) { const x = r() * S, y = r() * S, rad = 10 + r() * 60; const gr = g.createRadialGradient(x, y, 0, x, y, rad); const d = kind === 'concrete' ? (r() > 0.5 ? '255,255,255' : '0,0,0') : '160,150,140'; gr.addColorStop(0, `rgba(${d},${0.03 + r() * 0.05})`); gr.addColorStop(1, `rgba(${d},0)`); g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
    for (let i = 0; i < 5000; i++) { g.fillStyle = `rgba(${r() > 0.5 ? '255,255,255' : '20,20,20'},${r() * 0.12})`; g.fillRect(r() * S, r() * S, 1, 1); }
    if (kind === 'marble') for (let i = 0; i < 7; i++) { g.strokeStyle = `rgba(120,110,100,${0.12 + r() * 0.15})`; g.lineWidth = 0.8 + r() * 1.5; g.beginPath(); let x = r() * S, y = 0; g.moveTo(x, y); while (y < S) { x += (r() - 0.5) * 30; y += 12 + r() * 20; g.lineTo(x, y); } g.stroke(); }
    if (kind === 'concrete') { g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 2; g.strokeRect(1, 1, S - 2, S - 2); }
  } else {
    const col = kind === 'carpet' ? '#3a4152' : kind === 'carpetWarm' ? '#6b5a4a' : '#9aa0a8';
    g.fillStyle = col; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 26000; i++) { g.fillStyle = `rgba(${r() > 0.5 ? '255,255,255' : '0,0,0'},${r() * 0.08})`; g.fillRect(r() * S, r() * S, 1.5, 1.5); }
    if (kind === 'carpet') { g.strokeStyle = 'rgba(0,0,0,0.12)'; g.lineWidth = 2; for (let k = 0; k <= S; k += S / 2) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k, S); g.moveTo(0, k); g.lineTo(S, k); g.stroke(); } }
  }
  return tex(c, [1, 1]);
}
function shiftHex(hex: string, d: number) {
  const n = parseInt(hex.slice(1), 16); const cl = (v: number) => Math.max(0, Math.min(255, Math.round(v + d)));
  return '#' + [cl(n >> 16), cl((n >> 8) & 255), cl(n & 255)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** A canvas texture redrawn whenever `key` changes. */
export function useScreen(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, key: string) {
  const t = useMemo(() => tex(canvas(w, h)), [w, h]);
  useEffect(() => { const g = (t.image as HTMLCanvasElement).getContext('2d')!; g.clearRect(0, 0, w, h); draw(g, w, h); t.needsUpdate = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, key]);
  useEffect(() => () => t.dispose(), [t]);
  return t;
}

// ---------------- screen painters ----------------
function frame(g: CanvasRenderingContext2D, w: number, h: number, title: string, accent: string, bg = '#0b1120') {
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  const grad = g.createLinearGradient(0, 0, w, h); grad.addColorStop(0, 'rgba(255,255,255,0.04)'); grad.addColorStop(1, 'rgba(0,0,0,0.1)'); g.fillStyle = grad; g.fillRect(0, 0, w, h);
  g.fillStyle = accent; g.fillRect(0, 0, w, Math.max(4, h * 0.012));
  g.font = `600 ${Math.round(h * 0.06)}px ${FONT}`; g.fillStyle = '#e5edff'; g.textBaseline = 'top'; g.fillText(fit(g, title, w * 0.9), w * 0.04, h * 0.05);
  return h * 0.05 + h * 0.06 + h * 0.04;
}
function empty(g: CanvasRenderingContext2D, x: number, y: number, msg: string, size: number) { g.fillStyle = 'rgba(229,237,255,0.45)'; g.font = `400 ${size}px ${FONT}`; g.fillText(msg, x, y); }

/** Central Project Wall: six panels in one 2048×1024 texture. */
export function paintProjectWall(g: CanvasRenderingContext2D, W: number, H: number, wall: Wall | undefined, stats: { approvals: number; proposalFinal: number; proposalTotal: number }, ai: { ready: boolean; reason: string }) {
  g.fillStyle = '#05070d'; g.fillRect(0, 0, W, H);
  const cols = 3, rows = 2, gap = 10; const pw = (W - gap * (cols + 1)) / cols, ph = (H - gap * (rows + 1)) / rows;
  const panel = (i: number) => ({ x: gap + (i % cols) * (pw + gap), y: gap + Math.floor(i / cols) * (ph + gap) });
  const head = (i: number, title: string, accent: string) => { const { x, y } = panel(i); g.save(); g.translate(x, y); g.fillStyle = '#0c1424'; g.fillRect(0, 0, pw, ph); g.fillStyle = accent; g.fillRect(0, 0, pw, 5); g.font = `600 30px ${FONT}`; g.fillStyle = '#dbe6ff'; g.textBaseline = 'top'; g.fillText(title, 24, 20); g.restore(); return { x: x + 24, y: y + 70, w: pw - 48 }; };
  if (!wall) { g.fillStyle = '#9aa3b8'; g.font = `400 40px ${FONT}`; g.fillText('Loading project data…', 60, 80); return; }
  // 1 · progress
  { const p = head(0, 'Project progress', '#22c55e'); const pct = wall.progress.total ? wall.progress.done / wall.progress.total : 0;
    g.font = `700 110px ${FONT}`; g.fillStyle = '#ffffff'; g.fillText(`${Math.round(pct * 100)}%`, p.x, p.y);
    g.font = `400 26px ${FONT}`; g.fillStyle = '#9aa3b8'; g.fillText(`${wall.progress.done} of ${wall.progress.total} tasks done`, p.x, p.y + 125);
    rr(g, p.x, p.y + 170, p.w, 20, 10); g.fillStyle = 'rgba(255,255,255,0.1)'; g.fill(); rr(g, p.x, p.y + 170, Math.max(20, p.w * pct), 20, 10); g.fillStyle = '#22c55e'; g.fill();
    g.fillStyle = '#9aa3b8'; g.fillText(`Proposal final ${stats.proposalFinal}/${stats.proposalTotal} · approvals waiting ${stats.approvals}`, p.x, p.y + 215);
    g.fillStyle = ai.ready ? '#34d399' : '#fbbf24'; g.fillText(fit(g, ai.ready ? `AI online · ${ai.reason}` : 'AI provider unavailable', p.w), p.x, p.y + 255); }
  // 2 · milestones
  { const p = head(1, 'Milestones', '#a879ff'); let y = p.y;
    if (!wall.milestones.length) empty(g, p.x, y, 'No milestones yet — the team leader adds them in Project Intelligence.', 24);
    for (const m of wall.milestones.slice(0, 5)) { g.fillStyle = RISK_COLOR[m.risk] ?? '#6b7280'; g.beginPath(); g.arc(p.x + 9, y + 16, 9, 0, 7); g.fill(); g.font = `500 26px ${FONT}`; g.fillStyle = '#e5edff'; g.fillText(fit(g, m.title, p.w - 190), p.x + 30, y); g.fillStyle = '#9aa3b8'; g.font = `400 24px ${FONT}`; g.fillText(`${shortDate(m.due)} · ${m.done}/${m.open + m.done}`, p.x + p.w - 170, y + 2); y += 60; } }
  // 3 · critical risks
  { const p = head(2, 'Critical & high risks', '#ef4444'); let y = p.y;
    if (!wall.critical.length) empty(g, p.x, y, 'No high or critical risks right now.', 26);
    for (const c of wall.critical.slice(0, 4)) { rr(g, p.x, y, 130, 34, 8); g.fillStyle = RISK_COLOR[c.level]; g.fill(); g.font = `700 20px ${FONT}`; g.fillStyle = '#111'; g.fillText(c.level.toUpperCase(), p.x + 12, y + 7); g.font = `600 24px ${MONO}`; g.fillStyle = '#e5edff'; g.fillText(c.code, p.x + 148, y + 4); g.font = `400 22px ${FONT}`; g.fillStyle = '#c7d2fe'; g.fillText(fit(g, c.title, p.w), p.x, y + 40); g.fillStyle = '#9aa3b8'; g.fillText(fit(g, c.reason, p.w), p.x, y + 66); y += 102; } }
  // 4 · deadlines
  { const p = head(3, 'Upcoming deadlines', '#38bdf8'); let y = p.y;
    if (!wall.deadlines.length) empty(g, p.x, y, 'No open task has a due date.', 26);
    for (const d of wall.deadlines.slice(0, 6)) { g.font = `600 22px ${MONO}`; g.fillStyle = RISK_COLOR[d.risk] ?? '#9aa3b8'; g.fillText(shortDate(d.due), p.x, y); g.font = `400 24px ${FONT}`; g.fillStyle = '#e5edff'; g.fillText(fit(g, `${d.code} ${d.title}`, p.w - 260), p.x + 110, y); g.fillStyle = '#9aa3b8'; g.fillText(fit(g, d.owner, 140), p.x + p.w - 140, y); y += 50; } }
  // 5 · workload
  { const p = head(4, 'Workload (open tasks)', '#f4b400'); let y = p.y; const max = Math.max(1, ...wall.workload.map((x) => x.open));
    for (const m of wall.workload) { g.font = `500 24px ${FONT}`; g.fillStyle = '#e5edff'; g.fillText(fit(g, m.member, 140), p.x, y + 4); rr(g, p.x + 150, y + 6, p.w - 210, 24, 6); g.fillStyle = 'rgba(255,255,255,0.08)'; g.fill(); if (m.open) { rr(g, p.x + 150, y + 6, (p.w - 210) * (m.open / max), 24, 6); g.fillStyle = m.open >= 8 ? '#f97316' : '#f4b400'; g.fill(); } g.fillStyle = '#e5edff'; g.fillText(String(m.open), p.x + p.w - 40, y + 4); y += 56; } }
  // 6 · blocked
  { const p = head(5, 'Blocked tasks', '#f97316'); let y = p.y;
    if (!wall.blocked.length) empty(g, p.x, y, 'Nothing is blocked.', 26);
    for (const b of wall.blocked.slice(0, 4)) { g.font = `600 24px ${MONO}`; g.fillStyle = '#fdba74'; g.fillText(b.code, p.x, y); g.font = `400 24px ${FONT}`; g.fillStyle = '#e5edff'; g.fillText(fit(g, b.title, p.w - 170), p.x + 170, y); if (b.blocker) { g.fillStyle = '#9aa3b8'; g.font = `400 21px ${FONT}`; g.fillText(fit(g, `↳ ${b.blocker}`, p.w), p.x, y + 32); } y += 78; } }
}

/** Division wall board (planning board / partner board / finance dashboard / dev kanban / coordinator wall). */
export function paintBoard(g: CanvasRenderingContext2D, W: number, H: number, kind: string, wall: Wall | undefined, agent?: OfficeAgent) {
  const div = ({ product: 'PRODUCT', operations: 'OPERATIONS', finance: 'FINANCE', technical: 'TECHNICAL' } as Record<string, string>)[kind];
  const d = wall?.byDivision.find((x) => x.division === div);
  const titles: Record<string, string> = { product: 'Roadmap & planning board', operations: 'Partners & schedule', finance: 'Finance dashboard', technical: 'Dev board', coordinator: 'Team sync' };
  const accent: Record<string, string> = { product: '#7aa2ff', operations: '#2ec4b6', finance: '#a879ff', technical: '#f97316', coordinator: '#f472b6' };
  let y = frame(g, W, H, titles[kind] ?? kind, accent[kind] ?? '#7aa2ff', kind === 'product' ? '#f5f3ee' : '#0b1120');
  const light = kind === 'product';
  const text = light ? '#1f2937' : '#e5edff', sub = light ? '#6b7280' : '#9aa3b8';
  if (kind === 'coordinator') {
    if (!wall) return;
    for (const dv of wall.byDivision) { g.font = `600 ${H * 0.05}px ${FONT}`; g.fillStyle = text; g.fillText(dv.division[0] + dv.division.slice(1).toLowerCase(), W * 0.04, y); g.font = `400 ${H * 0.045}px ${FONT}`; g.fillStyle = dv.blocked ? '#f97316' : sub; g.fillText(`${dv.open} open · ${dv.done} done${dv.blocked ? ` · ${dv.blocked} blocked` : ''}`, W * 0.42, y + 2); y += H * 0.1; }
    return;
  }
  if (!d) { empty(g, W * 0.04, y, 'No data', H * 0.05); return; }
  const cols = kind === 'technical' || kind === 'product' ? ['pending', 'in_progress', 'blocked', 'done'] : null;
  if (cols) {
    const cw = (W * 0.92) / cols.length; const items = wall!.byDivision.find((x) => x.division === div)!;
    cols.forEach((c, i) => {
      const x = W * 0.04 + i * cw; g.font = `600 ${H * 0.042}px ${FONT}`; g.fillStyle = sub; g.fillText(c.replace('_', ' ').toUpperCase(), x, y);
      const list = items.next.filter((t) => t.status === c);
      const count = c === 'done' ? items.done : c === 'blocked' ? items.blocked : list.length;
      g.fillText(String(count), x + cw - H * 0.08, y);
      list.slice(0, 3).forEach((t, k) => { const yy = y + H * 0.07 + k * H * 0.2; rr(g, x, yy, cw - 14, H * 0.17, 8); g.fillStyle = light ? ['#fde68a', '#bfdbfe', '#fecaca', '#bbf7d0'][i] : 'rgba(255,255,255,0.07)'; g.fill(); g.font = `600 ${H * 0.036}px ${MONO}`; g.fillStyle = light ? '#374151' : accent[kind]; g.fillText(t.code, x + 10, yy + 8); g.font = `400 ${H * 0.036}px ${FONT}`; g.fillStyle = text; g.fillText(fit(g, t.title, cw - 34), x + 10, yy + 8 + H * 0.05); });
    });
    if (!items.next.length) empty(g, W * 0.04, y + H * 0.1, items.done ? 'All division tasks are done.' : 'No tasks in this division yet.', H * 0.045);
    return;
  }
  // list style (operations / finance)
  g.font = `700 ${H * 0.11}px ${FONT}`; g.fillStyle = text; g.fillText(String(d.open), W * 0.04, y); g.font = `400 ${H * 0.045}px ${FONT}`; g.fillStyle = sub; g.fillText('open tasks', W * 0.04, y + H * 0.13);
  g.font = `700 ${H * 0.11}px ${FONT}`; g.fillStyle = '#22c55e'; g.fillText(String(d.done), W * 0.32, y); g.font = `400 ${H * 0.045}px ${FONT}`; g.fillStyle = sub; g.fillText('done', W * 0.32, y + H * 0.13);
  g.font = `700 ${H * 0.11}px ${FONT}`; g.fillStyle = d.blocked ? '#f97316' : sub; g.fillText(String(d.blocked), W * 0.52, y); g.font = `400 ${H * 0.045}px ${FONT}`; g.fillStyle = sub; g.fillText('blocked', W * 0.52, y + H * 0.13);
  y += H * 0.22;
  if (!d.next.length) empty(g, W * 0.04, y, 'No open tasks.', H * 0.045);
  for (const t of d.next) { g.font = `500 ${H * 0.042}px ${MONO}`; g.fillStyle = sub; g.fillText(shortDate(t.due), W * 0.04, y); g.font = `400 ${H * 0.042}px ${FONT}`; g.fillStyle = text; g.fillText(fit(g, `${t.code} ${t.title}`, W * 0.7), W * 0.2, y); y += H * 0.075; }
  if (agent?.currentJob) { g.fillStyle = accent[kind]; g.font = `500 ${H * 0.04}px ${FONT}`; g.fillText(fit(g, `${agent.name} is working on JOB-${String(agent.currentJob.id).padStart(3, '0')}`, W * 0.9), W * 0.04, H * 0.92); }
}

/** Desk monitor: the agent's real job (editor style for technical, sheet style for finance, document style otherwise). */
export function paintMonitor(g: CanvasRenderingContext2D, W: number, H: number, kind: string, slot: number, agent: OfficeAgent | undefined, wall: Wall | undefined) {
  const job = agent?.currentJob; const working = agent && (agent.status === 'WORKING' || agent.status === 'RESEARCHING' || agent.status === 'MEETING');
  const bg = kind === 'technical' ? '#0d1117' : kind === 'finance' && slot === 1 ? '#f8fafc' : '#0f172a';
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  if (!agent || (!working && !job)) {
    // Lock screen when the agent has no job: nothing is pretended.
    const grad = g.createLinearGradient(0, 0, W, H); grad.addColorStop(0, '#111827'); grad.addColorStop(1, '#1e293b'); g.fillStyle = grad; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,0.55)'; g.font = `600 ${H * 0.12}px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText('PKM-PI', W / 2, H * 0.42);
    g.font = `400 ${H * 0.06}px ${FONT}`; g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillText(agent ? `${agent.name} · no active job` : 'idle', W / 2, H * 0.6); g.textAlign = 'left'; g.textBaseline = 'top';
    return;
  }
  g.textBaseline = 'top';
  const lines = wrap(g, job?.prompt ?? agent.statusDetail ?? '', W * 0.86, `400 ${H * 0.055}px ${FONT}`);
  if (kind === 'technical' && slot === 0) {
    g.fillStyle = '#161b22'; g.fillRect(0, 0, W, H * 0.09); g.fillStyle = '#8b949e'; g.font = `400 ${H * 0.05}px ${MONO}`; g.fillText(`job-${job?.id ?? 0}.md`, W * 0.03, H * 0.02);
    let y = H * 0.13; let n = 1;
    const code = [`// JOB-${String(job?.id ?? 0).padStart(3, '0')} · ${agent.status.toLowerCase()}`, ...wrap(g, job?.prompt ?? '', W * 0.8, `400 ${H * 0.05}px ${MONO}`).map((l) => `// ${l}`)];
    for (const l of code.slice(0, 11)) { g.fillStyle = '#484f58'; g.font = `400 ${H * 0.05}px ${MONO}`; g.fillText(String(n++).padStart(2, ' '), W * 0.02, y); g.fillStyle = l.startsWith('// JOB') ? '#79c0ff' : '#8b949e'; g.fillText(l, W * 0.1, y); y += H * 0.072; }
    return;
  }
  if (kind === 'finance' && slot === 1) {
    // Sheet of the finance division's real open tasks (no invented money figures).
    const d = wall?.byDivision.find((x) => x.division === 'FINANCE');
    g.fillStyle = '#e2e8f0'; g.fillRect(0, 0, W, H * 0.1); g.fillStyle = '#334155'; g.font = `600 ${H * 0.05}px ${FONT}`; g.fillText('Finance tasks', W * 0.03, H * 0.025);
    const cols = [0.03, 0.25, 0.75]; const y = H * 0.13;
    g.strokeStyle = '#cbd5e1'; for (let r = 0; r < 8; r++) { g.beginPath(); g.moveTo(0, y + r * H * 0.1); g.lineTo(W, y + r * H * 0.1); g.stroke(); }
    for (const c of cols.slice(1)) { g.beginPath(); g.moveTo(W * c - 6, y); g.lineTo(W * c - 6, H); g.stroke(); }
    g.font = `400 ${H * 0.05}px ${FONT}`;
    (d?.next ?? []).slice(0, 7).forEach((t, i) => { const yy = y + i * H * 0.1 + H * 0.025; g.fillStyle = '#0f172a'; g.fillText(t.code, W * cols[0], yy); g.fillText(fit(g, t.title, W * 0.48), W * cols[1], yy); g.fillStyle = '#64748b'; g.fillText(shortDate(t.due), W * cols[2], yy); });
    if (!d?.next.length) { g.fillStyle = '#64748b'; g.fillText('No open finance tasks.', W * 0.03, y + H * 0.03); }
    return;
  }
  // document / task view
  const accent = STATUS_ACCENT[agent.status] ?? '#7aa2ff';
  g.fillStyle = accent; g.fillRect(0, 0, W, H * 0.015);
  g.fillStyle = '#9aa3b8'; g.font = `500 ${H * 0.05}px ${FONT}`; g.fillText(`${agent.name} · ${agent.status.replace('_', ' ').toLowerCase()}${job?.kind ? ` · ${job.kind.toLowerCase()}` : ''}`, W * 0.05, H * 0.06);
  g.fillStyle = '#e5edff'; g.font = `600 ${H * 0.065}px ${FONT}`; g.fillText(`JOB-${String(job?.id ?? 0).padStart(3, '0')}`, W * 0.05, H * 0.16);
  g.font = `400 ${H * 0.055}px ${FONT}`; g.fillStyle = '#cbd5e1';
  lines.slice(0, slot === 0 ? 8 : 4).forEach((l, i) => g.fillText(l, W * 0.05, H * 0.28 + i * H * 0.08));
  if (slot > 0 && wall) { const d = wall.byDivision.find((x) => x.division === ({ product: 'PRODUCT', operations: 'OPERATIONS', finance: 'FINANCE', technical: 'TECHNICAL' } as any)[kind]); let y = H * 0.62; g.fillStyle = '#9aa3b8'; g.font = `500 ${H * 0.045}px ${FONT}`; g.fillText('Division queue', W * 0.05, y); y += H * 0.08; for (const t of (d?.next ?? []).slice(0, 3)) { g.fillStyle = '#e5edff'; g.fillText(fit(g, `${t.code} ${t.title}`, W * 0.9), W * 0.05, y); y += H * 0.07; } }
}
const STATUS_ACCENT: Record<string, string> = { WORKING: '#4f8cff', RESEARCHING: '#a879ff', MEETING: '#2ec4b6', WAITING_APPROVAL: '#f4b400', BLOCKED: '#ef4444', COMPLETED: '#22c55e' };

function wrap(g: CanvasRenderingContext2D, text: string, max: number, font: string) {
  g.font = font; const out: string[] = []; let line = '';
  for (const w of text.replace(/\s+/g, ' ').split(' ')) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > max && line) { out.push(line); line = w; } else line = t; }
  if (line) out.push(line);
  return out;
}

/** Meeting room screens. */
export function paintMeeting(g: CanvasRenderingContext2D, W: number, H: number, mode: 'present' | 'agenda', meetings: { title: string; topic: string; active: boolean; startAt: string; agentIds: string[] }[], names: Record<string, string>) {
  const active = meetings.find((m) => m.active);
  let y = frame(g, W, H, mode === 'present' ? (active ? 'Meeting in progress' : 'Main meeting room') : 'Agenda · next 24 h', '#2ec4b6');
  if (mode === 'present') {
    g.font = `700 ${H * 0.1}px ${FONT}`; g.fillStyle = '#fff'; g.fillText(fit(g, active?.title ?? 'No meeting right now', W * 0.9), W * 0.04, y + H * 0.05);
    g.font = `400 ${H * 0.055}px ${FONT}`; g.fillStyle = '#9aa3b8';
    wrap(g, active?.topic ?? 'Schedule one with /ops meeting add — agents walk here when it starts.', W * 0.9, `400 ${H * 0.055}px ${FONT}`).slice(0, 4).forEach((l, i) => g.fillText(l, W * 0.04, y + H * 0.22 + i * H * 0.075));
    if (active?.agentIds.length) { g.fillStyle = '#2ec4b6'; g.fillText(fit(g, 'Attending: ' + active.agentIds.map((a) => names[a] ?? a).join(', '), W * 0.9), W * 0.04, H * 0.86); }
    return;
  }
  if (!meetings.length) { empty(g, W * 0.05, y, 'No meetings scheduled.', H * 0.06); return; }
  for (const m of meetings.slice(0, 5)) { const t = new Date(m.startAt); g.font = `600 ${H * 0.055}px ${MONO}`; g.fillStyle = m.active ? '#2ec4b6' : '#9aa3b8'; g.fillText(t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), W * 0.05, y); g.font = `400 ${H * 0.055}px ${FONT}`; g.fillStyle = '#e5edff'; g.fillText(fit(g, m.title, W * 0.62), W * 0.3, y); y += H * 0.12; }
}

/** Flat label/branding sign. */
export function paintSign(g: CanvasRenderingContext2D, W: number, H: number, title: string, subtitle = '', dark = true) {
  g.fillStyle = dark ? 'rgba(0,0,0,0)' : '#f5f3ee'; g.clearRect(0, 0, W, H); if (!dark) g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle'; g.textAlign = 'left';
  g.font = `700 ${H * (subtitle ? 0.42 : 0.6)}px ${FONT}`; g.fillStyle = dark ? '#f1f5f9' : '#1f2937'; g.fillText(fit(g, title, W * 0.96), W * 0.02, subtitle ? H * 0.36 : H * 0.5);
  if (subtitle) { g.font = `400 ${H * 0.2}px ${FONT}`; g.fillStyle = dark ? 'rgba(241,245,249,0.6)' : '#6b7280'; g.fillText(fit(g, subtitle, W * 0.96), W * 0.02, H * 0.78); }
}
