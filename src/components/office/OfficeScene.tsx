'use client';
import type React from 'react';
import { Suspense, lazy, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { ROOMS, workstation, MEETING_TABLE, MEETING_SEATS, LOUNGE_SPOTS, type Room, type V2 } from '@/lib/office/layout';
import { Character, type IdleHub, type OfficeAgent, type Quality } from './Character';
import { paintBoard, paintMeeting, paintMonitor, paintProjectWall, paintSign, surface, useScreen, type Wall } from './textures';

export type ViewMode = 'overview' | 'agent' | 'workstation' | 'meeting';
export interface PerfReport { fps: number; dpr: number; recommend: Quality | null; frames: number }
const AO = lazy(() => import('./AO'));
type Hub = IdleHub & { pos: Map<string, V2>; active: Set<string>; camBusy: boolean };

export interface SceneData {
  recentEvents?: { id: number; agentId: string; type: string; message: string; at: string }[];
  agents: OfficeAgent[];
  meetings: { id: number; title: string; topic: string; active: boolean; agentIds: string[]; startAt: string }[];
  provider: { ready: boolean; reason: string };
  stats: { openTasks: number; doneTasks: number; blocked: number; proposalFinal: number; proposalTotal: number; approvals: number };
  wall?: Wall;
}

const Q = {
  high: { dpr: [1, 2] as [number, number], shadow: 2048, env: 256, ao: true, lights: true },
  balanced: { dpr: [1, 1.5] as [number, number], shadow: 1024, env: 128, ao: false, lights: true },
  performance: { dpr: [0.75, 1] as [number, number], shadow: 0, env: 64, ao: false, lights: false },
};

// Shared materials (created once).
const M = {
  metal: new THREE.MeshStandardMaterial({ color: '#2b2e34', roughness: 0.35, metalness: 0.85 }),
  steel: new THREE.MeshStandardMaterial({ color: '#9aa0a8', roughness: 0.25, metalness: 0.9 }),
  black: new THREE.MeshStandardMaterial({ color: '#15171b', roughness: 0.4, metalness: 0.3 }),
  glass: new THREE.MeshPhysicalMaterial({ color: '#cfe3f2', roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, envMapIntensity: 1.4, clearcoat: 1, depthWrite: false }),
  white: new THREE.MeshStandardMaterial({ color: '#eceae6', roughness: 0.55 }),
  ceramic: new THREE.MeshStandardMaterial({ color: '#2f3135', roughness: 0.45 }),
  leaf: new THREE.MeshStandardMaterial({ color: '#3f7a4a', roughness: 0.7 }),
  leaf2: new THREE.MeshStandardMaterial({ color: '#4f9358', roughness: 0.7 }),
  soil: new THREE.MeshStandardMaterial({ color: '#3a2b20', roughness: 1 }),
};
const mat = (kind: Parameters<typeof surface>[0], repeat: [number, number], extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
  new THREE.MeshStandardMaterial({ map: surface(kind, repeat), roughness: kind === 'marble' ? 0.25 : kind.startsWith('carpet') ? 0.95 : kind === 'concrete' ? 0.85 : 0.55, ...extra });

export function OfficeScene({ data, selected, onSelect, focusRoom, onRoom, view, quality, paused, onPerf }: {
  data: SceneData; selected: string | null; onSelect: (id: string) => void; focusRoom: string | null; onRoom: (id: string) => void;
  view: ViewMode; quality: Quality; paused: boolean; onPerf?: (r: PerfReport) => void;
}) {
  const hub = useMemo<Hub>(() => ({ idle: new Map(), pairs: 0, pos: new Map(), active: new Set(), camBusy: false }), []);
  const q = Q[quality];
  const wallKey = useMemo(() => JSON.stringify(data.wall ?? null) + JSON.stringify(data.stats) + data.provider.ready, [data.wall, data.stats, data.provider.ready]);
  return (
    <Canvas key={quality} shadows={q.shadow ? 'soft' : false} dpr={q.dpr[1]} frameloop={paused ? 'never' : 'demand'} camera={{ position: [0, 21, 21], fov: 45, near: 0.1, far: 160 }}
      gl={{ antialias: quality !== 'performance', powerPreference: 'high-performance' }} onPointerMissed={() => onSelect('')}>
      <color attach="background" args={['#101216']} />
      <Environment resolution={q.env} frames={1}>
        <Lightformer form="rect" intensity={1.6} color="#fff6e8" position={[0, 12, 0]} rotation-x={Math.PI / 2} scale={[50, 30, 1]} />
        <Lightformer form="rect" intensity={2.2} color="#ffd9a8" position={[-30, 5, 8]} rotation-y={Math.PI / 2} scale={[30, 6, 1]} />
        <Lightformer form="rect" intensity={1.6} color="#bcd4ff" position={[30, 5, -6]} rotation-y={-Math.PI / 2} scale={[30, 6, 1]} />
        <Lightformer form="ring" intensity={1} color="#ffffff" position={[0, 6, 30]} scale={8} />
      </Environment>
      <hemisphereLight args={['#f3efe6', '#2a2622', 0.35]} />
      <directionalLight position={[-14, 26, 16]} intensity={1.6} color="#fff1dc" castShadow={!!q.shadow} shadow-mapSize={[q.shadow || 512, q.shadow || 512]} shadow-bias={-0.0003} shadow-normalBias={0.02} shadow-radius={4}
        shadow-camera-left={-28} shadow-camera-right={28} shadow-camera-top={20} shadow-camera-bottom={-20} shadow-camera-near={1} shadow-camera-far={70} />
      {q.lights && <>
        <pointLight position={[0, 3.4, -11.5]} color="#8fb8ff" intensity={10} distance={10} decay={2} />
        <pointLight position={[17.5, 3.2, -11.5]} color="#a9c6ff" intensity={8} distance={10} decay={2} />
        <pointLight position={[16, 3, 9]} color="#ffb877" intensity={12} distance={11} decay={2} />
        <pointLight position={[-16, 3, 11]} color="#ffc98f" intensity={12} distance={11} decay={2} />
        <pointLight position={[0, 3, 11.5]} color="#ffe2b8" intensity={9} distance={9} decay={2} />
        <pointLight position={[-16, 2.8, -1]} color="#fff0d8" intensity={9} distance={9} decay={2} />
      </>}

      <Floors onRoom={onRoom} />
      <Walls />
      {ROOMS.filter((r) => r.ownerAgent).map((r) => (
        <Workstation key={r.id} room={r} agent={data.agents.find((a) => a.id === r.ownerAgent)} wall={data.wall} wallKey={wallKey} onSelect={onSelect} shadows={!!q.shadow} />
      ))}
      <DivisionBoards data={data} wallKey={wallKey} />
      <ProjectWall data={data} wallKey={wallKey} />
      <MeetingRoom data={data} />
      <CoffeeCorner />
      <Lounge />
      <Reception />
      <Collab />
      <Plants />

      {data.agents.map((a) => <Character key={a.id} agent={a} selected={selected === a.id} onSelect={onSelect} hub={hub} quality={quality} />)}

      <CameraRig focusRoom={focusRoom} focusAgent={selected} view={view} hub={hub} />
      <RenderDriver hub={hub} quality={quality} onPerf={onPerf} />
      {q.ao && <Suspense fallback={null}><AO /></Suspense>}
    </Canvas>
  );
}

// ---------------- camera ----------------
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const BOUNDS = { pos: { x: [-34, 34], y: [0.9, 72], z: [-14.6, 52] }, tgt: { x: [-22.5, 22.5], y: [0, 4], z: [-14.8, 15.5] } };

function CameraRig({ focusRoom, focusAgent, view, hub }: { focusRoom: string | null; focusAgent: string | null; view: ViewMode; hub: Hub }) {
  const controls = useRef<any>(null);
  const { camera, size } = useThree();
  const anim = useRef<{ fromP: THREE.Vector3; fromT: THREE.Vector3; toP: THREE.Vector3; toT: THREE.Vector3; t: number } | null>(null);
  const follow = useRef<string | null>(null);
  const aspect = size.width / Math.max(1, size.height);

  useEffect(() => {
    if (!controls.current) return;
    let toT: THREE.Vector3, toP: THREE.Vector3; follow.current = null;
    const room = ROOMS.find((r) => r.id === focusRoom);
    const agentId = focusAgent || 'product';
    if (room) {
      const cx = (room.x[0] + room.x[1]) / 2, cz = (room.z[0] + room.z[1]) / 2;
      toT = new THREE.Vector3(cx, 0.8, cz); toP = new THREE.Vector3(cx, 9.5, cz + 11);
    } else if (view === 'workstation') {
      const ws = workstation(agentId);
      toT = new THREE.Vector3(ws.desk[0], 1.05, ws.desk[1] + 0.3); toP = new THREE.Vector3(ws.chair[0] + 1.05, 2.05, ws.chair[1] - 1.55);
    } else if (view === 'meeting') {
      toT = new THREE.Vector3(MEETING_TABLE[0], 0.7, MEETING_TABLE[1] - 0.6); toP = new THREE.Vector3(MEETING_TABLE[0] + 1.5, 6.4, MEETING_TABLE[1] + 7.6);
    } else if (view === 'agent' || focusAgent) {
      const p = hub.pos.get(agentId) ?? workstation(agentId).stand;
      toT = new THREE.Vector3(p[0], 1.1, p[1]); toP = new THREE.Vector3(p[0] + 1.3, 3.0, p[1] + 4.6); follow.current = agentId;
    } else {
      // Fit the 46 m wide floor whatever the canvas shape.
      const hfov = Math.atan(Math.tan(THREE.MathUtils.degToRad(22.5)) * aspect);
      const d = THREE.MathUtils.clamp(20 / Math.tan(hfov), 26, 62);
      toT = new THREE.Vector3(0, 0, -0.5); toP = new THREE.Vector3(0, d * 0.72, -0.5 + d * 0.69);
    }
    anim.current = { fromP: camera.position.clone(), fromT: controls.current.target.clone(), toP, toT, t: 0 };
    controls.current.minDistance = view === 'workstation' ? 1.2 : 3;
  }, [focusRoom, focusAgent, view, aspect, camera, hub]);

  useFrame((_, dt) => {
    const c = controls.current; if (!c) return;
    const a = anim.current;
    hub.camBusy = !!a;
    if (a) {
      a.t = Math.min(1, a.t + dt / 1.5);
      if (follow.current) { const p = hub.pos.get(follow.current); if (p) { const d = new THREE.Vector3(p[0], 1.1, p[1]).sub(a.toT); a.toT.add(d); a.toP.add(d); } }
      const k = ease(a.t);
      c.target.lerpVectors(a.fromT, a.toT, k); camera.position.lerpVectors(a.fromP, a.toP, k);
      if (a.t >= 1) anim.current = null;
    } else if (follow.current) {
      // Keep the selected agent in frame while they walk (the user can still orbit).
      const p = hub.pos.get(follow.current);
      if (p) { const d = new THREE.Vector3(p[0], 1.1, p[1]).sub(c.target); hub.camBusy = d.lengthSq() > 0.0004; d.multiplyScalar(1 - Math.exp(-dt * 3)); c.target.add(d); camera.position.add(d); }
    }
    clamp(camera.position, BOUNDS.pos); clamp(c.target, BOUNDS.tgt);
    c.update();
  });
  return <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={1.47} minDistance={3} maxDistance={75} onStart={() => { anim.current = null; }} />;
}
/**
 * Demand-based rendering: full frame rate only while something moves (characters walking, camera transitions, user input);
 * otherwise a low idle rate for subtle animations. Also adapts the pixel ratio to the measured frame rate and recommends a profile.
 */
const IDLE_FPS: Record<Quality, number> = { high: 30, balanced: 20, performance: 12 };
function RenderDriver({ hub, quality, onPerf }: { hub: Hub; quality: Quality; onPerf?: (r: PerfReport) => void }) {
  const { invalidate, gl, setDpr } = useThree();
  const frames = useRef(0);
  useFrame(() => { frames.current++; (window as any).__officeFrames = ((window as any).__officeFrames ?? 0) + 1; });
  useEffect(() => {
    const [minDpr, maxDpr] = Q[quality].dpr;
    let dpr = maxDpr; let raf = 0; let last = 0; let lastInput = performance.now();
    let winStart = performance.now(), winFrames = 0, slow = 0, fast = 0, lastReport = 0;
    const mark = () => { lastInput = performance.now(); invalidate(); };
    const el = gl.domElement;
    const evs = ['pointerdown', 'pointermove', 'wheel', 'touchstart', 'touchmove'];
    evs.forEach((e) => el.addEventListener(e, mark, { passive: true }));
    if (quality === 'balanced') gl.shadowMap.autoUpdate = false;
    let n = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const active = hub.active.size > 0 || hub.camBusy || now - lastInput < 1500;
      if (active || now - last >= 1000 / IDLE_FPS[quality]) {
        if (quality === 'balanced' && (n++ % 3 === 0 || !active)) gl.shadowMap.needsUpdate = true;
        invalidate(); last = now; if (active) winFrames++;
      }
      // Measure only while rendering at full rate, in 2-second windows.
      if (!active) { winStart = now; winFrames = 0; return; }
      if (now - winStart >= 2000) {
        const fps = (winFrames * 1000) / (now - winStart);
        if (fps < 45 && dpr > minDpr) { dpr = Math.max(minDpr, dpr - 0.25); setDpr(dpr); }
        else if (fps > 58 && dpr < maxDpr) { dpr = Math.min(maxDpr, dpr + 0.25); setDpr(dpr); }
        slow = fps < (quality === 'high' ? 40 : 28) ? slow + 1 : 0; fast = fps > 58 ? fast + 1 : 0;
        const recommend: Quality | null = slow >= 2 ? (quality === 'high' ? 'balanced' : quality === 'balanced' ? 'performance' : null) : fast >= 4 && quality === 'performance' ? 'balanced' : null;
        if (onPerf && (now - lastReport > 4000 || recommend)) { onPerf({ fps: Math.round(fps), dpr, recommend, frames: frames.current }); lastReport = now; }
        winStart = now; winFrames = 0;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); evs.forEach((e) => el.removeEventListener(e, mark)); gl.shadowMap.autoUpdate = true; };
  }, [gl, hub, invalidate, onPerf, quality, setDpr]);
  return null;
}

function clamp(v: THREE.Vector3, b: { x: number[]; y: number[]; z: number[] }) {
  v.x = THREE.MathUtils.clamp(v.x, b.x[0], b.x[1]); v.y = THREE.MathUtils.clamp(v.y, b.y[0], b.y[1]); v.z = THREE.MathUtils.clamp(v.z, b.z[0], b.z[1]);
}

// ---------------- architecture ----------------
const FLOOR_KIND: Record<string, Parameters<typeof surface>[0]> = { product: 'oak', coordinator: 'oak', finance: 'oak', technical: 'oak', operations: 'oak', meeting: 'carpet', collab: 'oak', monitor: 'carpet', lounge: 'carpetWarm', reception: 'marble', coffee: 'walnut' };

function Floors({ onRoom }: { onRoom: (id: string) => void }) {
  const base = useMemo(() => mat('concrete', [12, 9], { color: '#c8c9cc' }), []);
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} receiveShadow position-y={-0.01} material={base}><planeGeometry args={[50, 36]} /></mesh>
      {ROOMS.map((r) => <RoomFloor key={r.id} room={r} onRoom={onRoom} />)}
    </group>
  );
}

