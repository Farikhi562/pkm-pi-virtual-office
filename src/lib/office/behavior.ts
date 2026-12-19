/**
 * Character state machine. Business statuses come only from the server (real agent state).
 * Idle activities are visual variety and never imply work is happening.
 */
import { AGENT_ORDER, CHAT_PAIRS, COFFEE_SPOTS, COLLAB_SPOTS, LOUNGE_SPOTS, MEETING_SEATS, workstation, type V2 } from './layout';

export type BusinessStatus = 'IDLE' | 'WORKING' | 'RESEARCHING' | 'MEETING' | 'WAITING_APPROVAL' | 'BLOCKED' | 'COMPLETED';
export type Activity =
  | 'walk' | 'sit_work' | 'sit_research' | 'meet_sit' | 'wait' | 'blocked' | 'cheer'
  | 'drink' | 'sit_relax' | 'stretch' | 'read' | 'chat' | 'stand';

export interface Plan { target: V2; face: number; activity: Activity; duration: number | null; label: string }

export const SITTING: Activity[] = ['sit_work', 'sit_research', 'meet_sit', 'sit_relax'];

const idx = (agentId: string) => Math.max(0, AGENT_ORDER.indexOf(agentId as any));

/** Plan dictated by the real business status. Returns null for IDLE (the idle chooser decides). */
export function planForStatus(agentId: string, status: BusinessStatus): Plan | null {
  const ws = workstation(agentId);
  switch (status) {
    case 'WORKING': return { target: ws.chair, face: 0, activity: 'sit_work', duration: null, label: 'Working at desk' };
    case 'RESEARCHING': return { target: ws.chair, face: 0, activity: 'sit_research', duration: null, label: 'Researching' };
    case 'MEETING': { const s = MEETING_SEATS[idx(agentId) % MEETING_SEATS.length]; return { target: s.p, face: s.face, activity: 'meet_sit', duration: null, label: 'In a meeting' }; }
    case 'WAITING_APPROVAL': return { target: ws.stand, face: 0, activity: 'wait', duration: null, label: 'Waiting for approval' };
    case 'BLOCKED': return { target: ws.stand, face: 0, activity: 'blocked', duration: null, label: 'Blocked' };
    case 'COMPLETED': return { target: ws.stand, face: 0, activity: 'cheer', duration: 3, label: 'Task completed' };
    default: return null;
  }
}

export type Rng = () => number;

/** Controlled idle routine: one calm activity at a time, 8–16 s each, with a fixed spot per agent so characters do not pile up. */
export function chooseIdle(agentId: string, rng: Rng, opts: { chatPartnerSlot?: { pair: number; side: 0 | 1 } | null; previous?: Activity } = {}): Plan {
  const i = idx(agentId);
  const duration = 8 + Math.floor(rng() * 9);
  if (opts.chatPartnerSlot) {
    const [a, b] = CHAT_PAIRS[opts.chatPartnerSlot.pair % CHAT_PAIRS.length];
    const me = opts.chatPartnerSlot.side === 0 ? a : b; const other = opts.chatPartnerSlot.side === 0 ? b : a;
    return { target: me, face: Math.atan2(other[0] - me[0], other[1] - me[1]), activity: 'chat', duration, label: 'Chatting' };
  }
  const options: Plan[] = [
    { target: COFFEE_SPOTS[i % COFFEE_SPOTS.length], face: Math.PI, activity: 'drink', duration, label: 'Coffee break' },
    { target: LOUNGE_SPOTS[i % LOUNGE_SPOTS.length].p, face: LOUNGE_SPOTS[i % LOUNGE_SPOTS.length].face, activity: 'sit_relax', duration, label: 'Relaxing in the lounge' },
    { target: workstation(agentId).stand, face: 0, activity: 'stretch', duration: 6, label: 'Stretching' },
    { target: COLLAB_SPOTS[i % COLLAB_SPOTS.length], face: 0, activity: 'read', duration, label: 'Reading a document' },
    { target: [workstation(agentId).stand[0] - 0.8, workstation(agentId).stand[1] + 1.2], face: 0, activity: 'stand', duration: 6, label: 'Around the desk' },
  ];
  let pick = options[Math.floor(rng() * options.length)];
  if (pick.activity === opts.previous) pick = options[(options.indexOf(pick) + 1) % options.length];
  return pick;
}

/** Whether a client should replace its current plan after a status change. */
export function needsReplan(prev: BusinessStatus | null, next: BusinessStatus) {
  return prev !== next;
}

/** Simple seeded RNG (mulberry32) for reproducible idle behaviour per agent. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
