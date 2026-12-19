/** Office floor plan, spots and walking graph. Pure data + functions (no three.js) so it can be unit tested. */
export type V2 = [number, number]; // [x, z]

export interface Room { id: string; name: string; x: [number, number]; z: [number, number]; floor: string; door: V2; description: string; ownerAgent?: string }

export const ROOMS: Room[] = [
  { id: 'product', name: 'Product Management', x: [-22, -13], z: [-15, -8], floor: '#2d3b66', door: [-17.5, -8], ownerAgent: 'product', description: 'Nara plans the roadmap and priorities with Fauzan.' },
  { id: 'coordinator', name: 'Project Coordinator', x: [-13, -4], z: [-15, -8], floor: '#5a2d48', door: [-8.5, -8], ownerAgent: 'coordinator', description: 'Lumi keeps every division in sync.' },
  { id: 'monitor', name: 'Central Monitoring Wall', x: [-4, 4], z: [-15, -8], floor: '#1f2a3a', door: [0, -8], description: 'Live project figures from the database.' },
  { id: 'finance', name: 'Finance', x: [4, 13], z: [-15, -8], floor: '#43306a', door: [8.5, -8], ownerAgent: 'finance', description: 'Sena checks the RAB and expenses with Dian.' },
  { id: 'technical', name: 'Technical', x: [13, 22], z: [-15, -8], floor: '#5c3a22', door: [17.5, -8], ownerAgent: 'technical', description: 'Bima manages the backlog with Fawwaz.' },
  { id: 'meeting', name: 'Main Meeting Room', x: [-22, -10], z: [-5, 3], floor: '#24405a', door: [-10, -1], description: 'Agents gather here for scheduled meetings.' },
  { id: 'collab', name: 'Collaborative Area', x: [-6, 6], z: [-5, 3], floor: '#2a3d3a', door: [0, 3], description: 'Discussion tables for quick syncs.' },
  { id: 'operations', name: 'Operations & Partnership', x: [10, 22], z: [-5, 3], floor: '#24503f', door: [10, -1], ownerAgent: 'operations', description: 'Raka handles partners, meetings and social content with Chantika.' },
  { id: 'lounge', name: 'Lounge', x: [-22, -10], z: [6, 15], floor: '#4a3a2c', door: [-10, 8], description: 'Sofas for a short break.' },
  { id: 'reception', name: 'Reception', x: [-5, 5], z: [8, 15], floor: '#33364d', door: [0, 8], description: 'Front desk of the PKM-PI headquarters.' },
  { id: 'coffee', name: 'Coffee Corner', x: [10, 22], z: [6, 15], floor: '#523a2a', door: [10, 8], description: 'Coffee machine and bar stools.' },
];

export const AGENT_ORDER = ['product', 'operations', 'finance', 'technical', 'coordinator'] as const;

const roomCenter = (id: string): V2 => { const r = ROOMS.find((x) => x.id === id)!; return [(r.x[0] + r.x[1]) / 2, (r.z[0] + r.z[1]) / 2]; };

/** Workstation of each agent: desk position, chair (sitting spot, facing +z towards camera), standing spot. */
export function workstation(agentId: string) {
  const [cx, cz] = roomCenter(agentId);
  // The agent sits behind the desk facing the door/camera (+z). To reach the chair it walks around the desk's right end.
  return { desk: [cx, cz + 0.6] as V2, chair: [cx, cz - 0.55] as V2, stand: [cx + 1.9, cz + 0.2] as V2, approach: [[cx + 1.9, cz + 2.4], [cx + 1.9, cz - 0.9], [cx + 0.6, cz - 1.0]] as V2[] };
}

/** Central Project Wall (monitoring room, back wall) and the two standing spots in front of it. */
export const PROJECT_WALL = { center: [0, -14.8] as V2, spots: { coordinator: [1.3, -11.6] as V2, product: [-1.3, -11.6] as V2, other: [0, -10.8] as V2 } };