function RoomFloor({ room: r, onRoom }: { room: Room; onRoom: (id: string) => void }) {
  const w = r.x[1] - r.x[0], d = r.z[1] - r.z[0]; const kind = FLOOR_KIND[r.id] ?? 'oak';
  const scale = kind === 'oak' || kind === 'walnut' ? 2.4 : kind === 'marble' ? 2.5 : 3;
  const m = useMemo(() => mat(kind, [w / scale, d / scale], kind === 'oak' ? { color: '#efe6da' } : {}), [kind, w, d, scale]);
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[(r.x[0] + r.x[1]) / 2, 0.004, (r.z[0] + r.z[1]) / 2]} receiveShadow material={m} onDoubleClick={(e) => { e.stopPropagation(); onRoom(r.id); }}>
        <planeGeometry args={[w - 0.1, d - 0.1]} />
      </mesh>
      <RoomLabel room={r} />
    </group>
  );
}

function RoomLabel({ room }: { room: Room }) {
  const t = useScreen(1024, 128, (g, w, h) => paintSign(g, w, h, room.name.toUpperCase()), room.name);
  const len = 0.22 * room.name.length + 0.6;
  return <mesh rotation-x={-Math.PI / 2} position={[room.x[0] + 0.35 + Math.min(4, len) / 2, 0.012, room.z[1] - 0.45]}><planeGeometry args={[Math.min(4, len), Math.min(4, len) / 8]} /><meshBasicMaterial map={t} transparent opacity={0.55} depthWrite={false} toneMapped={false} /></mesh>;
}

