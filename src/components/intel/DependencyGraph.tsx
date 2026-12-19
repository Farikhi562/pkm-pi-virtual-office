import { taskCode } from '@/lib/util';

const COLOR: Record<string, string> = { none: '#334155', low: '#2563eb', moderate: '#d97706', high: '#ea580c', critical: '#dc2626' };

/** Server-rendered dependency graph: columns = dependency depth, arrows = "depends on". */
export function DependencyGraph({ tasks, riskOf, chain }: { tasks: { id: number; title: string; status: string; dependsOn: number[] }[]; riskOf: (id: number) => { level: string }; chain: number[] }) {
  const involved = tasks.filter((t) => t.dependsOn.length || tasks.some((x) => x.dependsOn.includes(t.id)));
  if (!involved.length) return <p className="text-sm text-white/45">No dependencies recorded yet. The team leader can add them below — the system never invents dependencies.</p>;
  const byId = new Map(involved.map((t) => [t.id, t]));
  const depth = new Map<number, number>();
  const d = (id: number, guard = new Set<number>()): number => {
    if (depth.has(id)) return depth.get(id)!;
    if (guard.has(id)) return 0; guard.add(id);
    const v = Math.max(0, ...(byId.get(id)?.dependsOn ?? []).filter((x) => byId.has(x)).map((x) => d(x, guard) + 1));
    depth.set(id, v); return v;
  };
  involved.forEach((t) => d(t.id));
  const cols = new Map<number, number[]>();
  involved.forEach((t) => cols.set(depth.get(t.id)!, [...(cols.get(depth.get(t.id)!) ?? []), t.id]));
  const W = 210, H = 64, GX = 70, GY = 22;
  const pos = new Map<number, { x: number; y: number }>();
  [...cols.entries()].forEach(([c, ids]) => ids.forEach((id, i) => pos.set(id, { x: 10 + c * (W + GX), y: 10 + i * (H + GY) })));
  const width = 20 + (Math.max(...cols.keys()) + 1) * (W + GX);
  const height = 20 + Math.max(...[...cols.values()].map((v) => v.length)) * (H + GY);
  const inChain = new Set(chain);
  return (
    <div className="overflow-x-auto">
      <svg width={width} height={height} className="min-w-full">
        <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#94a3b8" /></marker></defs>
        {involved.flatMap((t) => t.dependsOn.filter((x) => pos.has(x)).map((dep) => {
          const a = pos.get(dep)!, b = pos.get(t.id)!;
          const hot = inChain.has(dep) && inChain.has(t.id);
          return <path key={`${dep}-${t.id}`} d={`M${a.x + W},${a.y + H / 2} C${a.x + W + GX / 2},${a.y + H / 2} ${b.x - GX / 2},${b.y + H / 2} ${b.x},${b.y + H / 2}`} stroke={hot ? '#f87171' : '#94a3b8'} strokeWidth={hot ? 2.5 : 1.5} fill="none" markerEnd="url(#arr)" />;
        }))}
        {involved.map((t) => {
          const p = pos.get(t.id)!; const r = riskOf(t.id).level;
          return (
            <g key={t.id} transform={`translate(${p.x},${p.y})`}>
              <rect width={W} height={H} rx={10} fill="#111827" stroke={COLOR[r]} strokeWidth={inChain.has(t.id) ? 3 : 2} opacity={t.status === 'done' ? 0.5 : 1} />
              <text x={10} y={20} fill="#93c5fd" fontSize={11} fontFamily="monospace">{taskCode(t.id)} · {t.status}</text>
              <text x={10} y={38} fill="#e5e7eb" fontSize={12}>{t.title.length > 28 ? t.title.slice(0, 27) + '…' : t.title}</text>
              <text x={10} y={55} fill={COLOR[r]} fontSize={11}>{r === 'none' ? (t.status === 'done' ? 'done' : 'no risk') : `${r} risk`}</text>
            </g>
          );
        })}
      </svg>
      {chain.length > 1 && <p className="mt-2 text-xs text-rose-300">Critical chain (longest unfinished dependency path): {chain.map(taskCode).join(' → ')}</p>}
    </div>
  );
}
