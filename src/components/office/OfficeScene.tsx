'use client';
import type React from 'react';
import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, OrbitControls, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { ROOMS, workstation, MEETING_TABLE, MEETING_SEATS, LOUNGE_SPOTS, type Room } from '@/lib/office/layout';
import { Character, STATUS_COLOR, type IdleHub, type OfficeAgent } from './Character';

export interface SceneData {
  recentEvents?: { id: number; agentId: string; type: string; message: string; at: string }[];
  agents: OfficeAgent[];
  meetings: { id: number; title: string; topic: string; active: boolean; agentIds: string[]; startAt: string }[];
  provider: { ready: boolean; reason: string };
  stats: { openTasks: number; doneTasks: number; blocked: number; proposalFinal: number; proposalTotal: number; approvals: number };
}

export function OfficeScene({ data, selected, onSelect, focusRoom, onRoom }: {
  data: SceneData; selected: string | null; onSelect: (id: string) => void; focusRoom: string | null; onRoom: (id: string) => void;
}) {
  const hub = useMemo<IdleHub>(() => ({ idle: new Map(), pairs: 0 }), []);
  return (
    <Canvas shadows dpr={[1, 1.75]} camera={{ position: [0, 21, 21], fov: 45 }} onPointerMissed={() => onSelect('')}>
      <color attach="background" args={['#0c0f1c']} />
      <fog attach="fog" args={['#0c0f1c', 55, 95]} />
      <hemisphereLight args={['#dfe6ff', '#3a3346', 1.0]} />
      <ambientLight intensity={0.35} />
      <directionalLight position={[18, 30, 14]} intensity={2.1} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004}
        shadow-camera-left={-30} shadow-camera-right={30} shadow-camera-top={24} shadow-camera-bottom={-24} />
      <pointLight position={[0, 6, -11]} color="#5aa0ff" intensity={18} distance={16} />
      <pointLight position={[16, 5, 11]} color="#ffb070" intensity={14} distance={14} />
      <pointLight position={[-16, 5, 11]} color="#ffd59a" intensity={12} distance={14} />

      <Floor onRoom={onRoom} />
      <Walls />
      {ROOMS.filter((r) => r.ownerAgent).map((r) => (
        <Workstation key={r.id} room={r} agent={data.agents.find((a) => a.id === r.ownerAgent)} onSelect={onSelect} />
      ))}
      <MeetingRoom active={data.meetings.find((m) => m.active)} />
      <CoffeeCorner />
      <Lounge />
      <Reception />
      <Collab />
      <MonitorWall data={data} />
      <Plants />

      {data.agents.map((a) => <Character key={a.id} agent={a} selected={selected === a.id} onSelect={onSelect} hub={hub} />)}

      <CameraRig focusRoom={focusRoom} focusAgent={selected} />
    </Canvas>
  );
}

// ---------------- camera ----------------
function CameraRig({ focusRoom, focusAgent }: { focusRoom: string | null; focusAgent: string | null }) {
  const controls = useRef<any>(null);
  const { camera, size } = useThree();
  const goal = useRef<{ target: THREE.Vector3; pos: THREE.Vector3 } | null>(null);
  const aspect = size.width / Math.max(1, size.height);
  useEffect(() => {
    const room = ROOMS.find((r) => r.id === focusRoom) ?? (focusAgent ? ROOMS.find((r) => r.ownerAgent === focusAgent) : undefined);
    if (!room) {
      // Fit most of the 46 m wide floor whatever the canvas shape, without making characters tiny.
      const hfov = Math.atan(Math.tan(THREE.MathUtils.degToRad(22.5)) * aspect);
      const d = THREE.MathUtils.clamp(19 / Math.tan(hfov), 26, 44);
      goal.current = { target: new THREE.Vector3(0, 0, -1.5), pos: new THREE.Vector3(0, d * 0.74, -1.5 + d * 0.67) };
      return;
    }
    const cx = (room.x[0] + room.x[1]) / 2, cz = (room.z[0] + room.z[1]) / 2;
    goal.current = { target: new THREE.Vector3(cx, 0.8, cz), pos: new THREE.Vector3(cx, 11, cz + 13) };
  }, [focusRoom, focusAgent, aspect]);
  useFrame((_, dt) => {
    const g = goal.current; if (!g || !controls.current) return;
    const k = 1 - Math.exp(-dt * 3);
    controls.current.target.lerp(g.target, k); camera.position.lerp(g.pos, k);
    if (camera.position.distanceTo(g.pos) < 0.05) goal.current = null;
    controls.current.update();
  });
  return <OrbitControls ref={controls} makeDefault enableDamping maxPolarAngle={1.32} minDistance={6} maxDistance={70} onStart={() => (goal.current = null)} />;
}