const WALL_H = 2.7;
function GlassWall({ from, to }: { from: V2; to: V2 }) {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]); if (len < 0.05) return null;
  const ang = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const n = Math.max(1, Math.round(len / 1.6));
  return (
    <group position={[(from[0] + to[0]) / 2, 0, (from[1] + to[1]) / 2]} rotation-y={-ang}>
      <mesh position-y={WALL_H / 2} material={M.glass} renderOrder={2}><boxGeometry args={[len, WALL_H, 0.03]} /></mesh>
      <mesh position-y={WALL_H} material={M.metal}><boxGeometry args={[len, 0.06, 0.07]} /></mesh>
      <mesh position-y={0.04} material={M.metal}><boxGeometry args={[len, 0.08, 0.07]} /></mesh>
      {Array.from({ length: n + 1 }, (_, i) => <mesh key={i} position={[-len / 2 + (i * len) / n, WALL_H / 2, 0]} material={M.metal}><boxGeometry args={[0.03, WALL_H, 0.05]} /></mesh>)}
      {/* frosted privacy band */}
      <mesh position-y={1.25} renderOrder={3}><boxGeometry args={[len, 0.22, 0.035]} /><meshStandardMaterial color="#ffffff" transparent opacity={0.22} roughness={0.9} depthWrite={false} /></mesh>
    </group>
  );
}
function SolidWall({ from, to, h = 3.2 }: { from: V2; to: V2; h?: number }) {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]); const ang = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const m = useMemo(() => mat('concrete', [len / 3, h / 3], { color: '#b9b7b2' }), [len, h]);
  return (
    <group position={[(from[0] + to[0]) / 2, 0, (from[1] + to[1]) / 2]} rotation-y={-ang}>
      <mesh position-y={h / 2} material={m} receiveShadow castShadow><boxGeometry args={[len, h, 0.25]} /></mesh>
      <mesh position-y={0.06} material={M.black}><boxGeometry args={[len, 0.12, 0.27]} /></mesh>
    </group>
  );
}

function Walls() {
  const seg: React.JSX.Element[] = [];
  seg.push(<SolidWall key="ob" from={[-23, -15.2]} to={[23, -15.2]} />, <SolidWall key="ol" from={[-23, -15.2]} to={[-23, 15.5]} />, <SolidWall key="or" from={[23, -15.2]} to={[23, 15.5]} />);
  for (const r of ROOMS) {
    if (r.id === 'monitor' || r.id === 'collab') continue;
    const [x0, x1] = r.x, [z0, z1] = r.z; const [dx, dz] = r.door; const gap = 1.1;
    const sides: [V2, V2][] = [[[x0, z0], [x0, z1]], [[x1, z0], [x1, z1]]];
    if (r.id !== 'reception') sides.push([[x0, z1], [x1, z1]]);
    if (z0 > -15) sides.push([[x0, z0], [x1, z0]]);
    for (const [a, b] of sides) {
      const horizontal = a[1] === b[1];
      if (Math.abs(a[0]) >= 22.9 && !horizontal) continue;
      // Bottom-row rooms keep their south side open so the overview camera can see in (except the reception facade).
      if (horizontal && a[1] >= 14.9 && r.id !== 'reception') continue;
      const onDoor = horizontal ? Math.abs(a[1] - dz) < 0.01 && dx > a[0] && dx < b[0] : Math.abs(a[0] - dx) < 0.01 && dz > a[1] && dz < b[1];
      if (!onDoor) { seg.push(<GlassWall key={`${r.id}${a}${b}`} from={a} to={b} />); continue; }
      if (horizontal) seg.push(<GlassWall key={`${r.id}a${a}`} from={a} to={[dx - gap, a[1]]} />, <GlassWall key={`${r.id}b${b}`} from={[dx + gap, a[1]]} to={b} />, <DoorFrame key={`${r.id}d`} at={[dx, a[1]]} rot={0} />);
      else seg.push(<GlassWall key={`${r.id}a${a}`} from={a} to={[a[0], dz - gap]} />, <GlassWall key={`${r.id}b${b}`} from={[a[0], dz + gap]} to={b} />, <DoorFrame key={`${r.id}d`} at={[a[0], dz]} rot={Math.PI / 2} />);
    }
  }
  return <group>{seg}</group>;
}
function DoorFrame({ at, rot }: { at: V2; rot: number }) {
  return (
    <group position={[at[0], 0, at[1]]} rotation-y={rot}>
      {[-1.1, 1.1].map((x) => <mesh key={x} position={[x, WALL_H / 2, 0]} material={M.metal}><boxGeometry args={[0.09, WALL_H, 0.12]} /></mesh>)}
      <mesh position-y={2.25} material={M.metal}><boxGeometry args={[2.3, 0.08, 0.12]} /></mesh>
      <mesh position-y={(2.25 + WALL_H) / 2} material={M.glass}><boxGeometry args={[2.2, WALL_H - 2.25, 0.03]} /></mesh>
    </group>
  );
}

