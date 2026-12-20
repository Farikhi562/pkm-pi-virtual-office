import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import type { LLMRequest, LLMResult } from './types';
import { ResourceBudgetError } from './types';

export type BudgetPriority = 'security' | 'user_request' | 'urgent_operations' | 'deadline' | 'project_analysis' | 'creative' | 'experiment';
export type BudgetStatus = 'normal' | 'low' | 'critical' | 'exhausted';

export interface ResourceLimits {
  dailyCalls: number; weeklyCalls: number; monthlyCalls: number;
  dailyInputTokens: number; weeklyInputTokens: number; monthlyInputTokens: number;
  dailyOutputTokens: number; weeklyOutputTokens: number; monthlyOutputTokens: number;
  maxConcurrentCalls: number; maxDurationMs: number; maxRetries: number;
}

export interface UsageCounter { key: string; calls: number; inputTokens: number; outputTokens: number }
export interface BudgetUsage { day: UsageCounter; week: UsageCounter; month: UsageCounter }
interface BudgetLease {
  id: string; expiresAt: number; priority: BudgetPriority;
  dayKey: string; weekKey: string; monthKey: string;
  inputReserved: number; outputReserved: number;
}
interface StoredBudget { version: 1; limits: ResourceLimits; usage: BudgetUsage; leases: BudgetLease[] }

export const DEFAULT_RESOURCE_LIMITS: ResourceLimits = {
  dailyCalls: 30, weeklyCalls: 100, monthlyCalls: 300,
  dailyInputTokens: 45_000, weeklyInputTokens: 140_000, monthlyInputTokens: 400_000,
  dailyOutputTokens: 10_000, weeklyOutputTokens: 32_000, monthlyOutputTokens: 90_000,
  maxConcurrentCalls: 2, maxDurationMs: 90_000, maxRetries: 1,
};

const KEY = 'aiResourceBudget';
const priorities: BudgetPriority[] = ['security', 'user_request', 'urgent_operations', 'deadline', 'project_analysis', 'creative', 'experiment'];
const emptyCounter = (key: string): UsageCounter => ({ key, calls: 0, inputTokens: 0, outputTokens: 0 });

export function normalizeResourceLimits(value: Partial<ResourceLimits> | null | undefined): ResourceLimits {
  const out = { ...DEFAULT_RESOURCE_LIMITS };
  for (const key of Object.keys(out) as (keyof ResourceLimits)[]) {
    const n = Number(value?.[key]);
    if (Number.isFinite(n)) (out[key] as number) = Math.max(key === 'maxConcurrentCalls' ? 1 : 0, Math.floor(n));
  }
  out.maxConcurrentCalls = Math.min(20, out.maxConcurrentCalls);
  out.maxDurationMs = Math.max(1_000, Math.min(300_000, out.maxDurationMs));
  out.maxRetries = Math.min(3, out.maxRetries);
  return out;
}

export function resourceWindowKeys(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: string) => parts.find((x) => x.type === type)?.value ?? '';
  const year = Number(part('year')); const month = Number(part('month')); const day = Number(part('day'));
  const date = `${part('year')}-${part('month')}-${part('day')}`;
  const utcDay = new Date(Date.UTC(year, month - 1, day));
  const weekday = utcDay.getUTCDay() || 7;
  utcDay.setUTCDate(utcDay.getUTCDate() + 4 - weekday);
  const weekYear = utcDay.getUTCFullYear();
  const week = Math.ceil((((utcDay.getTime() - Date.UTC(weekYear, 0, 1)) / 86_400_000) + 1) / 7);
  return { day: date, week: `${weekYear}-W${String(week).padStart(2, '0')}`, month: `${part('year')}-${part('month')}` };
}

export function normalizeUsage(usage: Partial<BudgetUsage> | null | undefined, now = new Date()): BudgetUsage {
  const keys = resourceWindowKeys(now);
  const counter = (name: keyof BudgetUsage) => {
    const old = usage?.[name]; const key = keys[name];
    if (!old || old.key !== key) return emptyCounter(key);
    return { key, calls: Math.max(0, Number(old.calls) || 0), inputTokens: Math.max(0, Number(old.inputTokens) || 0), outputTokens: Math.max(0, Number(old.outputTokens) || 0) };
  };
  return { day: counter('day'), week: counter('week'), month: counter('month') };
}