// ---------------- architecture ----------------
function Floor({ onRoom }: { onRoom: (id: string) => void }) {
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} receiveShadow position-y={-0.01}><planeGeometry args={[50, 36]} /><meshStandardMaterial color="#2b3150" roughness={0.95} /></mesh>
      {ROOMS.map((r) => (
        <mesh key={r.id} rotation-x={-Math.PI / 2} position={[(r.x[0] + r.x[1]) / 2, 0.005, (r.z[0] + r.z[1]) / 2]} receiveShadow
          onDoubleClick={(e) => { e.stopPropagation(); onRoom(r.id); }}>
          <planeGeometry args={[r.x[1] - r.x[0] - 0.15, r.z[1] - r.z[0] - 0.15]} />
          <meshStandardMaterial color={new THREE.Color(r.floor).offsetHSL(0, 0, 0.08)} roughness={0.85} />
        </mesh>
      ))}
      {ROOMS.map((r) => (
        <Html key={r.id + 'l'} position={[r.x[0] + 0.4, 0.05, r.z[1] - 0.4]} transform rotation-x={-Math.PI / 2} scale={0.55} style={{ pointerEvents: 'none' }}>
          <div className="whitespace-nowrap text-[22px] font-semibold uppercase tracking-widest text-white/35">{r.name}</div>
        </Html>
      ))}
    </group>
  );
}

function Wall({ from, to, h = 1.3, glass = true }: { from: [number, number]; to: [number, number]; h?: number; glass?: boolean }) {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const ang = Math.atan2(to[1] - from[1], to[0] - from[0]);
  return (
    <mesh position={[(from[0] + to[0]) / 2, h / 2, (from[1] + to[1]) / 2]} rotation-y={-ang} castShadow={!glass} receiveShadow>
      <boxGeometry args={[len, h, glass ? 0.06 : 0.25]} />
      {glass ? <meshStandardMaterial color="#9fc3ff" transparent opacity={0.16} roughness={0.1} metalness={0.2} /> : <meshStandardMaterial color="#262c44" roughness={0.9} />}
    </mesh>
  );
}

function Walls() {
  const seg: React.JSX.Element[] = [];
  // outer walls
  seg.push(<Wall key="ob" from={[-23, -15.2]} to={[23, -15.2]} h={3.2} glass={false} />, <Wall key="ol" from={[-23, -15.2]} to={[-23, 15.5]} h={3.2} glass={false} />, <Wall key="or" from={[23, -15.2]} to={[23, 15.5]} h={3.2} glass={false} />);
  // glass partitions with door gaps (gap of 2.4 around each door)
  for (const r of ROOMS) {
    if (r.id === 'monitor' || r.id === 'collab' || r.id === 'reception') continue;
    const [x0, x1] = r.x, [z0, z1] = r.z; const [dx, dz] = r.door; const gap = 1.2;
    const sides: [[number, number], [number, number]][] = [[[x0, z1], [x1, z1]], [[x0, z0], [x0, z1]], [[x1, z0], [x1, z1]]];
    if (r.z[0] > -15) sides.push([[x0, z0], [x1, z0]]);
    for (const [a, b] of sides) {
      const horizontal = a[1] === b[1];
      const onDoor = horizontal ? Math.abs(a[1] - dz) < 0.01 && dx > a[0] && dx < b[0] : Math.abs(a[0] - dx) < 0.01 && dz > a[1] && dz < b[1];
      if (Math.abs(a[0]) >= 22.9 && !horizontal) continue;
      if (!onDoor) { seg.push(<Wall key={`${r.id}${a}${b}`} from={a} to={b} />); continue; }
      if (horizontal) { seg.push(<Wall key={`${r.id}a${a}`} from={a} to={[dx - gap, a[1]]} />, <Wall key={`${r.id}b${b}`} from={[dx + gap, a[1]]} to={b} />); }
      else { seg.push(<Wall key={`${r.id}a${a}`} from={a} to={[a[0], dz - gap]} />, <Wall key={`${r.id}b${b}`} from={[a[0], dz + gap]} to={b} />); }
    }
  }
  return <group>{seg}</group>;
}