// ---------------- furniture ----------------
function Desk({ x, z, top = 'walnut', w = 2.2, d = 1.0, shadows = true }: { x: number; z: number; top?: 'walnut' | 'oak'; w?: number; d?: number; shadows?: boolean }) {
  const m = useMemo(() => mat(top, [w / 1.6, d / 1.6]), [top, w, d]);
  return (
    <group position={[x, 0, z]}>
      <RoundedBox args={[w, 0.045, d]} radius={0.015} smoothness={2} position-y={0.75} castShadow={shadows} receiveShadow material={m} />
      {[-1, 1].map((s) => <mesh key={s} position={[s * (w / 2 - 0.08), 0.37, 0]} castShadow={shadows} material={M.metal}><boxGeometry args={[0.05, 0.74, d - 0.12]} /></mesh>)}
      <mesh position={[0, 0.52, d / 2 - 0.1]} material={M.metal}><boxGeometry args={[w - 0.2, 0.36, 0.02]} /></mesh>
    </group>
  );
}
function OfficeChair({ x, z, rot = 0, color = '#2a2d33', shadows = true }: { x: number; z: number; rot?: number; color?: string; shadows?: boolean }) {
  return (
    <group position={[x, 0, z]} rotation-y={rot}>
      {Array.from({ length: 5 }, (_, i) => <mesh key={i} position={[Math.sin((i * Math.PI * 2) / 5) * 0.18, 0.06, Math.cos((i * Math.PI * 2) / 5) * 0.18]} rotation-y={(i * Math.PI * 2) / 5} material={M.metal}><boxGeometry args={[0.04, 0.035, 0.36]} /></mesh>)}
      {Array.from({ length: 5 }, (_, i) => <mesh key={'w' + i} position={[Math.sin((i * Math.PI * 2) / 5) * 0.34, 0.03, Math.cos((i * Math.PI * 2) / 5) * 0.34]} material={M.black}><sphereGeometry args={[0.03, 8, 8]} /></mesh>)}
      <mesh position-y={0.27} material={M.steel}><cylinderGeometry args={[0.025, 0.03, 0.4, 10]} /></mesh>
      <RoundedBox args={[0.5, 0.08, 0.48]} radius={0.035} smoothness={3} position-y={0.48} castShadow={shadows}><meshStandardMaterial color={color} roughness={0.9} /></RoundedBox>
      <mesh position={[0, 0.82, -0.26]} rotation-x={-0.12} castShadow={shadows}><boxGeometry args={[0.46, 0.55, 0.035]} /><meshStandardMaterial color={color} roughness={0.9} /></mesh>
      <mesh position={[0, 0.62, -0.25]} material={M.metal}><boxGeometry args={[0.06, 0.3, 0.03]} /></mesh>
      {[-1, 1].map((s) => <mesh key={s} position={[s * 0.27, 0.64, -0.02]} material={M.black}><boxGeometry args={[0.04, 0.03, 0.3]} /></mesh>)}
    </group>
  );
}

function Monitor({ p, rotY, w, h, tex, portrait }: { p: [number, number, number]; rotY: number; w: number; h: number; tex: THREE.Texture; portrait?: boolean }) {
  const [sw, sh] = portrait ? [h, w] : [w, h];
  return (
    <group position={p} rotation-y={rotY}>
      <mesh position={[0, 0, -0.012]} material={M.black}><boxGeometry args={[sw + 0.03, sh + 0.03, 0.02]} /></mesh>
      <mesh position-z={0.0}><planeGeometry args={[sw, sh]} /><meshBasicMaterial map={tex} toneMapped={false} /></mesh>
      <mesh position={[0, -sh / 2 - 0.09, -0.05]} material={M.metal}><boxGeometry args={[0.04, 0.2, 0.03]} /></mesh>
    </group>
  );
}
function MonitorScreen({ kind, slot, agent, wall, wallKey, ...m }: { kind: string; slot: number; agent?: OfficeAgent; wall?: Wall; wallKey: string; p: [number, number, number]; rotY: number; w: number; h: number; portrait?: boolean }) {
  const [W, H] = m.portrait ? [320, 512] : [512, 320];
  const t = useScreen(W, H, (g, w, h) => paintMonitor(g, w, h, kind, slot, agent, wall), `${agent?.status}:${agent?.currentJob?.id}:${agent?.statusDetail}:${slot === 0 ? '' : wallKey}`);
  return <Monitor {...m} tex={t} />;
}

const RIGS: Record<string, { x: number; y: number; rot: number; portrait?: boolean }[]> = {
  product: [{ x: -0.33, y: 1.1, rot: 0.18 }, { x: 0.33, y: 1.1, rot: -0.18 }],
  finance: [{ x: -0.33, y: 1.1, rot: 0.18 }, { x: 0.33, y: 1.1, rot: -0.18 }],
  operations: [{ x: -0.63, y: 1.1, rot: 0.3 }, { x: 0, y: 1.1, rot: 0 }, { x: 0.63, y: 1.1, rot: -0.3 }],
  technical: [{ x: -0.1, y: 1.1, rot: 0 }, { x: -0.72, y: 1.16, rot: 0.32, portrait: true }, { x: 0.52, y: 1.1, rot: -0.28 }],
  coordinator: [{ x: -0.3, y: 1.0, rot: 0.12 }, { x: 0.3, y: 1.0, rot: -0.12 }, { x: -0.3, y: 1.37, rot: 0.12 }, { x: 0.3, y: 1.37, rot: -0.12 }],
};

