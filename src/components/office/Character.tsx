'use client';
import type React from 'react';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { chooseIdle, planForStatus, seededRng, type Activity, type BusinessStatus, type Plan } from '@/lib/office/behavior';
import { findPath, workstation, AGENT_ORDER, type V2 } from '@/lib/office/layout';

export interface OfficeAgent {
  id: string; name: string; role: string; status: BusinessStatus; statusDetail: string;
  appearance: Record<string, string>; currentJob: { id: number; prompt: string; kind?: string } | null;
  queued: number; waitingProvider: number; pendingApprovals: number;
}
export type Quality = 'high' | 'balanced' | 'performance';

export const STATUS_COLOR: Record<string, string> = {
  IDLE: '#9aa3b8', WORKING: '#4f8cff', RESEARCHING: '#a879ff', MEETING: '#2ec4b6', WAITING_APPROVAL: '#f4b400', BLOCKED: '#ef4444', COMPLETED: '#22c55e',
};

/** Shared between characters so two idle agents can meet for a chat. */
export interface IdleHub { idle: Map<string, (pair: number, side: 0 | 1) => void>; pairs: number; pos?: Map<string, V2>; active?: Set<string> }

// Per-agent human look (procedural, no external assets).
const LOOK: Record<string, { hair: 'bob' | 'short' | 'ponytail' | 'curly' | 'bun'; top: 'blazer' | 'polo' | 'cardigan' | 'hoodie' | 'vest'; pants: string; shoes: string; shirt: string; glasses?: boolean; headset?: boolean; badge?: boolean; headphones?: boolean; female: boolean }> = {
  product: { hair: 'bob', top: 'blazer', pants: '#3a3f4b', shoes: '#1d1d22', shirt: '#f3f1ec', headset: true, female: true },
  operations: { hair: 'short', top: 'polo', pants: '#8a7a5c', shoes: '#4a3424', shirt: '#2f9e72', badge: true, female: false },
  finance: { hair: 'ponytail', top: 'cardigan', pants: '#26262d', shoes: '#141418', shirt: '#f5f2ea', glasses: true, female: true },
  technical: { hair: 'curly', top: 'hoodie', pants: '#33476b', shoes: '#e8e8ea', shirt: '#e0703a', headphones: true, female: false },
  coordinator: { hair: 'bun', top: 'vest', pants: '#2a2d36', shoes: '#2a1d16', shirt: '#f7f7f5', badge: true, female: true },
};

const WALK_SPEED = 1.9; // m/s