export const MEETING_TABLE: V2 = roomCenter('meeting');
export const MEETING_SEATS: { p: V2; face: number }[] = [-2.1, -0.7, 0.7, 2.1].flatMap((dx) => [
  { p: [MEETING_TABLE[0] + dx, MEETING_TABLE[1] - 1.45] as V2, face: 0 },
  { p: [MEETING_TABLE[0] + dx, MEETING_TABLE[1] + 1.45] as V2, face: Math.PI },
]);
export const COFFEE_SPOTS: V2[] = [[13, 9.6], [15, 9.6], [17, 9.6], [19, 9.6], [14, 12.6]];
export const LOUNGE_SPOTS: { p: V2; face: number }[] = [
  { p: [-18, 9], face: 0 }, { p: [-16, 9], face: 0 }, { p: [-14, 9], face: 0 }, { p: [-18, 12.8], face: Math.PI }, { p: [-15, 12.8], face: Math.PI },
];
export const COLLAB_SPOTS: V2[] = [[-2.4, -1], [2.4, -1], [0, -3], [0, 1.2], [-3.5, 1.5]];
export const CHAT_PAIRS: [V2, V2][] = [[[-1.2, 0.2], [1.2, 0.2]], [[-3.2, -3], [-1.6, -3]], [[2, -3.2], [3.6, -3.2]]];

// ---------------- walking graph ----------------
const corridorZ = [-6.5, 4.5];
const corridorX = [-17.5, -8.5, 0, 8.5, 17.5];
export const NODES: Record<string, V2> = {};
for (const z of corridorZ) for (const x of corridorX) NODES[`c_${x}_${z}`] = [x, z];
for (const r of ROOMS) { NODES[`door_${r.id}`] = r.door; NODES[`in_${r.id}`] = roomCenter(r.id); }

const EDGES: [string, string][] = [];
for (const z of corridorZ) for (let i = 1; i < corridorX.length; i++) EDGES.push([`c_${corridorX[i - 1]}_${z}`, `c_${corridorX[i]}_${z}`]);
for (const x of [-8.5, 0, 8.5]) EDGES.push([`c_${x}_${corridorZ[0]}`, `c_${x}_${corridorZ[1]}`]);
for (const r of ROOMS) {
  EDGES.push([`door_${r.id}`, `in_${r.id}`]);
  // connect door to the nearest corridor node
  let best = '', bd = Infinity;
  for (const [k, p] of Object.entries(NODES)) if (k.startsWith('c_')) { const d = Math.hypot(p[0] - r.door[0], p[1] - r.door[1]); if (d < bd) { bd = d; best = k; } }
  EDGES.push([`door_${r.id}`, best]);
}
const ADJ: Record<string, string[]> = {};
for (const [a, b] of EDGES) { (ADJ[a] ??= []).push(b); (ADJ[b] ??= []).push(a); }

export function roomAt(p: V2): Room | undefined {
  return ROOMS.find((r) => p[0] >= r.x[0] - 0.01 && p[0] <= r.x[1] + 0.01 && p[1] >= r.z[0] - 0.01 && p[1] <= r.z[1] + 0.01);
}

function nearestNode(p: V2): string {
  const room = roomAt(p);
  if (room) return `in_${room.id}`;
  let best = '', bd = Infinity;
  for (const [k, q] of Object.entries(NODES)) if (k.startsWith('c_')) { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = k; } }
  return best;
}

/** Shortest route through doors and corridors (Dijkstra on a ~40-node graph). */
export function findPath(from: V2, to: V2): V2[] {
  const s = nearestNode(from), t = nearestNode(to);
  if (s === t) return [to];
  const dist: Record<string, number> = { [s]: 0 }; const prev: Record<string, string> = {}; const done = new Set<string>();
  while (true) {
    let u = ''; let best = Infinity;
    for (const [k, d] of Object.entries(dist)) if (!done.has(k) && d < best) { best = d; u = k; }
    if (!u || u === t) break;
    done.add(u);
    for (const v of ADJ[u] ?? []) {
      const nd = dist[u] + Math.hypot(NODES[u][0] - NODES[v][0], NODES[u][1] - NODES[v][1]);
      if (nd < (dist[v] ?? Infinity)) { dist[v] = nd; prev[v] = u; }
    }
  }
  if (dist[t] === undefined) return [to];
  const chain: string[] = []; for (let k: string | undefined = t; k && k !== s; k = prev[k]) chain.unshift(k);
  // drop the room-centre nodes at both ends (we walk straight to the real spot inside the room)
  const pts = chain.filter((k, i) => !(k.startsWith('in_') && i === chain.length - 1)).map((k) => NODES[k]);
  return [...pts, to];
}