// ---------------- furniture ----------------
function Desk({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]}>
      <RoundedBox args={[2.2, 0.08, 1.0]} radius={0.03} position-y={0.78} castShadow receiveShadow><meshStandardMaterial color="#c9a57a" roughness={0.6} /></RoundedBox>
      {[[-1, -0.4], [1, -0.4], [-1, 0.4], [1, 0.4]].map(([a, b], i) => <mesh key={i} position={[a, 0.38, b]} castShadow><boxGeometry args={[0.06, 0.76, 0.06]} /><meshStandardMaterial color="#3b3f52" /></mesh>)}
    </group>
  );
}
function Chair({ x, z, rot = 0, color = '#2f3550' }: { x: number; z: number; rot?: number; color?: string }) {
  return (
    <group position={[x, 0, z]} rotation-y={rot}>
      <RoundedBox args={[0.6, 0.1, 0.6]} radius={0.04} position-y={0.48} castShadow><meshStandardMaterial color={color} /></RoundedBox>
      <RoundedBox args={[0.6, 0.6, 0.08]} radius={0.04} position={[0, 0.82, -0.28]} castShadow><meshStandardMaterial color={color} /></RoundedBox>
      <mesh position-y={0.24}><cylinderGeometry args={[0.04, 0.04, 0.45, 8]} /><meshStandardMaterial color="#444" /></mesh>
      <mesh position-y={0.03}><cylinderGeometry args={[0.3, 0.3, 0.04, 16]} /><meshStandardMaterial color="#333" /></mesh>
    </group>
  );
}