function Workstation({ room, agent, wall, wallKey, onSelect, shadows }: { room: Room; agent?: OfficeAgent; wall?: Wall; wallKey: string; onSelect: (id: string) => void; shadows: boolean }) {
  const id = room.ownerAgent!; const ws = workstation(id);
  const [dx, dz] = ws.desk;
  const rig = RIGS[id] ?? RIGS.product;
  const plate = useScreen(512, 96, (g, w, h) => paintSign(g, w, h, agent?.name ?? '', room.name, false), `${agent?.name}`);
  return (
    <group onClick={(e) => { e.stopPropagation(); onSelect(id); }}>
      <Desk x={dx} z={dz} shadows={shadows} />
      <OfficeChair x={ws.chair[0]} z={ws.chair[1] - 0.08} shadows={shadows} />
      {/* drawer cabinet on the left (the agent walks round the right end) */}
      <group position={[dx - 1.62, 0, dz + 0.05]}>
        <RoundedBox args={[0.6, 0.62, 0.7]} radius={0.02} position-y={0.31} castShadow={shadows} material={M.white} />
        {[0.15, 0.33, 0.51].map((y) => <mesh key={y} position={[0, y, -0.352]} material={M.metal}><boxGeometry args={[0.18, 0.015, 0.01]} /></mesh>)}
        <Plant x={0} z={0} small y={0.62} />
      </group>
      {/* monitors face the seated agent (towards −z) */}
      {rig.map((r, i) => (
        <MonitorScreen key={i} kind={id} slot={i} agent={agent} wall={wall} wallKey={wallKey} p={[dx + r.x, r.y, dz + 0.22]} rotY={Math.PI + r.rot} w={0.58} h={0.34} portrait={r.portrait} />
      ))}
      <mesh position={[dx, 0.79, dz + 0.32]} material={M.metal}><boxGeometry args={[rig.length > 2 ? 1.5 : 0.8, 0.03, 0.18]} /></mesh>
      {/* keyboard, mouse, mug, notebook */}
      <RoundedBox args={[0.44, 0.02, 0.14]} radius={0.006} position={[dx - 0.05, 0.783, dz - 0.18]} material={M.black} />
      <RoundedBox args={[0.06, 0.02, 0.1]} radius={0.01} position={[dx + 0.3, 0.783, dz - 0.18]} material={M.black} />
      <mesh position={[dx + 0.62, 0.82, dz - 0.05]}><cylinderGeometry args={[0.04, 0.035, 0.09, 16]} /><meshStandardMaterial color={agent?.appearance?.accent ?? '#e8e2d8'} roughness={0.35} /></mesh>
      <mesh position={[dx - 0.7, 0.778, dz - 0.15]} rotation-y={0.25}><boxGeometry args={[0.22, 0.012, 0.3]} /><meshStandardMaterial color="#2c3e50" roughness={0.8} /></mesh>
      {/* desk lamp */}
      <group position={[dx - 0.92, 0.775, dz + 0.3]}>
        <mesh position-y={0.01} material={M.metal}><cylinderGeometry args={[0.07, 0.08, 0.02, 16]} /></mesh>
        <mesh position={[0, 0.2, 0]} rotation-z={0.2} material={M.metal}><cylinderGeometry args={[0.008, 0.008, 0.4, 6]} /></mesh>
        <mesh position={[0.07, 0.38, -0.05]} rotation-x={0.6} material={M.metal}><coneGeometry args={[0.06, 0.1, 16, 1, true]} /></mesh>
        <mesh position={[0.07, 0.35, -0.07]}><sphereGeometry args={[0.02, 8, 8]} /><meshBasicMaterial color="#fff3d6" /></mesh>
      </group>
      {/* nameplate on the front panel */}
      <mesh position={[dx, 0.6, dz + 0.505]}><planeGeometry args={[1.1, 0.2]} /><meshBasicMaterial map={plate} toneMapped={false} /></mesh>
    </group>
  );
}

/** Wall-mounted boards: planning board, partners + calendar, finance dashboard, dev board, team sync. */
function DivisionBoards({ data, wallKey }: { data: SceneData; wallKey: string }) {
  const names = Object.fromEntries(data.agents.map((a) => [a.id, a.name]));
  const meetingKey = JSON.stringify(data.meetings);
  return (
    <group>
      {(['product', 'coordinator', 'finance', 'technical'] as const).map((id) => {
        const r = ROOMS.find((x) => x.id === id)!; const cx = (r.x[0] + r.x[1]) / 2;
        return <Board key={id} kind={id} data={data} wallKey={wallKey} p={[cx - 0.6, 1.75, -15.05]} rot={0} w={3.6} h={2.0} />;
      })}
      {(() => { const r = ROOMS.find((x) => x.id === 'operations')!; const cx = (r.x[0] + r.x[1]) / 2; return <>
        <Board kind="operations" data={data} wallKey={wallKey} p={[cx - 1.7, 1.65, r.z[0] + 0.1]} rot={0} w={3.2} h={1.8} />
        <ScreenPanel p={[cx + 2.0, 1.65, r.z[0] + 0.1]} rot={0} w={2.4} h={1.35} draw={(g, w, h) => paintMeeting(g, w, h, 'agenda', data.meetings, names)} k={meetingKey} />
      </>; })()}
    </group>
  );
}
function Board({ kind, data, wallKey, p, rot, w, h }: { kind: string; data: SceneData; wallKey: string; p: [number, number, number]; rot: number; w: number; h: number }) {
  const agent = data.agents.find((a) => a.id === kind);
  return <ScreenPanel p={p} rot={rot} w={w} h={h} draw={(g, W, H) => paintBoard(g, W, H, kind, data.wall, agent)} k={`${wallKey}:${agent?.currentJob?.id}`} light={kind === 'product'} />;
}
function ScreenPanel({ p, rot, w, h, draw, k, light }: { p: [number, number, number]; rot: number; w: number; h: number; draw: (g: CanvasRenderingContext2D, w: number, h: number) => void; k: string; light?: boolean }) {
  const t = useScreen(1024, Math.round((1024 * h) / w), draw, k);
  return (
    <group position={p} rotation-y={rot}>
      <mesh position-z={0.02} material={light ? M.steel : M.black}><boxGeometry args={[w + 0.08, h + 0.08, 0.05]} /></mesh>
      <mesh position-z={0.05}><planeGeometry args={[w, h]} /><meshBasicMaterial map={t} toneMapped={false} /></mesh>
    </group>
  );
}

function ProjectWall({ data, wallKey }: { data: SceneData; wallKey: string }) {
  const t = useScreen(2048, 1024, (g, w, h) => paintProjectWall(g, w, h, data.wall, data.stats, data.provider), wallKey);
  const critical = (data.wall?.counts?.critical ?? 0) > 0;
  const wood = useMemo(() => mat('walnut', [2, 0.4]), []);
  return (
    <group>
      <group position={[0, 1.95, -15.0]}>
        <mesh material={M.black}><boxGeometry args={[7.7, 3.55, 0.1]} /></mesh>
        <mesh position-z={0.056}><planeGeometry args={[7.5, 3.4]} /><meshBasicMaterial map={t} toneMapped={false} /></mesh>
        <mesh position={[0, 1.86, 0.06]}><boxGeometry args={[7.7, 0.05, 0.02]} /><meshBasicMaterial color={critical ? '#ef4444' : '#38bdf8'} toneMapped={false} /></mesh>
      </group>
      {/* monitoring console */}
      <group position={[0, 0, -13.1]}>
        <RoundedBox args={[4.2, 0.75, 0.7]} radius={0.05} position-y={0.375} castShadow material={M.ceramic} />
        <mesh position={[0, 0.76, 0]} material={wood}><boxGeometry args={[4.3, 0.03, 0.8]} /></mesh>
      </group>
    </group>
  );
}

