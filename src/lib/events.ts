import { EventEmitter } from 'node:events';

export type OfficeEvent =
  | { type: 'agent'; agentId: string; status: string; statusDetail: string; currentJobId: number | null; jobTitle?: string }
  | { type: 'job'; jobId: number; agentId: string; event: string; message: string; status?: string }
  | { type: 'exec'; executionId: number; agentId: string; event: string; message: string }
  | { type: 'activity'; actorType: string; actorId: string | null; action: string; detail: string; at: string }
  | { type: 'provider'; providerId: string; event: string; message: string }
  | { type: 'approval'; approvalId: number; status: string }
  | { type: 'data'; scope: string };

const g = globalThis as unknown as { __pkmBus?: EventEmitter; __pkmDataVersion?: number };
export const bus: EventEmitter = g.__pkmBus ?? (g.__pkmBus = new EventEmitter());
bus.setMaxListeners(200);

export function publish(e: OfficeEvent) {
  if (e.type === 'data' || e.type === 'activity') g.__pkmDataVersion = (g.__pkmDataVersion ?? 0) + 1;
  bus.emit('event', e);
}
/** Increments whenever project data changes; used to invalidate cached agent context. */
export function dataVersion() { return g.__pkmDataVersion ?? 0; }