export function Character({ agent, selected, onSelect, hub, quality = 'balanced' }: { agent: OfficeAgent; selected: boolean; onSelect: (id: string) => void; hub: IdleHub; quality?: Quality }) {
  const root = useRef<THREE.Group>(null!);
  const pelvis = useRef<THREE.Group>(null!), chest = useRef<THREE.Group>(null!), head = useRef<THREE.Group>(null!);
  const sh0 = useRef<THREE.Group>(null!), sh1 = useRef<THREE.Group>(null!);
  const el0 = useRef<THREE.Group>(null!), el1 = useRef<THREE.Group>(null!);
  const wr0 = useRef<THREE.Group>(null!), wr1 = useRef<THREE.Group>(null!);
  const hp0 = useRef<THREE.Group>(null!), hp1 = useRef<THREE.Group>(null!);
  const kn0 = useRef<THREE.Group>(null!), kn1 = useRef<THREE.Group>(null!);
  const label = useRef<HTMLDivElement>(null);
  const detail = useRef<THREE.Group>(null!);
  const lodDist = quality === 'high' ? 34 : quality === 'balanced' ? 24 : 15;
  const frameN = useRef(0);
  const cup = useRef<THREE.Group>(null!), phone = useRef<THREE.Group>(null!), doc = useRef<THREE.Group>(null!);
  const sh = [sh0, sh1], el = [el0, el1], wr = [wr0, wr1], hip = [hp0, hp1], kn = [kn0, kn1];
  const ap = agent.appearance;
  const look = LOOK[agent.id] ?? LOOK.operations;
  const index = Math.max(0, AGENT_ORDER.indexOf(agent.id as any));
  const rng = useMemo(() => seededRng(1234 + index * 977), [index]);
  const seg = quality === 'performance' ? 10 : 18;
  const shadows = quality !== 'performance';

  const start = workstation(agent.id).stand;
  const st = useRef({ pos: [start[0], start[1]] as V2, path: [] as V2[], plan: null as Plan | null, actT: 0, face: 0, speed: 0, phase: 0, lastStatus: null as string | null, prevIdle: undefined as Activity | undefined, exit: [] as V2[], greetT: 0 });

  const applyPlan = (plan: Plan) => {
    const s = st.current;
    const exit = s.exit; s.exit = [];
    const firstGoal = plan.via?.[0] ?? plan.target;
    const from = exit.length ? exit[exit.length - 1] : s.pos;
    const route = [...exit, ...findPath(from, firstGoal)];
    if (plan.via?.length) route.push(...plan.via.slice(1), plan.target);
    s.plan = plan; s.path = route; s.actT = 0;
    // Leaving a desk or table later reverses the way in, so nobody walks through furniture.
    if (plan.via?.length) s.exit = [...plan.via].reverse();
    if (plan.activity === 'chat') s.greetT = 1.6;
  };
  const nextIdle = (chat?: { pair: number; side: 0 | 1 }) => {
    const s = st.current;
    const plan = chooseIdle(agent.id, rng, { previous: s.prevIdle, chatPartnerSlot: chat ?? null });
    s.prevIdle = plan.activity; applyPlan(plan);
  };

  // React to the real business status (and job kind) from the server.
  const statusKey = `${agent.status}:${agent.currentJob?.kind ?? ''}`;
  useEffect(() => {
    const s = st.current;
    if (s.lastStatus === statusKey) return;
    s.lastStatus = statusKey;
    const plan = planForStatus(agent.id, agent.status, agent.currentJob?.kind);
    if (plan) { hub.idle.delete(agent.id); applyPlan(plan); }
    else { hub.idle.set(agent.id, (pair, side) => nextIdle({ pair, side })); nextIdle(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusKey]);
  useEffect(() => () => { hub.idle.delete(agent.id); }, [agent.id, hub]);

  useFrame((state, dtRaw) => {
    const s = st.current; const dt = Math.min(dtRaw, 0.05); const t = state.clock.elapsedTime + index * 1.7;
    let moving = false;
    if (s.path.length) {
      const [tx, tz] = s.path[0];
      const dx = tx - s.pos[0], dz = tz - s.pos[1]; const d = Math.hypot(dx, dz);
      let remaining = d; let prev: V2 = [tx, tz];
      for (const p of s.path.slice(1)) { remaining += Math.hypot(p[0] - prev[0], p[1] - prev[1]); prev = p; }
      const want = Math.min(WALK_SPEED, 0.45 + remaining * 1.5);   // accelerate, then slow down near the goal
      s.speed += (want - s.speed) * Math.min(1, dt * 4);
      if (d < 0.06) { s.path.shift(); if (!s.path.length) s.actT = 0; }
      else {
        const step = Math.min(d, s.speed * dt);
        s.pos = [s.pos[0] + (dx / d) * step, s.pos[1] + (dz / d) * step];
        s.face = lerpAngle(s.face, Math.atan2(dx, dz), 1 - Math.exp(-dt * 8));
        moving = true;
      }
    } else {
      s.speed += (0 - s.speed) * Math.min(1, dt * 6);
      if (s.plan) {
        s.face = lerpAngle(s.face, s.plan.face, 1 - Math.exp(-dt * 5));
        s.actT += dt;
        if (s.plan.duration && s.actT > s.plan.duration) {
          if (agent.status === 'IDLE') {
            const others = [...hub.idle.keys()].filter((k) => k !== agent.id);
            if (others.length && rng() < 0.25) { const other = others[Math.floor(rng() * others.length)]; const pair = hub.pairs++ % 3; nextIdle({ pair, side: 0 }); hub.idle.get(other)?.(pair, 1); }
            else nextIdle();
          } else s.plan = { ...s.plan, activity: 'stand', duration: null };
        }
      }
    }
    root.current.position.set(s.pos[0], 0, s.pos[1]);
    hub.pos?.set(agent.id, s.pos);
    if (moving || s.path.length) hub.active?.add(agent.id); else hub.active?.delete(agent.id);
    const camDist = state.camera.position.distanceTo(root.current.position);
    if (detail.current) detail.current.visible = camDist < lodDist;
    // Distant, stationary characters update their pose every other rendered frame.
    if (!moving && camDist > lodDist && (frameN.current++ & 1)) return;
    if (label.current) { const near = camDist < 3.2; const v = near ? '0' : '1'; if (label.current.style.opacity !== v) label.current.style.opacity = v; }
    root.current.rotation.y = s.face;

    const act: Activity = moving ? 'walk' : (s.plan?.activity ?? 'stand');
    const P = pose(act, t, s, moving, dt);
    const k = 1 - Math.exp(-dt * (moving ? 14 : 7));
    const L = (o: THREE.Object3D, x: number, y = 0, z = 0) => { o.rotation.x += (x - o.rotation.x) * k; o.rotation.y += (y - o.rotation.y) * k; o.rotation.z += (z - o.rotation.z) * k; };
    pelvis.current.position.y += (P.hipY - pelvis.current.position.y) * k;
    pelvis.current.position.x += (P.sway - pelvis.current.position.x) * k;
    L(pelvis.current, 0, P.pelvisYaw, 0);
    L(chest.current, P.lean, P.chestYaw, P.chestRoll);
    L(head.current, P.headX, P.headY, P.headZ);
    for (const i of [0, 1]) {
      const a = P.arms[i], l = P.legs[i];
      L(sh[i].current, a[0], a[1], a[2]); L(el[i].current, a[3]); L(wr[i].current, a[4] ?? 0);
      L(hip[i].current, l[0], 0, l[2] ?? 0); L(kn[i].current, l[1]);
    }
    cup.current.visible = act === 'drink';
    phone.current.visible = act === 'phone';
    doc.current.visible = act === 'read' || act === 'sit_research' || act === 'present';
  });

  const color = STATUS_COLOR[agent.status] ?? '#999';
  const skin = ap.skin ?? '#d9a77f';
  const topColor = ap.outfit ?? '#556';
  const sleeve = look.top === 'vest' ? look.shirt : topColor;
  const mat = (c: string, rough = 0.7, metal = 0) => <meshStandardMaterial color={c} roughness={rough} metalness={metal} />;
  const bubble = agent.status === 'IDLE' ? (agent.waitingProvider ? 'AI provider unavailable — request saved' : '') : agent.status === 'COMPLETED' ? 'Done ✓' : agent.statusDetail;

  return (
    <group ref={root} onClick={(e) => { e.stopPropagation(); onSelect(agent.id); }} onPointerOver={() => (document.body.style.cursor = 'pointer')} onPointerOut={() => (document.body.style.cursor = '')}>
      {selected && <mesh rotation-x={-Math.PI / 2} position-y={0.015}><ringGeometry args={[0.42, 0.5, 48]} /><meshBasicMaterial color={color} transparent opacity={0.9} /></mesh>}
      <mesh rotation-x={-Math.PI / 2} position-y={0.01}><circleGeometry args={[0.32, 24]} /><meshBasicMaterial color="black" transparent opacity={0.22} depthWrite={false} /></mesh>
      <group ref={pelvis} position-y={0.92}>
        <RoundedBox args={[0.34, 0.2, 0.21]} radius={0.07} smoothness={3} castShadow={shadows}>{mat(look.pants, 0.85)}</RoundedBox>
        {[0, 1].map((i) => (
          <group key={i} ref={hip[i]} position={[i ? 0.095 : -0.095, -0.06, 0]}>
            <mesh position-y={-0.19} castShadow={shadows}><capsuleGeometry args={[0.072, 0.27, 4, seg]} />{mat(look.pants, 0.85)}</mesh>
            <group ref={kn[i]} position-y={-0.4}>
              <mesh position-y={-0.19} castShadow={shadows}><capsuleGeometry args={[0.058, 0.3, 4, seg]} />{mat(look.pants, 0.85)}</mesh>
              <group position-y={-0.41}>
                <RoundedBox args={[0.1, 0.075, 0.25]} radius={0.03} position={[0, -0.005, 0.05]} castShadow={shadows}>{mat(look.shoes, 0.45, 0.1)}</RoundedBox>
              </group>
            </group>
          </group>
        ))}
        <group ref={chest} position-y={0.08}>
          <mesh position-y={0.12} castShadow={shadows}><capsuleGeometry args={[0.14, 0.1, 4, seg]} />{mat(topColor, 0.8)}</mesh>
          <RoundedBox args={[0.4, 0.34, 0.22]} radius={0.09} smoothness={3} position-y={0.34} castShadow={shadows}>{mat(topColor, look.top === 'blazer' ? 0.55 : 0.8)}</RoundedBox>
          <Clothing top={look.top} accent={ap.accent ?? '#fff'} shirt={look.shirt} color={topColor} badge={look.badge} />
          <mesh position-y={0.55}><cylinderGeometry args={[0.048, 0.055, 0.1, 12]} />{mat(skin, 0.6)}</mesh>
          <group ref={head} position-y={0.6}>
            <Head detailRef={detail} skin={skin} hairColor={ap.hair ?? '#2b1d14'} hair={look.hair} female={look.female} glasses={look.glasses} headset={look.headset} headphones={look.headphones} seg={seg} />
          </group>
          {[0, 1].map((i) => (
            <group key={i} ref={sh[i]} position={[i ? 0.225 : -0.225, 0.46, 0]}>
              <mesh position-y={-0.13} castShadow={shadows}><capsuleGeometry args={[0.05, 0.19, 4, seg]} />{mat(sleeve, 0.75)}</mesh>
              <group ref={el[i]} position-y={-0.28}>
                <mesh position-y={-0.11} castShadow={shadows}><capsuleGeometry args={[0.043, 0.17, 4, seg]} />{mat(look.top === 'polo' || look.top === 'vest' ? skin : sleeve, 0.7)}</mesh>
                <group ref={wr[i]} position-y={-0.25}>
                  <RoundedBox args={[0.065, 0.085, 0.035]} radius={0.015} position-y={-0.03}>{mat(skin, 0.6)}</RoundedBox>
                  <mesh position={[i ? -0.032 : 0.032, -0.01, 0.015]} rotation-z={i ? 0.5 : -0.5}><capsuleGeometry args={[0.012, 0.035, 2, 6]} />{mat(skin, 0.6)}</mesh>
                  {i === 1 && <group ref={cup} position={[0, -0.06, 0.05]} visible={false}><mesh><cylinderGeometry args={[0.04, 0.034, 0.1, 16]} /><meshStandardMaterial color="#f3ede3" roughness={0.3} /></mesh><mesh position={[0.045, 0, 0]} rotation-z={Math.PI / 2}><torusGeometry args={[0.022, 0.007, 6, 12]} /><meshStandardMaterial color="#f3ede3" /></mesh></group>}
                  {i === 1 && <group ref={phone} position={[-0.03, -0.07, 0.04]} rotation-x={-0.4} visible={false}><RoundedBox args={[0.075, 0.15, 0.01]} radius={0.004}><meshStandardMaterial color="#111" roughness={0.2} metalness={0.5} /></RoundedBox><mesh position-z={0.006}><planeGeometry args={[0.065, 0.135]} /><meshStandardMaterial color="#5aa0ff" emissive="#3a7fd8" emissiveIntensity={0.8} /></mesh></group>}
                  {i === 0 && <group ref={doc} position={[0.09, -0.07, 0.06]} rotation={[-0.5, 0, 0]} visible={false}><RoundedBox args={[0.22, 0.3, 0.012]} radius={0.004}><meshStandardMaterial color={agent.id === 'coordinator' ? '#2b2f3a' : '#f4f4f0'} roughness={0.6} /></RoundedBox></group>}
                </group>
              </group>
            </group>
          ))}
        </group>
      </group>
      <Html position={[0, 2.1, 0]} center distanceFactor={9} zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div ref={label} className="flex flex-col items-center gap-1 whitespace-nowrap transition-opacity duration-300">
          {bubble && <div className="max-w-[230px] truncate rounded-lg bg-black/75 px-2 py-1 text-[11px] text-white shadow" style={{ borderLeft: `3px solid ${color}` }}>{agent.status === 'WAITING_APPROVAL' ? '⏳ ' : agent.status === 'BLOCKED' ? '⚠ ' : ''}{bubble}</div>}
          <div className="flex items-center gap-1.5 rounded-full bg-[#0f1220]/85 px-2 py-0.5 text-[11px] text-white ring-1 ring-white/10">
            <span className="h-2 w-2 rounded-full" style={{ background: color, boxShadow: `0 0 6px ${color}` }} />{agent.name}<span className="text-white/50">· {agent.role.replace(' Agent', '')}</span>
          </div>
        </div>
      </Html>
      {(agent.status === 'WAITING_APPROVAL' || agent.status === 'BLOCKED') && <mesh position={[0, 2.5, 0]}><octahedronGeometry args={[0.12]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.5} /></mesh>}
    </group>
  );
}

// ---------------- pose library ----------------
type Arm = [number, number, number, number, number?]; // shoulder x,y,z · elbow x · wrist x
type Leg = [number, number, number?];                   // hip x · knee x · hip z
interface Pose { hipY: number; sway: number; pelvisYaw: number; lean: number; chestYaw: number; chestRoll: number; headX: number; headY: number; headZ: number; arms: [Arm, Arm]; legs: [Leg, Leg] }

function pose(act: Activity, t: number, s: { speed: number; phase: number; greetT: number }, moving: boolean, dt: number): Pose {
  const sitY = 0.5;
  const base: Pose = { hipY: 0.92, sway: 0, pelvisYaw: 0, lean: 0, chestYaw: 0, chestRoll: 0, headX: 0, headY: 0, headZ: 0, arms: [[0.05, 0, 0.08, -0.15], [0.05, 0, -0.08, -0.15]], legs: [[0, 0.05], [0, 0.05]] };
  const breath = Math.sin(t * 1.6) * 0.012;
  const lookAround = Math.sin(t * 0.37) * 0.35 + Math.sin(t * 0.11) * 0.2;
  const sitLegs: [Leg, Leg] = [[-1.5, 1.5, 0.04], [-1.5, 1.45, -0.04]];
  if (moving || act === 'walk') {
    const amp = Math.min(1, s.speed / 1.6);
    s.phase += s.speed * dt * 5.2; // cadence follows speed
    const p = s.phase;
    const leg = (o: number): Leg => [-0.5 * amp * Math.sin(p + o), 0.12 + 0.75 * amp * Math.max(0, Math.sin(p + o + 1.4)), 0];
    return { ...base, hipY: 0.92 - 0.025 * amp + 0.025 * amp * Math.abs(Math.cos(p)), sway: 0.018 * amp * Math.sin(p), pelvisYaw: 0.1 * amp * Math.sin(p), chestYaw: -0.14 * amp * Math.sin(p), lean: 0.05 * amp,
      headY: 0.06 * amp * Math.sin(p), arms: [[0.4 * amp * Math.sin(p), 0, 0.1, -0.25 - 0.2 * amp * Math.max(0, Math.sin(p))], [-0.4 * amp * Math.sin(p), 0, -0.1, -0.25 - 0.2 * amp * Math.max(0, -Math.sin(p))]], legs: [leg(0), leg(Math.PI)] };
  }
  switch (act) {
    case 'sit_work': {
      const mouse = Math.sin(t * 0.21) > 0.7;
      const tap = (o: number) => Math.sin(t * 17 + o) * 0.05;
      return { ...base, hipY: sitY, lean: 0.12 + breath, headX: 0.22 + Math.sin(t * 0.5) * 0.03, headY: mouse ? -0.2 : Math.sin(t * 0.3) * 0.08, legs: sitLegs,
        arms: [[-0.75, 0, 0.12, -0.95 + tap(0), 0.2], mouse ? [-0.6, 0, -0.35, -0.8, 0.1] : [-0.75, 0, -0.12, -0.95 + tap(1.3), 0.2]] };
    }
    case 'sit_research': {
      const chin = Math.sin(t * 0.25) > 0.4;
      return { ...base, hipY: sitY, lean: 0.06, headX: 0.32, headY: Math.sin(t * 0.4) * 0.15, legs: sitLegs, arms: [[-0.9, 0.2, 0.25, -1.0], chin ? [-0.5, 0, -0.35, -2.3] : [-0.6, 0, -0.1, -0.9]] };
    }
    case 'meet_sit': {
      const speaking = Math.sin(t * 0.7) > 0.55;
      return { ...base, hipY: sitY, lean: 0.08, headY: Math.sin(t * 0.33) * 0.6, headX: 0.05, legs: sitLegs,
        arms: [[-0.65, 0, 0.15, -0.9], speaking ? [-0.95 + Math.sin(t * 6) * 0.15, 0, -0.25, -1.1 + Math.sin(t * 5) * 0.2] : [-0.65, 0, -0.15, -0.9]] };
    }
    case 'sit_relax': return { ...base, hipY: sitY + 0.02, lean: -0.22, headX: -0.05, headY: lookAround, legs: [[-1.35, 1.2, 0.12], [-1.4, 1.3, -0.1]], arms: [[-0.25, 0, 0.35, -0.6], [-0.25, 0, -0.35, -0.6]] };
    case 'drink': { const sip = Math.max(0, Math.sin(t * 0.8)) ** 2; return { ...base, headX: -0.18 * sip, sway: 0.02 * Math.sin(t * 0.5), arms: [[0.05, 0, 0.1, -0.2], [-0.45 - 0.55 * sip, 0, -0.15 - 0.15 * sip, -1.6 - 0.5 * sip]], legs: [[0, 0.05], [0.04, 0.18]] }; }
    case 'phone': return { ...base, headX: 0.42, sway: 0.025 * Math.sin(t * 0.4), arms: [[-0.4, 0, 0.32, -1.35, 0.1], [-0.45, 0, -0.32, -1.4, 0.1]], legs: [[0.02, 0.15], [0, 0.05]] };
    case 'think': return { ...base, headX: 0.1, headZ: 0.12, headY: Math.sin(t * 0.3) * 0.2, arms: [[-0.6, 0, 0.55, -1.6], [-0.55, 0, -0.32, -2.35]], legs: [[0, 0.05], [0.05, 0.2]] };
    case 'stretch': return { ...base, lean: -0.12, headX: -0.25, arms: [[-2.95 + Math.sin(t * 1.5) * 0.08, 0, 0.2, -0.2], [-2.95 + Math.sin(t * 1.5) * 0.08, 0, -0.2, -0.2]] };
    case 'read': return { ...base, headX: 0.45, arms: [[-0.85, 0, 0.3, -1.0], [-0.8, 0, -0.3, -1.05]], legs: [[0, 0.05], [0.04, 0.16]] };
    case 'present': { const point = Math.sin(t * 0.6) > 0.2; return { ...base, headX: -0.1, headY: point ? 0.25 : -0.1, arms: [[-0.8, 0, 0.3, -1.1], point ? [-1.45, 0, -0.25 + Math.sin(t * 0.9) * 0.15, -0.15] : [0.05, 0, -0.1, -0.2]] }; }
    case 'chat': {
      if (s.greetT > 0) { s.greetT -= dt; return { ...base, headX: -0.05, arms: [[0.05, 0, 0.1, -0.15], [-2.7, 0, -0.3 + Math.sin(t * 10) * 0.25, -0.5]] }; }
      const g = Math.sin(t * 1.8) > 0.3;
      return { ...base, sway: 0.02 * Math.sin(t * 0.6), headX: Math.sin(t * 2.5) * 0.06, arms: [[0.05, 0, 0.1, -0.3], g ? [-0.7 + Math.sin(t * 5) * 0.15, 0, -0.2, -1.2] : [0.05, 0, -0.1, -0.3]] };
    }
    case 'wait': return { ...base, headY: lookAround, sway: 0.02 * Math.sin(t * 0.5), arms: [[-0.55, 0, 0.5, -1.75], [-0.55, 0, -0.5, -1.75]] };
    case 'blocked': return { ...base, headX: 0.38, lean: 0.06, arms: [[0.15, 0, 0.75, -1.3], [0.15, 0, -0.75, -1.3]] };
    case 'cheer': { const j = Math.abs(Math.sin(t * 6)); return { ...base, hipY: 0.92 + j * 0.12, headX: -0.2, arms: [[-2.8, 0, 0.35, -0.3], [-2.8, 0, -0.35, -0.3]], legs: [[-0.2 * j, 0.4 * j], [-0.2 * j, 0.4 * j]] }; }
    default: { const shift = Math.sin(t * 0.25) > 0; return { ...base, sway: shift ? 0.025 : -0.025, headY: lookAround * 0.7, lean: breath, legs: shift ? [[0, 0.04], [0.05, 0.2]] : [[0.05, 0.2], [0, 0.04]] }; }
  }
}

// ---------------- body parts ----------------
function Head({ detailRef, skin, hairColor, hair, female, glasses, headset, headphones, seg }: { detailRef: React.Ref<THREE.Group>; skin: string; hairColor: string; hair: string; female: boolean; glasses?: boolean; headset?: boolean; headphones?: boolean; seg: number }) {
  const hm = <meshStandardMaterial color={hairColor} roughness={0.85} />;
  return (
    <group>
      <mesh position-y={0.13} scale={[0.9, 1.08, 0.98]} castShadow><sphereGeometry args={[0.115, seg + 6, seg + 6]} /><meshStandardMaterial color={skin} roughness={0.55} /></mesh>
      <mesh position={[0, 0.05, 0.03]} scale={[0.85, 0.7, 0.9]}><sphereGeometry args={[0.095, seg, seg]} /><meshStandardMaterial color={skin} roughness={0.55} /></mesh>
      <group ref={detailRef}>
      {[-1, 1].map((x) => <mesh key={x} position={[x * 0.104, 0.12, -0.005]} scale={[0.4, 0.75, 0.55]}><sphereGeometry args={[0.04, 10, 10]} /><meshStandardMaterial color={skin} roughness={0.6} /></mesh>)}
      {[-1, 1].map((x) => (
        <group key={x} position={[x * 0.04, 0.145, 0.098]}>
          <mesh scale={[1.25, 0.8, 0.5]}><sphereGeometry args={[0.017, 12, 12]} /><meshStandardMaterial color="#f7f5f2" roughness={0.3} /></mesh>
          <mesh position-z={0.007}><sphereGeometry args={[0.0095, 10, 10]} /><meshStandardMaterial color="#3a2618" roughness={0.2} /></mesh>
          <mesh position={[0, 0.03, -0.002]} rotation-z={x * -0.12}><boxGeometry args={[0.04, 0.007, 0.01]} /><meshStandardMaterial color={hairColor} /></mesh>
        </group>
      ))}
      <mesh position={[0, 0.115, 0.112]} rotation-x={0.25}><coneGeometry args={[0.014, 0.045, 8]} /><meshStandardMaterial color={skin} roughness={0.55} /></mesh>
      <mesh position={[0, 0.07, 0.1]} rotation-x={Math.PI / 2} scale={[1, 1, 0.6]}><torusGeometry args={[0.018, 0.0055, 6, 14, Math.PI]} /><meshStandardMaterial color={female ? '#b5555a' : '#8a5048'} roughness={0.5} /></mesh>
      </group>
      <mesh position={[0, 0.17, -0.01]} scale={[0.96, 0.9, 1.02]}><sphereGeometry args={[0.122, seg + 4, seg, 0, Math.PI * 2, 0, Math.PI * 0.52]} />{hm}</mesh>
      {hair === 'bob' && <mesh position={[0, 0.08, -0.02]} scale={[1.02, 1, 1]}><cylinderGeometry args={[0.122, 0.128, 0.16, seg + 4, 1, true, Math.PI * 0.32, Math.PI * 1.36]} /><meshStandardMaterial color={hairColor} roughness={0.85} side={THREE.DoubleSide} /></mesh>}
      {hair === 'ponytail' && <><mesh position={[0, 0.1, -0.12]} rotation-x={0.3}><capsuleGeometry args={[0.03, 0.16, 4, 10]} />{hm}</mesh><mesh position={[0, 0.16, -0.1]}><torusGeometry args={[0.025, 0.008, 6, 12]} /><meshStandardMaterial color="#6b4fa0" /></mesh></>}
      {hair === 'bun' && <mesh position={[0, 0.26, -0.07]}><sphereGeometry args={[0.055, 14, 14]} />{hm}</mesh>}
      {hair === 'curly' && [0, 1, 2, 3, 4, 5, 6].map((i) => <mesh key={i} position={[Math.cos(i) * 0.08, 0.23 + (i % 2) * 0.01, Math.sin(i) * 0.06 - 0.01]}><sphereGeometry args={[0.042, 10, 10]} />{hm}</mesh>)}
      {hair === 'short' && <mesh position={[0, 0.22, 0.06]} rotation-x={-0.5} scale={[1, 0.35, 0.6]}><sphereGeometry args={[0.1, 12, 10]} />{hm}</mesh>}
      {glasses && <group position={[0, 0.145, 0.112]} name="acc">{[-1, 1].map((x) => <mesh key={x} position-x={x * 0.04}><torusGeometry args={[0.022, 0.0035, 6, 18]} /><meshStandardMaterial color="#2a2a30" metalness={0.6} roughness={0.3} /></mesh>)}<mesh><boxGeometry args={[0.03, 0.004, 0.004]} /><meshStandardMaterial color="#2a2a30" /></mesh></group>}
      {headset && <group><mesh position-y={0.17} rotation-z={Math.PI / 2}><torusGeometry args={[0.128, 0.008, 6, 24, Math.PI]} /><meshStandardMaterial color="#222" /></mesh><mesh position={[0.122, 0.12, 0]}><cylinderGeometry args={[0.03, 0.03, 0.025, 14]} /><meshStandardMaterial color="#222" /></mesh><mesh position={[0.1, 0.07, 0.07]} rotation-y={-0.6}><capsuleGeometry args={[0.004, 0.09, 2, 6]} /><meshStandardMaterial color="#222" /></mesh></group>}
      {headphones && <mesh position={[0, -0.02, 0]} rotation-x={Math.PI / 2}><torusGeometry args={[0.1, 0.012, 8, 24]} /><meshStandardMaterial color="#1f2937" roughness={0.4} /></mesh>}
    </group>
  );
}

function Clothing({ top, accent, shirt, color, badge }: { top: string; accent: string; shirt: string; color: string; badge?: boolean }) {
  const c2 = new THREE.Color(color).offsetHSL(0, 0, -0.08).getStyle();
  return (
    <group position-y={0.34}>
      {top === 'blazer' && <><mesh position={[0, 0.06, 0.111]}><planeGeometry args={[0.12, 0.2]} /><meshStandardMaterial color={shirt} /></mesh>{[-1, 1].map((x) => <mesh key={x} position={[x * 0.065, 0.04, 0.113]} rotation-z={x * 0.35}><planeGeometry args={[0.05, 0.22]} /><meshStandardMaterial color={c2} side={THREE.DoubleSide} /></mesh>)}<mesh position={[0, -0.11, 0.113]}><circleGeometry args={[0.008, 10]} /><meshStandardMaterial color="#111" /></mesh></>}
      {top === 'polo' && <><mesh position={[0, 0.17, 0]} rotation-x={Math.PI / 2}><torusGeometry args={[0.07, 0.016, 8, 20]} /><meshStandardMaterial color={accent} /></mesh><mesh position={[0, 0.1, 0.112]}><planeGeometry args={[0.025, 0.08]} /><meshStandardMaterial color={c2} /></mesh></>}
      {top === 'cardigan' && <><mesh position={[0, 0, 0.112]}><planeGeometry args={[0.1, 0.33]} /><meshStandardMaterial color={shirt} /></mesh>{[-0.07, 0.07].map((x) => <mesh key={x} position={[x, -0.04, 0.113]}><circleGeometry args={[0.007, 8]} /><meshStandardMaterial color={accent} /></mesh>)}</>}
      {top === 'hoodie' && <><mesh position={[0, 0.17, -0.09]} scale={[1, 0.7, 0.8]}><sphereGeometry args={[0.12, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color={c2} /></mesh><mesh position={[0, -0.1, 0.112]}><planeGeometry args={[0.24, 0.09]} /><meshStandardMaterial color={c2} /></mesh>{[-0.03, 0.03].map((x) => <mesh key={x} position={[x, 0.06, 0.115]}><capsuleGeometry args={[0.004, 0.08, 2, 6]} /><meshStandardMaterial color="#ddd" /></mesh>)}</>}
      {top === 'vest' && <>{[-1, 1].map((x) => <mesh key={x} position={[x * 0.09, -0.01, 0.112]}><planeGeometry args={[0.1, 0.3]} /><meshStandardMaterial color={c2} /></mesh>)}<mesh position={[0, 0.05, 0.111]}><planeGeometry args={[0.08, 0.2]} /><meshStandardMaterial color={shirt} /></mesh></>}
      {badge && <group position={[0.07, -0.02, 0.116]}><mesh><planeGeometry args={[0.05, 0.065]} /><meshStandardMaterial color="#ffffff" /></mesh><mesh position={[0, 0.012, 0.001]}><planeGeometry args={[0.04, 0.012]} /><meshStandardMaterial color={accent === '#ffffff' ? '#2f9e72' : accent} /></mesh></group>}
    </group>
  );
}

function lerpAngle(a: number, b: number, t: number) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