function MeetingRoom({ data }: { data: SceneData }) {
  const [x, z] = MEETING_TABLE;
  const names = Object.fromEntries(data.agents.map((a) => [a.id, a.name]));
  const key = JSON.stringify(data.meetings);
  const active = data.meetings.some((m) => m.active);
  const top = useMemo(() => mat('walnut', [3, 1.2]), []);
  return (
    <group>
      <RoundedBox args={[6.0, 0.06, 2.2]} radius={0.03} position={[x, 0.75, z]} castShadow receiveShadow material={top} />
      {[-2.3, 2.3].map((dx) => <mesh key={dx} position={[x + dx, 0.37, z]} castShadow material={M.metal}><boxGeometry args={[0.1, 0.74, 1.4]} /></mesh>)}
      <mesh position={[x, 0.785, z]} material={M.black}><boxGeometry args={[0.5, 0.01, 0.16]} /></mesh>
      {MEETING_SEATS.map((s, i) => <OfficeChair key={i} x={s.p[0]} z={s.p[1] + (s.face === 0 ? -0.1 : 0.1)} rot={s.face} color="#4a4f5a" />)}
      <ScreenPanel p={[x, 1.6, -4.93]} rot={0} w={4.0} h={2.25} draw={(g, w, h) => paintMeeting(g, w, h, 'present', data.meetings, names)} k={key} />
      <ScreenPanel p={[-21.86, 1.6, z]} rot={Math.PI / 2} w={2.2} h={1.24} draw={(g, w, h) => paintMeeting(g, w, h, 'agenda', data.meetings, names)} k={key} />
      {/* pendant light */}
      <mesh position={[x, 2.55, z]} material={M.metal}><boxGeometry args={[4.2, 0.05, 0.14]} /></mesh>
      <mesh position={[x, 2.52, z]}><boxGeometry args={[4.1, 0.01, 0.1]} /><meshBasicMaterial color={active ? '#e6fffb' : '#fff3dc'} toneMapped={false} /></mesh>
    </group>
  );
}

function Stool({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position-y={0.68}><cylinderGeometry args={[0.2, 0.2, 0.06, 20]} /><meshStandardMaterial color="#6b4a33" roughness={0.6} /></mesh>
      <mesh position-y={0.34} material={M.metal}><cylinderGeometry args={[0.025, 0.025, 0.66, 8]} /></mesh>
      <mesh position-y={0.3} rotation-x={Math.PI / 2} material={M.metal}><torusGeometry args={[0.15, 0.012, 6, 20]} /></mesh>
      <mesh position-y={0.02} material={M.metal}><cylinderGeometry args={[0.2, 0.22, 0.03, 20]} /></mesh>
    </group>
  );
}
function CoffeeCorner() {
  const counter = useMemo(() => mat('walnut', [4, 0.6]), []), top = useMemo(() => mat('marble', [3, 0.5]), []);
  const sign = useScreen(1024, 256, (g, w, h) => paintSign(g, w, h, 'Coffee Bar', 'Espresso · tea · water'), 'coffee');
  return (
    <group>
      <RoundedBox args={[8, 1.0, 0.85]} radius={0.03} position={[16, 0.5, 8.6]} castShadow receiveShadow material={counter} />
      <mesh position={[16, 1.02, 8.6]} material={top} castShadow><boxGeometry args={[8.15, 0.05, 1.0]} /></mesh>
      {/* espresso machine */}
      <group position={[19.2, 1.045, 8.45]}>
        <RoundedBox args={[0.75, 0.48, 0.5]} radius={0.04} position-y={0.24} castShadow material={M.steel} />
        <mesh position={[0, 0.5, 0]} material={M.black}><boxGeometry args={[0.7, 0.04, 0.45]} /></mesh>
        {[-0.18, 0.18].map((dx) => <group key={dx} position={[dx, 0.18, 0.28]}><mesh material={M.black}><cylinderGeometry args={[0.045, 0.045, 0.05, 14]} /></mesh><mesh position={[0, -0.02, 0.07]} rotation-x={Math.PI / 2} material={M.black}><cylinderGeometry args={[0.012, 0.012, 0.14, 6]} /></mesh></group>)}
        <mesh position={[0.28, 0.36, 0.255]}><circleGeometry args={[0.03, 12]} /><meshBasicMaterial color="#ff8a3d" toneMapped={false} /></mesh>
      </group>
      <group position={[18.3, 1.045, 8.4]}><mesh position-y={0.18} material={M.black}><cylinderGeometry args={[0.1, 0.12, 0.36, 14]} /></mesh><mesh position-y={0.42}><coneGeometry args={[0.1, 0.18, 14]} /><meshStandardMaterial color="#5b3b27" transparent opacity={0.8} /></mesh></group>
      {[13, 13.25, 13.5, 15, 15.25].map((cx, i) => <mesh key={i} position={[cx, 1.1, 8.3]}><cylinderGeometry args={[0.045, 0.038, 0.1, 14]} /><meshStandardMaterial color={i % 2 ? '#e7ded0' : '#2f3135'} roughness={0.35} /></mesh>)}
      {/* fridge + menu */}
      <RoundedBox args={[0.8, 1.9, 0.7]} radius={0.03} position={[21.4, 0.95, 7.0]} castShadow material={M.steel} />
      <mesh position={[16, 2.0, 6.08]}><planeGeometry args={[3.2, 0.8]} /><meshBasicMaterial map={sign} transparent toneMapped={false} /></mesh>
      <mesh position={[16, 1.45, 6.1]} material={M.white}><boxGeometry args={[8, 0.04, 0.35]} /></mesh>
      {/* pendants */}
      {[13.5, 16, 18.5].map((px) => <group key={px} position={[px, 2.3, 8.6]}><mesh position-y={0.3} material={M.metal}><cylinderGeometry args={[0.005, 0.005, 0.6, 4]} /></mesh><mesh material={M.black}><coneGeometry args={[0.18, 0.22, 20, 1, true]} /></mesh><mesh position-y={-0.08}><sphereGeometry args={[0.06, 10, 10]} /><meshBasicMaterial color="#ffd9a0" toneMapped={false} /></mesh></group>)}
      {/* high tables and stools */}
      {[14, 18].map((tx) => <group key={tx}>
        <group position={[tx, 0, 13]}><mesh position-y={1.02}><cylinderGeometry args={[0.55, 0.55, 0.04, 28]} /><meshStandardMaterial map={surface('walnut', [1, 1])} roughness={0.5} /></mesh><mesh position-y={0.51} material={M.metal}><cylinderGeometry args={[0.04, 0.04, 1.0, 10]} /></mesh><mesh position-y={0.02} material={M.metal}><cylinderGeometry args={[0.3, 0.32, 0.03, 20]} /></mesh></group>
        <Stool x={tx + 0.8} z={13.4} /><Stool x={tx - 0.8} z={12.6} />
      </group>)}
    </group>
  );
}

