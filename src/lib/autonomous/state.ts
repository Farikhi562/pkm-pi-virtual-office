import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';

const KEY = 'autonomousControlV1';

export type NotificationFrequency = 'urgent' | 'daily' | 'weekly' | 'off';
export interface AutonomousNotificationPreference { frequency: NotificationFrequency; telegram: boolean }
export interface AutonomousRunRecord { key: string; hash: string; status: 'running' | 'waiting' | 'completed' | 'failed'; startedAt: string; updatedAt: string; executionId?: number; summary?: string; error?: string }
export interface AutonomousControl {
  version: 1;
  lock: { id: string; expiresAt: number } | null;
  lastTickAt: string | null;
  checkpoints: Record<string, string>;
  reports: AutonomousRunRecord[];
  preferences: Record<string, AutonomousNotificationPreference>;
}

const emptyState = (): AutonomousControl => ({ version: 1, lock: null, lastTickAt: null, checkpoints: {}, reports: [], preferences: {} });

export function tickLeaseIsActive(lock: AutonomousControl['lock'], now = Date.now()) {
  return !!lock && lock.expiresAt > now;
}

export function shouldClaimAutonomousRun(existing: AutonomousRunRecord | undefined, hash: string, now = Date.now(), cooldownMs = 30 * 60_000) {
  if (!existing || existing.hash !== hash) return true;
  const age = now - Date.parse(existing.updatedAt);
  return !(existing.status === 'completed' || existing.status === 'waiting' || existing.status === 'running' && age < cooldownMs || existing.status === 'failed' && age < cooldownMs);
}

export function resolveNotificationPreference(value: unknown): AutonomousNotificationPreference {
  const pref = value && typeof value === 'object' ? value as Partial<AutonomousNotificationPreference> : {};
  const frequency = pref.frequency === 'urgent' || pref.frequency === 'weekly' || pref.frequency === 'off' ? pref.frequency : 'daily';
  return { frequency, telegram: pref.telegram !== false };
}

export function preferenceForMember(state: Pick<AutonomousControl, 'preferences'>, memberId: string) {
  return resolveNotificationPreference(state.preferences[memberId]);
}
function parse(value: unknown): AutonomousControl {
  const raw = value && typeof value === 'object' ? value as Partial<AutonomousControl> : {};
  return {
    ...emptyState(), ...raw, version: 1,
    lock: raw.lock && typeof raw.lock.id === 'string' ? raw.lock : null,
    checkpoints: raw.checkpoints && typeof raw.checkpoints === 'object' ? raw.checkpoints : {},
    reports: Array.isArray(raw.reports) ? raw.reports.filter((x) => x && typeof x.key === 'string').slice(-30) : [],
    preferences: raw.preferences && typeof raw.preferences === 'object' ? raw.preferences : {},
  };
}

async function mutate<T>(fn: (state: AutonomousControl, now: Date) => { state: AutonomousControl; result: T }) {
  await db.insert(schema.appSettings).values({ key: KEY, value: emptyState() }).onConflictDoNothing({ target: schema.appSettings.key });
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.appSettings).where(eq(schema.appSettings.key, KEY)).for('update');
    const updated = fn(parse(row?.value), new Date());
    await tx.update(schema.appSettings).set({ value: updated.state }).where(eq(schema.appSettings.key, KEY));
    return updated.result;
  });
}

export async function autonomousControl() {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, KEY));
  return parse(row?.value);
}

export async function claimAutonomousTick(leaseMs = 5 * 60_000) {
  return mutate((state, now) => {
    if (tickLeaseIsActive(state.lock, now.getTime())) return { state, result: null };
    const id = randomUUID();
    return { state: { ...state, lock: { id, expiresAt: now.getTime() + leaseMs } }, result: id };
  });
}

export async function releaseAutonomousTick(id: string) {
  await mutate((state, now) => ({ state: { ...state, lock: state.lock?.id === id ? null : state.lock, lastTickAt: now.toISOString() }, result: undefined }));
}

export async function claimAutonomousRun(key: string, hash: string, cooldownMs = 30 * 60_000) {
  return mutate((state, now) => {
    const existing = state.reports.find((x) => x.key === key);
    if (!shouldClaimAutonomousRun(existing, hash, now.getTime(), cooldownMs)) return { state, result: null };
    const id = randomUUID(); const record: AutonomousRunRecord = { key, hash, status: 'running', startedAt: now.toISOString(), updatedAt: now.toISOString() };
    const reports = [...state.reports.filter((x) => x.key !== key), record].slice(-30);
    return { state: { ...state, reports }, result: id };
  });
}

export async function finishAutonomousRun(key: string, hash: string, patch: Partial<Omit<AutonomousRunRecord, 'key' | 'hash' | 'startedAt'>>) {
  await mutate((state, now) => {
    const reports = state.reports.map((x) => x.key === key && x.hash === hash ? { ...x, ...patch, updatedAt: now.toISOString() } : x);
    return { state: { ...state, reports }, result: undefined };
  });
}

export async function checkpointHashChanged(name: string, hash: string) {
  return mutate((state) => {
    const changed = state.checkpoints[name] !== hash;
    return { state: { ...state, checkpoints: { ...state.checkpoints, [name]: hash } }, result: changed };
  });
}

export async function getNotificationPreference(memberId: string): Promise<AutonomousNotificationPreference> {
  const state = await autonomousControl();
  return preferenceForMember(state, memberId);
}

export async function saveNotificationPreference(memberId: string, preference: AutonomousNotificationPreference) {
  return mutate((state) => ({ state: { ...state, preferences: { ...state.preferences, [memberId]: preference } }, result: preference }));
}