function counterPercent(used: number, limit: number) { return limit === 0 ? (used > 0 ? 100 : 0) : (used / limit) * 100; }
export function budgetUtilization(limits0: Partial<ResourceLimits>, usage0: Partial<BudgetUsage>, now = new Date()) {
  const limits = normalizeResourceLimits(limits0); const usage = normalizeUsage(usage0, now);
  const values = [
    counterPercent(usage.day.calls, limits.dailyCalls), counterPercent(usage.week.calls, limits.weeklyCalls), counterPercent(usage.month.calls, limits.monthlyCalls),
    counterPercent(usage.day.inputTokens, limits.dailyInputTokens), counterPercent(usage.week.inputTokens, limits.weeklyInputTokens), counterPercent(usage.month.inputTokens, limits.monthlyInputTokens),
    counterPercent(usage.day.outputTokens, limits.dailyOutputTokens), counterPercent(usage.week.outputTokens, limits.weeklyOutputTokens), counterPercent(usage.month.outputTokens, limits.monthlyOutputTokens),
  ];
  const percent = Math.min(100, Math.max(0, ...values));
  const status: BudgetStatus = percent >= 100 ? 'exhausted' : percent >= 75 ? 'critical' : percent >= 50 ? 'low' : 'normal';
  const threshold = percent >= 100 ? 100 : percent >= 90 ? 90 : percent >= 75 ? 75 : percent >= 50 ? 50 : 0;
  return { percent, status, threshold, limits, usage };
}

export function priorityAllowed(percent: number, priority: BudgetPriority) {
  const rank = priorities.indexOf(priority);
  if (rank < 0 || percent >= 100) return false;
  if (percent >= 90) return rank <= priorities.indexOf('deadline');
  if (percent >= 75) return rank <= priorities.indexOf('deadline');
  if (percent >= 50) return rank <= priorities.indexOf('project_analysis');
  return true;
}

export function assessReservation(limits0: Partial<ResourceLimits>, usage0: Partial<BudgetUsage>, priority: BudgetPriority, inputTokens: number, outputTokens: number, now = new Date()) {
  const limits = normalizeResourceLimits(limits0); const usage = normalizeUsage(usage0, now);
  const projected: BudgetUsage = {
    day: { ...usage.day, calls: usage.day.calls + 1, inputTokens: usage.day.inputTokens + inputTokens, outputTokens: usage.day.outputTokens + outputTokens },
    week: { ...usage.week, calls: usage.week.calls + 1, inputTokens: usage.week.inputTokens + inputTokens, outputTokens: usage.week.outputTokens + outputTokens },
    month: { ...usage.month, calls: usage.month.calls + 1, inputTokens: usage.month.inputTokens + inputTokens, outputTokens: usage.month.outputTokens + outputTokens },
  };
  const hardExceeded = projected.day.calls > limits.dailyCalls || projected.week.calls > limits.weeklyCalls || projected.month.calls > limits.monthlyCalls
    || projected.day.inputTokens > limits.dailyInputTokens || projected.week.inputTokens > limits.weeklyInputTokens || projected.month.inputTokens > limits.monthlyInputTokens
    || projected.day.outputTokens > limits.dailyOutputTokens || projected.week.outputTokens > limits.weeklyOutputTokens || projected.month.outputTokens > limits.monthlyOutputTokens;
  const utilization = budgetUtilization(limits, projected, now);
  // Permit a request that lands exactly on a hard cap. The next reservation
  // will be rejected by the cap check, so configured capacity is fully usable.
  const priorityPercent = utilization.percent >= 100 && !hardExceeded ? 99.999 : utilization.percent;
  return { allowed: !hardExceeded && priorityAllowed(priorityPercent, priority), hardExceeded, projected, ...utilization };
}

export function shouldAnalyzeCheckpoint(previousHash: string | null | undefined, nextHash: string) {
  return !!nextHash && previousHash !== nextHash;
}

export function estimateRequestTokens(req: LLMRequest) {
  return Math.max(1, Math.ceil((req.system.length + req.prompt.length) / 2));
}

function initialState(now = new Date()): StoredBudget {
  const keys = resourceWindowKeys(now);
  return { version: 1, limits: DEFAULT_RESOURCE_LIMITS, usage: { day: emptyCounter(keys.day), week: emptyCounter(keys.week), month: emptyCounter(keys.month) }, leases: [] };
}

function parseState(value: unknown, now = new Date()): StoredBudget {
  const raw = value && typeof value === 'object' ? value as Partial<StoredBudget> : {};
  return {
    version: 1,
    limits: normalizeResourceLimits(raw.limits),
    usage: normalizeUsage(raw.usage, now),
    leases: Array.isArray(raw.leases) ? raw.leases.filter((x): x is BudgetLease => !!x && typeof x.id === 'string' && Number(x.expiresAt) > now.getTime()) : [],
  };
}