function Workstation({ room, agent, onSelect }: { room: Room; agent?: OfficeAgent; onSelect: (id: string) => void }) {
  const ws = workstation(room.ownerAgent!);
  const working = agent && (agent.status === 'WORKING' || agent.status === 'RESEARCHING');
  const screenColor = working ? STATUS_COLOR[agent!.status] : '#1d2133';
  return (
    <group onClick={(e) => { e.stopPropagation(); if (room.ownerAgent) onSelect(room.ownerAgent); }}>
      <Desk x={ws.desk[0]} z={ws.desk[1]} />
      <Chair x={ws.chair[0]} z={ws.chair[1] - 0.05} />
      {/* laptop: screen faces the seated agent */}
      <group position={[ws.desk[0], 0.83, ws.desk[1] - 0.05]}>
        <mesh castShadow><boxGeometry args={[0.7, 0.03, 0.45]} /><meshStandardMaterial color="#b8bcc8" metalness={0.6} roughness={0.3} /></mesh>
        <group position={[0, 0.22, 0.22]} rotation-x={0.25}>
          <mesh><boxGeometry args={[0.7, 0.45, 0.02]} /><meshStandardMaterial color="#b8bcc8" metalness={0.6} roughness={0.3} /></mesh>
          <mesh position-z={-0.012}><planeGeometry args={[0.64, 0.4]} /><meshStandardMaterial color={screenColor} emissive={screenColor} emissiveIntensity={working ? 0.9 : 0.1} side={THREE.DoubleSide} /></mesh>
        </group>
      </group>
      {/* monitor */}
      <group position={[ws.desk[0] + 0.75, 0.82, ws.desk[1] + 0.25]}>
        <mesh position-y={0.25}><boxGeometry args={[0.05, 0.5, 0.05]} /><meshStandardMaterial color="#333" /></mesh>
        <mesh position-y={0.58} castShadow><boxGeometry args={[0.8, 0.48, 0.04]} /><meshStandardMaterial color="#20232f" /></mesh>
      </group>
      {/* accessories */}
      <mesh position={[ws.desk[0] - 0.85, 0.9, ws.desk[1] + 0.2]}><cylinderGeometry args={[0.06, 0.05, 0.14, 12]} /><meshStandardMaterial color="#e9e1d4" /></mesh>
      <mesh position={[ws.desk[0] - 0.55, 0.84, ws.desk[1] + 0.15]} rotation-y={0.3}><boxGeometry args={[0.32, 0.04, 0.24]} /><meshStandardMaterial color="#f2f2f2" /></mesh>
      {/* nameplate on the front of the desk */}
      <mesh position={[ws.desk[0], 0.64, ws.desk[1] + 0.51]}><boxGeometry args={[1.3, 0.22, 0.02]} /><meshStandardMaterial color="#efe3c8" /></mesh>
      <Html position={[ws.desk[0], 0.64, ws.desk[1] + 0.53]} transform scale={0.16} style={{ pointerEvents: 'none' }}>
        <div className="whitespace-nowrap px-2 text-center text-[42px] font-bold leading-none text-[#3b2f20]">{agent?.name ?? ''}<span className="ml-3 text-[28px] font-medium text-[#6b5a44]">{room.name}</span></div>
      </Html>
      {/* laptop interface: the real task from the job queue */}
      {working && agent?.currentJob && (
        <Html position={[ws.desk[0] + 2.1, 1.45, ws.desk[1]]} center distanceFactor={12} style={{ pointerEvents: 'none' }}>
          <div className="w-[190px] rounded-md border border-white/20 bg-[#0b1020]/95 p-2 font-mono text-[10px] text-[#9fd1ff] shadow-xl">
            <div className="mb-1 flex items-center gap-1 text-[9px] text-white/50"><span className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: STATUS_COLOR[agent.status] }} />JOB-{String(agent.currentJob.id).padStart(3, '0')} · {agent.status === 'RESEARCHING' ? 'research' : 'working'}</div>
            <div className="line-clamp-3 text-white/90">{agent.currentJob.prompt}</div>
          </div>
        </Html>
      )}
    </group>
  );
}

function MeetingRoom({ active }: { active?: { title: string; topic: string } }) {
  const [x, z] = MEETING_TABLE;
  return (
    <group>
      <RoundedBox args={[6.2, 0.1, 2.4]} radius={0.05} position={[x, 0.76, z]} castShadow receiveShadow><meshStandardMaterial color="#e8e2d6" roughness={0.4} /></RoundedBox>
      <mesh position={[x, 0.38, z]}><boxGeometry args={[4, 0.7, 0.4]} /><meshStandardMaterial color="#444b66" /></mesh>
      {MEETING_SEATS.map((s, i) => <Chair key={i} x={s.p[0]} z={s.p[1] + (s.face === 0 ? -0.05 : 0.05)} rot={s.face} color="#3d4f7a" />)}
      <mesh position={[x, 1.7, -4.9]}><boxGeometry args={[4.2, 2.1, 0.08]} /><meshStandardMaterial color="#111522" emissive="#1e3a6a" emissiveIntensity={active ? 0.6 : 0.1} /></mesh>
      {active && <Html position={[x, 1.7, -4.84]} transform scale={0.32} style={{ pointerEvents: 'none' }}>
        <div className="w-[560px] p-6 text-center text-white">
          <div className="text-sm uppercase tracking-[0.3em] text-sky-300/80">{active ? 'Meeting in progress' : 'Meeting room'}</div>
          <div className="mt-2 text-3xl font-semibold">{active?.title ?? 'No meeting right now'}</div>
          {active?.topic && <div className="mt-2 text-lg text-white/70">{active.topic}</div>}
        </div>
      </Html>}
    </group>
  );
}