function Sofa({ x, z, rot, color = '#7a6a58' }: { x: number; z: number; rot: number; color?: string }) {
  const fab = useMemo(() => mat('fabric', [3, 1], { color }), [color]);
  return (
    <group position={[x, 0, z]} rotation-y={rot}>
      <RoundedBox args={[4.6, 0.38, 0.95]} radius={0.1} smoothness={3} position-y={0.3} castShadow material={fab} />
      <RoundedBox args={[4.6, 0.6, 0.25]} radius={0.1} smoothness={3} position={[0, 0.72, -0.4]} castShadow material={fab} />
      {[-2.25, 2.25].map((s) => <RoundedBox key={s} args={[0.22, 0.6, 0.95]} radius={0.08} position={[s, 0.42, 0]} castShadow material={fab} />)}
      {[-1.5, 0, 1.5].map((s) => <RoundedBox key={'c' + s} args={[1.4, 0.12, 0.75]} radius={0.05} position={[s, 0.54, 0.05]} material={fab} />)}
      {[-2.1, 2.1].map((s) => [-0.35, 0.35].map((t) => <mesh key={`${s}${t}`} position={[s, 0.06, t]} material={M.metal}><cylinderGeometry args={[0.02, 0.02, 0.12, 6]} /></mesh>))}
    </group>
  );
}
function Lounge() {
  const rug = useMemo(() => mat('carpetWarm', [2, 1.5], { color: '#d8cbbb' }), []);
  const oak = useMemo(() => mat('oak', [1, 0.5]), []), shelf = useMemo(() => mat('walnut', [0.5, 1]), []);
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[-16, 0.015, 10.9]} material={rug} receiveShadow><planeGeometry args={[7, 4.2]} /></mesh>
      <Sofa x={-16} z={LOUNGE_SPOTS[0].p[1] - 0.28} rot={0} />
      <Sofa x={-16.5} z={LOUNGE_SPOTS[3].p[1] + 0.28} rot={Math.PI} color="#55606b" />
      <group position={[-16, 0, 10.9]}>
        <RoundedBox args={[2.2, 0.06, 1.0]} radius={0.02} position-y={0.42} castShadow material={oak} />
        {[[-1, -0.4], [1, -0.4], [-1, 0.4], [1, 0.4]].map(([a, b], i) => <mesh key={i} position={[a, 0.2, b]} material={M.metal}><boxGeometry args={[0.04, 0.4, 0.04]} /></mesh>)}
        <mesh position={[0.5, 0.5, 0]}><cylinderGeometry args={[0.12, 0.1, 0.1, 18]} /><meshStandardMaterial color="#c9b79a" roughness={0.6} /></mesh>
        <mesh position={[-0.5, 0.46, 0.1]} rotation-y={0.3}><boxGeometry args={[0.3, 0.03, 0.22]} /><meshStandardMaterial color="#b45309" /></mesh>
      </group>
      {/* bookshelf + floor lamp */}
      <group position={[-22.55, 0, 11]}>
        <mesh position-y={1.0} material={shelf} castShadow><boxGeometry args={[0.35, 2.0, 2.6]} /></mesh>
        {[0.45, 0.95, 1.45].map((y) => Array.from({ length: 9 }, (_, i) => <mesh key={`${y}${i}`} position={[0.2, y + 0.15, -1.1 + i * 0.27]}><boxGeometry args={[0.05, 0.28, 0.2]} /><meshStandardMaterial color={['#334155', '#b45309', '#e5e7eb', '#065f46', '#7c2d12'][(i + y * 10) % 5]} roughness={0.8} /></mesh>))}
      </group>
      <group position={[-20.8, 0, 8.6]}>
        <mesh position-y={0.02} material={M.metal}><cylinderGeometry args={[0.18, 0.2, 0.03, 18]} /></mesh>
        <mesh position-y={0.8} material={M.metal}><cylinderGeometry args={[0.012, 0.012, 1.6, 6]} /></mesh>
        <mesh position-y={1.65}><cylinderGeometry args={[0.18, 0.24, 0.3, 20, 1, true]} /><meshStandardMaterial color="#f5ead6" side={THREE.DoubleSide} emissive="#ffd59a" emissiveIntensity={0.6} /></mesh>
      </group>
    </group>
  );
}

function Armchair({ x, z, rot }: { x: number; z: number; rot: number }) {
  const fab = useMemo(() => mat('fabric', [1, 1], { color: '#a3a7ad' }), []);
  return (
    <group position={[x, 0, z]} rotation-y={rot}>
      <RoundedBox args={[0.85, 0.35, 0.8]} radius={0.1} position-y={0.32} castShadow material={fab} />
      <RoundedBox args={[0.85, 0.5, 0.18]} radius={0.08} position={[0, 0.66, -0.32]} castShadow material={fab} />
      {[-0.4, 0.4].map((s) => <mesh key={s} position={[s, 0.1, 0]} material={M.metal}><boxGeometry args={[0.03, 0.2, 0.7]} /></mesh>)}
    </group>
  );
}
function Reception() {
  const desk = useMemo(() => mat('walnut', [2, 0.4]), []), top = useMemo(() => mat('marble', [2, 0.4]), []);
  const slats = useMemo(() => mat('oak', [1, 1.5], { color: '#d9c6a6' }), []);
  const brand = useScreen(1024, 320, (g, w, h) => paintSign(g, w, h, 'PKM-PI HQ', 'Universitas Gunadarma · Virtual Office'), 'brand');
  return (
    <group>
      {/* branding wall behind the desk (wood slats + backlit letters, both faces) */}
      <group position={[0, 0, 9.4]}>
        <mesh position-y={1.3} castShadow material={slats}><boxGeometry args={[4.8, 2.6, 0.12]} /></mesh>
        {Array.from({ length: 24 }, (_, i) => <mesh key={i} position={[-2.3 + i * 0.2, 1.3, 0.07]} material={M.ceramic}><boxGeometry args={[0.02, 2.6, 0.02]} /></mesh>)}
        <mesh position={[0, 1.6, 0.085]}><planeGeometry args={[3.6, 1.12]} /><meshBasicMaterial map={brand} transparent toneMapped={false} /></mesh>
        <mesh position={[0, 1.6, -0.065]} rotation-y={Math.PI}><planeGeometry args={[3.6, 1.12]} /><meshBasicMaterial map={brand} transparent toneMapped={false} /></mesh>
      </group>
      {/* reception desk, facing the entrance */}
      <RoundedBox args={[3.6, 1.05, 0.7]} radius={0.06} position={[0, 0.525, 11.4]} castShadow receiveShadow material={desk} />
      <mesh position={[0, 1.08, 11.4]} material={top} castShadow><boxGeometry args={[3.7, 0.04, 0.8]} /></mesh>
      <mesh position={[0, 0.25, 11.77]}><boxGeometry args={[3.4, 0.03, 0.01]} /><meshBasicMaterial color="#ffd9a0" toneMapped={false} /></mesh>
      <OfficeChair x={0} z={10.6} rot={0} />
      <mesh position={[-0.6, 1.0, 11.15]} rotation-y={Math.PI} material={M.black}><boxGeometry args={[0.5, 0.3, 0.02]} /></mesh>
      {/* waiting area */}
      <Armchair x={-3.4} z={12.4} rot={Math.PI / 2} /><Armchair x={-3.4} z={13.7} rot={Math.PI / 2} />
      <mesh position={[-2.4, 0.22, 13.05]} material={M.white}><cylinderGeometry args={[0.35, 0.35, 0.44, 24]} /></mesh>
      <Armchair x={3.4} z={13.0} rot={-Math.PI / 2} />
      {/* glass entrance doors in the facade */}
      <group position={[0, 0, 15]}>
        {[-0.62, 0.62].map((dx, i) => <group key={dx} position={[dx + (i ? 0.6 : -0.6), 0, 0]} rotation-y={i ? -0.5 : 0.5}>
          <mesh position={[i ? -0.6 : 0.6, 1.15, 0]} material={M.glass}><boxGeometry args={[1.2, 2.3, 0.03]} /></mesh>
          {[0, 1.2].map((fx) => <mesh key={fx} position={[i ? -fx : fx, 1.15, 0]} material={M.metal}><boxGeometry args={[0.04, 2.32, 0.05]} /></mesh>)}
          {[0.02, 2.29].map((fy) => <mesh key={fy} position={[i ? -0.6 : 0.6, fy, 0]} material={M.metal}><boxGeometry args={[1.22, 0.05, 0.05]} /></mesh>)}
          <mesh position={[i ? -1.1 : 1.1, 1.1, 0.05]} material={M.steel}><boxGeometry args={[0.03, 0.6, 0.03]} /></mesh>
        </group>)}
        {[-1.3, 1.3].map((x) => <mesh key={x} position={[x, WALL_H / 2, 0]} material={M.metal}><boxGeometry args={[0.1, WALL_H, 0.12]} /></mesh>)}
        <GlassWall from={[-5, 0]} to={[-1.3, 0]} /><GlassWall from={[1.3, 0]} to={[5, 0]} />
      </group>
    </group>
  );
}