async function mutateState<T>(fn: (state: StoredBudget, now: Date) => { state: StoredBudget; result: T }) {
  const now = new Date();
  await db.insert(schema.appSettings).values({ key: KEY, value: initialState(now) }).onConflictDoNothing({ target: schema.appSettings.key });
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.appSettings).where(eq(schema.appSettings.key, KEY)).for('update');
    const changed = fn(parseState(row?.value, now), now);
    await tx.update(schema.appSettings).set({ value: changed.state }).where(eq(schema.appSettings.key, KEY));
    return changed.result;
  });
}

export async function resourceBudgetSnapshot(now = new Date()) {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, KEY));
  const state = parseState(row?.value, now); const summary = budgetUtilization(state.limits, state.usage, now);
  return { ...summary, activeCalls: state.leases.length };
}

export async function saveResourceLimits(patch: Partial<ResourceLimits>) {
  return mutateState((state) => {
    const limits = normalizeResourceLimits({ ...state.limits, ...patch });
    return { state: { ...state, limits }, result: limits };
  });
}

export async function budgetCanStart(priority: BudgetPriority = 'user_request', now = new Date(), inputTokens = 8_000, outputTokens = 2_000) {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, KEY));
  const state = parseState(row?.value, now); const summary = budgetUtilization(state.limits, state.usage, now);
  const assessment = assessReservation(state.limits, state.usage, priority, inputTokens, outputTokens, now);
  return { allowed: state.leases.length < state.limits.maxConcurrentCalls && assessment.allowed, hardExceeded: assessment.hardExceeded, ...summary, activeCalls: state.leases.length };
}

export async function reserveProviderCall(req: LLMRequest, priority: BudgetPriority = 'user_request') {
  const inputReserved = estimateRequestTokens(req); const outputReserved = Math.max(1, Math.floor(req.maxTokens ?? 800));
  return mutateState((state, now) => {
    const keys = resourceWindowKeys(now);
    const base = normalizeUsage(state.usage, now);
    const limits = state.limits;
    const assessment = assessReservation(limits, base, priority, inputReserved, outputReserved, now);
    const leases = state.leases.filter((x) => x.expiresAt > now.getTime());
    if (leases.length >= limits.maxConcurrentCalls) throw new ResourceBudgetError('concurrency', `AI resource limit: ${leases.length} of ${limits.maxConcurrentCalls} concurrent calls are in progress.`, now.getTime() + 15_000);
    if (assessment.hardExceeded) throw new ResourceBudgetError('exhausted', 'AI resource budget reached a configured daily, weekly, or monthly hard limit.', nextReset(now, assessment.usage));
    if (!assessment.allowed) throw new ResourceBudgetError('priority', `AI budget is ${assessment.status}; this ${priority.replaceAll('_', ' ')} job is paused by the priority policy.`, nextReset(now, assessment.usage));
    const id = randomUUID();
    const lease: BudgetLease = { id, expiresAt: now.getTime() + limits.maxDurationMs + 10_000, priority, dayKey: keys.day, weekKey: keys.week, monthKey: keys.month, inputReserved, outputReserved };
    const newState: StoredBudget = { ...state, usage: assessment.projected, leases: [...leases, lease] };
    return { state: newState, result: { id, timeoutMs: limits.maxDurationMs, maxRetries: limits.maxRetries } };
  });
}

function nextReset(now: Date, usage: BudgetUsage) {
  void usage;
  return nextResetAt(now);
}

export async function settleProviderCall(id: string, result?: LLMResult) {
  await mutateState((state, now) => {
    const lease = state.leases.find((x) => x.id === id);
    if (!lease) return { state, result: undefined };
    const usage = { ...state.usage, day: { ...state.usage.day }, week: { ...state.usage.week }, month: { ...state.usage.month } };
    const settle = (name: keyof BudgetUsage, key: string) => {
      const counter = usage[name]; if (counter.key !== key) return;
      counter.inputTokens = Math.max(0, counter.inputTokens + (result?.promptTokens ?? lease.inputReserved) - lease.inputReserved);
      counter.outputTokens = Math.max(0, counter.outputTokens + (result ? (result.outputTokens ?? lease.outputReserved) : 0) - lease.outputReserved);
    };
    settle('day', lease.dayKey); settle('week', lease.weekKey); settle('month', lease.monthKey);
    return { state: { ...state, usage, leases: state.leases.filter((x) => x.id !== id) }, result: undefined };
  });
}

function nextResetAt(now: Date) {
  const keys = resourceWindowKeys(now);
  const [year, month, day] = keys.day.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1, -7));
  return next.getTime();
}