function CoffeeCorner() {
  return (
    <group>
      <RoundedBox args={[8, 1.05, 1]} radius={0.05} position={[16, 0.52, 8.6]} castShadow receiveShadow><meshStandardMaterial color="#6b4a33" /></RoundedBox>
      <RoundedBox args={[8.2, 0.08, 1.2]} radius={0.03} position={[16, 1.08, 8.6]}><meshStandardMaterial color="#e7e0d4" /></RoundedBox>
      <group position={[19.5, 1.12, 8.6]}>
        <RoundedBox args={[0.8, 0.9, 0.6]} radius={0.06} position-y={0.45} castShadow><meshStandardMaterial color="#2b2b30" metalness={0.5} /></RoundedBox>
        <mesh position={[0, 0.6, 0.31]}><circleGeometry args={[0.12, 16]} /><meshStandardMaterial color="#ff8a3d" emissive="#ff8a3d" emissiveIntensity={1} /></mesh>
      </group>
      {[13, 15, 17].map((x) => <mesh key={x} position={[x, 1.17, 8.4]}><cylinderGeometry args={[0.07, 0.06, 0.14, 12]} /><meshStandardMaterial color="#f5efe6" /></mesh>)}
      {[14, 18].map((x) => <group key={x} position={[x, 0, 13]}><mesh position-y={0.75}><cylinderGeometry args={[0.7, 0.7, 0.06, 24]} /><meshStandardMaterial color="#d9c6a6" /></mesh><mesh position-y={0.37}><cylinderGeometry args={[0.06, 0.06, 0.74, 8]} /><meshStandardMaterial color="#333" /></mesh></group>)}
    </group>
  );
}

function Sofa({ x, z, rot }: { x: number; z: number; rot: number }) {
  return (
    <group position={[x, 0, z]} rotation-y={rot}>
      <RoundedBox args={[5, 0.45, 1.1]} radius={0.12} position-y={0.3} castShadow><meshStandardMaterial color="#c0705a" /></RoundedBox>
      <RoundedBox args={[5, 0.8, 0.3]} radius={0.12} position={[0, 0.7, -0.45]} castShadow><meshStandardMaterial color="#b0624d" /></RoundedBox>
    </group>
  );
}
function Lounge() {
  return (
    <group>
      <Sofa x={-16} z={LOUNGE_SPOTS[0].p[1] - 0.25} rot={0} />
      <Sofa x={-16.5} z={LOUNGE_SPOTS[3].p[1] + 0.25} rot={Math.PI} />
      <RoundedBox args={[2.4, 0.3, 1.1]} radius={0.06} position={[-16, 0.3, 10.9]} castShadow><meshStandardMaterial color="#e5d7bd" /></RoundedBox>
      <mesh position={[-21.5, 0.02, 11]} rotation-x={-Math.PI / 2}><circleGeometry args={[1, 24]} /><meshStandardMaterial color="#5a4a3a" /></mesh>
    </group>
  );
}
function Reception() {
  return (
    <group>
      <RoundedBox args={[5, 1.1, 1]} radius={0.1} position={[0, 0.55, 11.5]} castShadow receiveShadow><meshStandardMaterial color="#f2f2f5" /></RoundedBox>
      <mesh position={[0, 0.6, 12.02]}><boxGeometry args={[4, 0.25, 0.02]} /><meshStandardMaterial color="#5b85f5" emissive="#5b85f5" emissiveIntensity={0.7} /></mesh>
      <Html position={[0, 2.4, 13.8]} transform scale={0.5} style={{ pointerEvents: 'none' }}>
        <div className="whitespace-nowrap text-center text-white"><div className="text-4xl font-bold tracking-wide">PKM-PI <span className="text-sky-300">HQ</span></div><div className="text-base text-white/60">Universitas Gunadarma · Virtual Office</div></div>
      </Html>
    </group>
  );
}
function Collab() {
  return (
    <group>
      <mesh position={[0, 0.74, -1]} castShadow receiveShadow><cylinderGeometry args={[1.5, 1.5, 0.08, 32]} /><meshStandardMaterial color="#d8cdb8" /></mesh>
      <mesh position={[0, 0.37, -1]}><cylinderGeometry args={[0.12, 0.2, 0.74, 12]} /><meshStandardMaterial color="#333" /></mesh>
      {[[-4, 1.5], [3.5, -3.5]].map(([x, z], i) => <mesh key={i} position={[x, 0.5, z]} castShadow><boxGeometry args={[1.2, 1, 0.8]} /><meshStandardMaterial color="#3d6b62" /></mesh>)}
      <mesh position={[5.7, 1.1, -1]} rotation-y={-Math.PI / 2}><boxGeometry args={[3.5, 1.8, 0.05]} /><meshStandardMaterial color="#f7f7f2" /></mesh>
    </group>
  );
}
function Plants() {
  const spots: [number, number][] = [[-22, -7.2], [-4.4, -7.4], [4.4, -7.4], [22, -7.2], [-9.4, 14.5], [9.4, 14.5], [-5.6, 14.5], [5.6, 14.5]];
  return (
    <group>
      {spots.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh position-y={0.25} castShadow><cylinderGeometry args={[0.28, 0.22, 0.5, 14]} /><meshStandardMaterial color="#e3ddd2" /></mesh>
          <mesh position-y={0.85} castShadow><icosahedronGeometry args={[0.5, 1]} /><meshStandardMaterial color="#3f8f5a" flatShading /></mesh>
        </group>
      ))}
    </group>
  );
}

