'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { chooseIdle, planForStatus, seededRng, type Activity, type BusinessStatus, type Plan } from '@/lib/office/behavior';
import { findPath, workstation, AGENT_ORDER, type V2 } from '@/lib/office/layout';

export interface OfficeAgent {
  id: string; name: string; role: string; status: BusinessStatus; statusDetail: string;
  appearance: Record<string, string>; currentJob: { id: number; prompt: string } | null;
  queued: number; waitingProvider: number; pendingApprovals: number;
}

export const STATUS_COLOR: Record<string, string> = {
  IDLE: '#9aa3b8', WORKING: '#4f8cff', RESEARCHING: '#a879ff', MEETING: '#2ec4b6', WAITING_APPROVAL: '#f4b400', BLOCKED: '#ef4444', COMPLETED: '#22c55e',
};

/** Shared between characters so two idle agents can meet for a chat. */
export interface IdleHub { idle: Map<string, (pair: number, side: 0 | 1) => void>; pairs: number }

const SPEED = 2.4;

export function Character({ agent, selected, onSelect, hub }: { agent: OfficeAgent; selected: boolean; onSelect: (id: string) => void; hub: IdleHub }) {
  const root = useRef<THREE.Group>(null!);
  const body = useRef<THREE.Group>(null!);
  const head = useRef<THREE.Group>(null!);
  const armL = useRef<THREE.Group>(null!), armR = useRef<THREE.Group>(null!);
  const legL = useRef<THREE.Group>(null!), legR = useRef<THREE.Group>(null!);
  const cup = useRef<THREE.Mesh>(null!), doc = useRef<THREE.Mesh>(null!);
  const ap = agent.appearance;
  const index = Math.max(0, AGENT_ORDER.indexOf(agent.id as any));
  const rng = useMemo(() => seededRng(1234 + index * 977), [index]);

  const start = workstation(agent.id).stand;
  const st = useRef({ pos: [start[0], start[1]] as V2, path: [] as V2[], plan: null as Plan | null, actT: 0, face: 0, lastStatus: null as BusinessStatus | null, prevIdle: undefined as Activity | undefined });
  const [, setActivity] = useState<Activity>('stand');
  const [, setMoving] = useState(false);

  const applyPlan = (plan: Plan) => {
    const s = st.current;
    s.plan = plan; s.path = findPath(s.pos, plan.target); s.actT = 0;
    setMoving(true); setActivity('walk');
  };
  const nextIdle = (chat?: { pair: number; side: 0 | 1 }) => {
    const s = st.current;
    const plan = chooseIdle(agent.id, rng, { previous: s.prevIdle, chatPartnerSlot: chat ?? null });
    s.prevIdle = plan.activity; applyPlan(plan);
  };

  // React to real business status from the server.
  useEffect(() => {
    const s = st.current;
    if (s.lastStatus === agent.status) return;
    s.lastStatus = agent.status;
    const plan = planForStatus(agent.id, agent.status);
    if (plan) { hub.idle.delete(agent.id); applyPlan(plan); }
    else {
      hub.idle.set(agent.id, (pair, side) => nextIdle({ pair, side }));
      nextIdle();
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.status]);
  useEffect(() => () => { hub.idle.delete(agent.id); }, [agent.id, hub]);

  useFrame((state, dt) => {
    const s = st.current; const t = state.clock.elapsedTime + index;
    dt = Math.min(dt, 0.05);
    let walking = false;
    if (s.path.length) {
      const [tx, tz] = s.path[0];
      const dx = tx - s.pos[0], dz = tz - s.pos[1]; const d = Math.hypot(dx, dz);
      if (d < 0.05) { s.path.shift(); if (!s.path.length) { setMoving(false); setActivity(s.plan?.activity ?? 'stand'); s.actT = 0; } }
      else {
        const step = Math.min(d, SPEED * dt);
        s.pos = [s.pos[0] + (dx / d) * step, s.pos[1] + (dz / d) * step];
        const want = Math.atan2(dx, dz);
        s.face = lerpAngle(s.face, want, 1 - Math.exp(-dt * 12));
        walking = true;
      }
    } else if (s.plan) {
      s.face = lerpAngle(s.face, s.plan.face, 1 - Math.exp(-dt * 6));
      s.actT += dt;
      if (s.plan.duration && s.actT > s.plan.duration) {
        if (agent.status === 'IDLE') {
          // Occasionally invite another idle colleague for a chat.
          const others = [...hub.idle.keys()].filter((k) => k !== agent.id);
          if (others.length && rng() < 0.25) {
            const other = others[Math.floor(rng() * others.length)]; const pair = hub.pairs++ % 3;
            nextIdle({ pair, side: 0 }); hub.idle.get(other)?.(pair, 1);
          } else nextIdle();
        } else { s.plan = { ...s.plan, activity: 'stand', duration: null }; setActivity('stand'); }
      }
    }
    root.current.position.set(s.pos[0], 0, s.pos[1]);
    root.current.rotation.y = s.face;

    const act: Activity = walking ? 'walk' : (s.plan?.activity ?? 'stand');
    const k = 1 - Math.exp(-dt * 10);
    const L = (r: THREE.Object3D, x: number, z = 0) => { r.rotation.x += (x - r.rotation.x) * k; r.rotation.z += (z - r.rotation.z) * k; };
    let bodyY = 0, armLx = 0, armRx = 0, armLz = 0.08, armRz = -0.08, legLx = 0, legRx = 0, headX = 0, headY = 0, lean = 0;
    let showCup = false, showDoc = false;
    switch (act) {
      case 'walk': { const w = Math.sin(t * 10); legLx = w * 0.6; legRx = -w * 0.6; armLx = -w * 0.5; armRx = w * 0.5; bodyY = Math.abs(Math.cos(t * 10)) * 0.05; break; }
      case 'sit_work': bodyY = -0.42; legLx = legRx = -Math.PI / 2; armLx = -1.15 + Math.sin(t * 18) * 0.06; armRx = -1.15 + Math.cos(t * 17) * 0.06; headX = 0.18; break;
      case 'sit_research': bodyY = -0.42; legLx = legRx = -Math.PI / 2; armLx = -1.0; armRx = -1.55; showDoc = true; headX = 0.25 + Math.sin(t * 0.8) * 0.05; headY = Math.sin(t * 0.5) * 0.2; break;
      case 'meet_sit': bodyY = -0.42; legLx = legRx = -Math.PI / 2; armLx = -0.6; armRx = -0.6 + (Math.sin(t * 1.3) > 0.6 ? -0.7 + Math.sin(t * 8) * 0.2 : 0); headY = Math.sin(t * 0.7) * 0.5; break;
      case 'sit_relax': bodyY = -0.42; legLx = legRx = -Math.PI / 2; lean = -0.18; armLz = 0.5; armRz = -0.5; headY = Math.sin(t * 0.4) * 0.3; break;
      case 'drink': { const sip = (Math.sin(t * 0.9) + 1) / 2; armRx = -0.6 - sip * 1.6; armRz = -0.25; showCup = true; headX = -sip * 0.15; break; }
      case 'stretch': armLx = armRx = -3.0 + Math.sin(t * 2) * 0.15; armLz = 0.25; armRz = -0.25; bodyY = Math.sin(t * 2) * 0.03; break;
      case 'read': armLx = -1.25; armRx = -1.25; showDoc = true; headX = 0.3; break;
      case 'chat': armRx = Math.sin(t * 2.2) > 0.3 ? -0.9 + Math.sin(t * 7) * 0.25 : 0; headX = Math.sin(t * 3) * 0.06; break;
      case 'wait': headY = Math.sin(t * 0.8) * 0.4; armLx = armRx = -0.15; bodyY = Math.sin(t * 1.5) * 0.015; break;
      case 'blocked': headX = 0.35; armLx = armRx = 0.1; break;
      case 'cheer': bodyY = Math.abs(Math.sin(t * 7)) * 0.35; armLx = armRx = -2.8; armLz = 0.45; armRz = -0.45; break;
      default: bodyY = Math.sin(t * 1.5) * 0.015; headY = Math.sin(t * 0.6) * 0.25;
    }
    body.current.position.y += (bodyY - body.current.position.y) * k;
    body.current.rotation.x += (lean - body.current.rotation.x) * k;
    L(armL.current, armLx, armLz); L(armR.current, armRx, armRz); L(legL.current, legLx); L(legR.current, legRx);
    head.current.rotation.x += (headX - head.current.rotation.x) * k; head.current.rotation.y += (headY - head.current.rotation.y) * k;
    cup.current.visible = showCup; doc.current.visible = showDoc;
  });

  const color = STATUS_COLOR[agent.status] ?? '#999';
  const bubble = agent.status === 'IDLE' ? (agent.waitingProvider ? 'AI provider unavailable — request saved' : '')
    : agent.status === 'COMPLETED' ? 'Done ✓' : agent.statusDetail;

  return (
    <group ref={root} onClick={(e) => { e.stopPropagation(); onSelect(agent.id); }} onPointerOver={() => (document.body.style.cursor = 'pointer')} onPointerOut={() => (document.body.style.cursor = '')}>
      {selected && <mesh rotation-x={-Math.PI / 2} position-y={0.02}><ringGeometry args={[0.55, 0.7, 40]} /><meshBasicMaterial color={color} transparent opacity={0.9} /></mesh>}
      <mesh rotation-x={-Math.PI / 2} position-y={0.01}><circleGeometry args={[0.45, 24]} /><meshBasicMaterial color="black" transparent opacity={0.25} /></mesh>
      <group ref={body}>
        {/* legs */}
        {[legL, legR].map((ref, i) => (
          <group key={i} ref={ref} position={[i ? 0.14 : -0.14, 0.9, 0]}>
            <mesh position-y={-0.42} castShadow><capsuleGeometry args={[0.1, 0.62, 4, 10]} /><meshStandardMaterial color="#2a2f45" roughness={0.8} /></mesh>
            <mesh position={[0, -0.86, 0.06]} castShadow><boxGeometry args={[0.2, 0.1, 0.32]} /><meshStandardMaterial color="#15161d" /></mesh>
          </group>
        ))}
        {/* torso */}
        <RoundedBox args={[0.62, 0.72, 0.38]} radius={0.12} position-y={1.25} castShadow><meshStandardMaterial color={ap.outfit} roughness={0.6} /></RoundedBox>
        <Outfit style={ap.style} accent={ap.accent} outfit={ap.outfit} />
        {/* arms */}
        {[armL, armR].map((ref, i) => (
          <group key={i} ref={ref} position={[i ? 0.4 : -0.4, 1.52, 0]}>
            <mesh position-y={-0.3} castShadow><capsuleGeometry args={[0.085, 0.46, 4, 10]} /><meshStandardMaterial color={ap.style === 'polo' || ap.style === 'vest' ? ap.skin : ap.outfit} roughness={0.6} /></mesh>
            <mesh position-y={-0.62}><sphereGeometry args={[0.085, 12, 12]} /><meshStandardMaterial color={ap.skin} /></mesh>
            {i === 1 && <mesh ref={cup} position={[0, -0.66, 0.1]} visible={false}><cylinderGeometry args={[0.07, 0.06, 0.14, 14]} /><meshStandardMaterial color="#f5efe6" /></mesh>}
            {i === 0 && <mesh ref={doc} position={[0.4, -0.68, 0.12]} rotation-x={-0.6} visible={false}><boxGeometry args={[0.42, 0.3, 0.02]} /><meshStandardMaterial color="#f3f4f8" /></mesh>}
          </group>
        ))}
        {/* head */}
        <group ref={head} position-y={1.62}>
          <mesh position-y={0.06}><cylinderGeometry args={[0.09, 0.1, 0.12, 12]} /><meshStandardMaterial color={ap.skin} /></mesh>
          <mesh position-y={0.36} castShadow><sphereGeometry args={[0.3, 24, 24]} /><meshStandardMaterial color={ap.skin} roughness={0.7} /></mesh>
          <Hair style={ap.style} color={ap.hair} />
          {[-0.1, 0.1].map((x) => <mesh key={x} position={[x, 0.38, 0.27]}><sphereGeometry args={[0.035, 10, 10]} /><meshStandardMaterial color="#1b1b22" /></mesh>)}
          <mesh position={[0, 0.27, 0.285]} rotation-x={0.2}><torusGeometry args={[0.05, 0.012, 6, 16, Math.PI]} /><meshStandardMaterial color="#7a3b3b" /></mesh>
          <Accessory kind={ap.accessory} accent={ap.accent} />
        </group>
      </group>
      {/* name + status (real backend status) */}
      <Html position={[0, 2.55, 0]} center distanceFactor={14} zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div className="flex flex-col items-center gap-1 whitespace-nowrap">
          {bubble && <div className="max-w-[220px] truncate rounded-lg bg-black/75 px-2 py-1 text-[11px] text-white shadow" style={{ borderLeft: `3px solid ${color}` }}>{agent.status === 'WAITING_APPROVAL' ? '⏳ ' : agent.status === 'BLOCKED' ? '⚠ ' : ''}{bubble}</div>}
          <div className="flex items-center gap-1.5 rounded-full bg-ink-900/85 px-2 py-0.5 text-[11px] text-white ring-1 ring-white/10">
            <span className="h-2 w-2 rounded-full" style={{ background: color, boxShadow: `0 0 6px ${color}` }} />
            {agent.name}<span className="text-white/50">· {agent.role.replace(' Agent', '')}</span>
          </div>
        </div>
      </Html>
      {(agent.status === 'WAITING_APPROVAL' || agent.status === 'BLOCKED') && (
        <mesh position={[0, 3.25, 0]}><octahedronGeometry args={[0.16]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.4} /></mesh>
      )}
    </group>
  );
}

function Outfit({ style, accent, outfit }: { style: string; accent: string; outfit: string }) {
  switch (style) {
    case 'blazer': return <group><mesh position={[0, 1.42, 0.195]}><boxGeometry args={[0.16, 0.36, 0.01]} /><meshStandardMaterial color="#f4f4f6" /></mesh><mesh position={[0, 1.38, 0.2]}><boxGeometry args={[0.05, 0.28, 0.01]} /><meshStandardMaterial color={accent} /></mesh></group>;
    case 'polo': return <mesh position={[0, 1.6, 0]}><torusGeometry args={[0.17, 0.04, 8, 20]} /><meshStandardMaterial color={accent} /></mesh>;
    case 'cardigan': return <group>{[-0.12, 0.12].map((x) => <mesh key={x} position={[x, 1.25, 0.195]}><boxGeometry args={[0.1, 0.7, 0.01]} /><meshStandardMaterial color={new THREE.Color(outfit).offsetHSL(0, 0, -0.1)} /></mesh>)}<mesh position={[0, 1.25, 0.192]}><boxGeometry args={[0.14, 0.7, 0.01]} /><meshStandardMaterial color={accent} /></mesh></group>;
    case 'hoodie': return <group><mesh position={[0, 1.55, -0.18]}><sphereGeometry args={[0.22, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color={outfit} /></mesh><mesh position={[0, 1.08, 0.195]}><boxGeometry args={[0.36, 0.16, 0.01]} /><meshStandardMaterial color={accent} /></mesh></group>;
    case 'vest': return <group><mesh position={[0, 1.25, 0.193]}><boxGeometry args={[0.2, 0.7, 0.01]} /><meshStandardMaterial color={accent} /></mesh></group>;
    default: return null;
  }
}

function Hair({ style, color }: { style: string; color: string }) {
  const mat = <meshStandardMaterial color={color} roughness={0.9} />;
  if (style === 'cardigan' || style === 'vest') {
    return <group><mesh position-y={0.42}><sphereGeometry args={[0.32, 20, 16, 0, Math.PI * 2, 0, Math.PI / 1.9]} />{mat}</mesh><mesh position={[0, 0.18, -0.12]}><boxGeometry args={[0.6, 0.5, 0.16]} />{mat}</mesh></group>;
  }
  return <mesh position-y={0.44}><sphereGeometry args={[0.315, 20, 16, 0, Math.PI * 2, 0, Math.PI / 2.4]} />{mat}</mesh>;
}

function Accessory({ kind, accent }: { kind: string; accent: string }) {
  switch (kind) {
    case 'headset': return <group><mesh position-y={0.42} rotation-z={Math.PI / 2}><torusGeometry args={[0.33, 0.025, 6, 24, Math.PI]} /><meshStandardMaterial color="#222" /></mesh><mesh position={[0.31, 0.34, 0]}><sphereGeometry args={[0.07, 10, 10]} /><meshStandardMaterial color={accent} /></mesh></group>;
    case 'glasses': return <group>{[-0.1, 0.1].map((x) => <mesh key={x} position={[x, 0.38, 0.29]}><torusGeometry args={[0.06, 0.012, 6, 16]} /><meshStandardMaterial color="#222" /></mesh>)}</group>;
    case 'cap': return <group><mesh position-y={0.58}><cylinderGeometry args={[0.27, 0.31, 0.14, 20]} /><meshStandardMaterial color={accent} /></mesh><mesh position={[0, 0.53, 0.28]}><boxGeometry args={[0.36, 0.03, 0.22]} /><meshStandardMaterial color={accent} /></mesh></group>;
    case 'clipboard': return <mesh position={[0.28, 0.6, 0]} rotation-z={-0.3}><boxGeometry args={[0.04, 0.12, 0.04]} /><meshStandardMaterial color={accent} /></mesh>;
    case 'tablet': return <mesh position={[0, 0.66, 0]}><torusGeometry args={[0.08, 0.02, 6, 16]} /><meshStandardMaterial color={accent} emissive={accent} emissiveIntensity={0.4} /></mesh>;
    default: return null;
  }
}

function lerpAngle(a: number, b: number, t: number) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