function Collab() {
  const top = useMemo(() => mat('oak', [1.2, 1.2]), []);
  const wb = useScreen(1024, 512, (g, w, h) => { g.fillStyle = '#f8f8f5'; g.fillRect(0, 0, w, h); g.fillStyle = '#1f2937'; g.font = '600 46px Inter, Arial'; g.fillText('Ideas board', 40, 70); g.font = '400 30px Inter, Arial'; g.fillStyle = '#6b7280'; g.fillText('Sticky notes are written by the team in person.', 40, 130); }, 'wb');
  return (
    <group>
      <mesh position={[0, 0.74, -1]} castShadow receiveShadow material={top}><cylinderGeometry args={[1.4, 1.4, 0.05, 40]} /></mesh>
      <mesh position={[0, 0.37, -1]} material={M.metal}><cylinderGeometry args={[0.08, 0.12, 0.72, 12]} /></mesh>
      <mesh position={[0, 0.02, -1]} material={M.metal}><cylinderGeometry args={[0.5, 0.55, 0.04, 24]} /></mesh>
      {[[-4, 1.5, 0.8], [3.6, -3.4, -2.4], [4.2, 1.6, -0.6]].map(([x, z, r], i) => <Armchair key={i} x={x} z={z} rot={r} />)}
      <group position={[5.6, 0, -1]} rotation-y={-Math.PI / 2}>
        <mesh position-y={1.3}><planeGeometry args={[3.2, 1.6]} /><meshBasicMaterial map={wb} toneMapped={false} /></mesh>
        <mesh position={[0, 1.3, -0.02]} material={M.steel}><boxGeometry args={[3.3, 1.7, 0.03]} /></mesh>
        {[-1.4, 1.4].map((x) => <mesh key={x} position={[x, 0.5, -0.04]} material={M.metal}><boxGeometry args={[0.04, 1.0, 0.04]} /></mesh>)}
        {['#fde68a', '#bfdbfe', '#fecaca', '#bbf7d0', '#fde68a'].map((c, i) => <mesh key={i} position={[-1.0 + i * 0.45, 1.05 + (i % 2) * 0.25, 0.005]}><planeGeometry args={[0.3, 0.3]} /><meshStandardMaterial color={c} /></mesh>)}
      </group>
    </group>
  );
}

function Plant({ x, z, small, y = 0 }: { x: number; z: number; small?: boolean; y?: number }) {
  const s = small ? 0.45 : 1;
  const leaves = useMemo(() => Array.from({ length: small ? 6 : 11 }, (_, i) => ({ a: (i / (small ? 6 : 11)) * Math.PI * 2 + (i % 2) * 0.3, tilt: 0.25 + (i % 3) * 0.18, h: 0.5 + (i % 4) * 0.12 })), [small]);
  return (
    <group position={[x, y, z]} scale={s}>
      <mesh position-y={0.28} castShadow material={M.ceramic}><cylinderGeometry args={[0.26, 0.2, 0.56, 20]} /></mesh>
      <mesh position-y={0.55} material={M.soil}><cylinderGeometry args={[0.24, 0.24, 0.02, 16]} /></mesh>
      {leaves.map((l, i) => (
        <group key={i} position-y={0.56} rotation-y={l.a}>
          <mesh position={[0, l.h * 0.5, 0.06 + l.tilt * 0.25]} rotation-x={l.tilt} castShadow material={i % 2 ? M.leaf : M.leaf2} scale={[0.09, l.h * 0.55, 0.018]}><sphereGeometry args={[1, 10, 8]} /></mesh>
        </group>
      ))}
    </group>
  );
}
/** Floor plants: two instanced meshes (pots + leaves) instead of ~180 separate meshes. */
function Plants() {
  const spots: V2[] = [[-22.2, -7.4], [-4.5, -7.6], [4.5, -7.6], [22.2, -7.4], [-9.4, 14.4], [9.4, 14.4], [-4.4, 9.0], [4.4, 9.0], [-5.6, 2.4], [5.6, 2.4], [-21.4, -4.4], [21.4, -4.4], [-12.8, -14.3], [12.6, -14.3]];
  const pots = useRef<THREE.InstancedMesh>(null!); const leaves = useRef<THREE.InstancedMesh>(null!);
  const LEAVES = 11;
  useEffect(() => {
    const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const e = new THREE.Euler(); const col = new THREE.Color();
    spots.forEach(([x, z], i) => {
      pots.current.setMatrixAt(i, m.compose(new THREE.Vector3(x, 0.28, z), q.identity(), new THREE.Vector3(1, 1, 1)));
      for (let k = 0; k < LEAVES; k++) {
        const a = (k / LEAVES) * Math.PI * 2 + (k % 2) * 0.3, tilt = 0.25 + (k % 3) * 0.18, h = 0.5 + (k % 4) * 0.12;
        const local = new THREE.Vector3(0, h * 0.5, 0.06 + tilt * 0.25).applyEuler(new THREE.Euler(0, a, 0));
        q.setFromEuler(e.set(tilt, a, 0, 'YXZ'));
        leaves.current.setMatrixAt(i * LEAVES + k, m.compose(new THREE.Vector3(x + local.x, 0.56 + local.y, z + local.z), q, new THREE.Vector3(0.09, h * 0.55, 0.018)));
        leaves.current.setColorAt(i * LEAVES + k, col.set(k % 2 ? '#3f7a4a' : '#4f9358'));
      }
    });
    pots.current.instanceMatrix.needsUpdate = true; leaves.current.instanceMatrix.needsUpdate = true;
    if (leaves.current.instanceColor) leaves.current.instanceColor.needsUpdate = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <group>
      <instancedMesh ref={pots} args={[undefined as any, undefined as any, spots.length]} castShadow material={M.ceramic}><cylinderGeometry args={[0.26, 0.2, 0.56, 20]} /></instancedMesh>
      <instancedMesh ref={leaves} args={[undefined as any, undefined as any, spots.length * LEAVES]} castShadow><sphereGeometry args={[1, 10, 8]} /><meshStandardMaterial roughness={0.7} /></instancedMesh>
    </group>
  );
}