function MonitorWall({ data }: { data: SceneData }) {
  const s = data.stats;
  const counts = data.agents.reduce((m, a) => ((m[a.status] = (m[a.status] ?? 0) + 1), m), {} as Record<string, number>);
  return (
    <group position={[0, 0, -14.9]}>
      <mesh position-y={1.9}><boxGeometry args={[7.4, 3.2, 0.1]} /><meshStandardMaterial color="#0b0f1d" emissive="#132548" emissiveIntensity={0.5} /></mesh>
      <Html position={[0, 1.9, 0.07]} transform scale={0.35} style={{ pointerEvents: 'none' }}>
        <div className="w-[880px] p-6 font-sans text-white">
          <div className="flex items-center justify-between"><div className="text-lg uppercase tracking-[0.3em] text-sky-300/80">Central monitoring</div>
            <div className={`rounded-full px-3 py-1 text-sm ${data.provider.ready ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>AI {data.provider.ready ? `online · ${data.provider.reason}` : 'provider unavailable'}</div></div>
          <div className="mt-5 grid grid-cols-4 gap-4 text-center">
            {[['Open tasks', s.openTasks], ['Done', s.doneTasks], ['Blocked', s.blocked], ['Approvals', s.approvals]].map(([l, v]) => (
              <div key={l as string} className="rounded-xl bg-white/5 p-4"><div className="text-5xl font-bold">{v}</div><div className="mt-1 text-sm text-white/60">{l}</div></div>
            ))}
          </div>
          <div className="mt-5 text-sm text-white/60">Proposal sections final: {s.proposalFinal}/{s.proposalTotal}</div>
          <div className="mt-2 h-3 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-gradient-to-r from-sky-400 to-emerald-400" style={{ width: `${s.proposalTotal ? (s.proposalFinal / s.proposalTotal) * 100 : 0}%` }} /></div>
          <div className="mt-4 flex flex-wrap gap-3 text-sm">{Object.entries(counts).map(([k, v]) => <span key={k} className="rounded-full bg-white/5 px-3 py-1"><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: STATUS_COLOR[k] }} />{k.replace('_', ' ')} · {v}</span>)}</div>
        </div>
      </Html>
    </group>
  );
}
