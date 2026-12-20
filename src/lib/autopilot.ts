/**
 * Autopilot — what the AI office does on its own, also while everybody sleeps.
 * Triggered by Vercel cron (/api/cron/tick, once per hour) and opportunistically by app traffic.
 *  - finishes queued work (executions, knowledge/OCR, captures that waited for an AI provider)
 *  - morning digest per member (deterministic facts from the database) → in-app + Telegram
 *  - Monday: Lumi runs the weekly briefing workflow for the leader
 *  - evening: overdue/due partner follow-ups become tasks for Operations
 * Nothing here sends anything outside the team, changes money, or publishes: those still need approvals.
 */
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { logActivity } from '@/lib/audit';
import { can, type Actor } from '@/lib/rbac';

const KEY = 'autopilot';
export interface AutopilotSettings { enabled: boolean; digest: boolean; digestHour: number; weeklyBriefing: boolean; followups: boolean; last: Record<string, string> }
const DEFAULTS: AutopilotSettings = { enabled: true, digest: true, digestHour: 6, weeklyBriefing: true, followups: true, last: {} };

export async function autopilotSettings(): Promise<AutopilotSettings> {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, KEY));
  const v: any = row?.value ?? {};
  return { ...DEFAULTS, ...v, last: { ...(v.last ?? {}) } };
}
export async function saveAutopilot(patch: Partial<AutopilotSettings>) {
  const cur = await autopilotSettings();
  const value = { ...cur, ...patch, last: { ...cur.last, ...(patch.last ?? {}) } };
  await db.insert(schema.appSettings).values({ key: KEY, value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
  return value;
}

/** Jakarta wall clock. */
export function wib(now = new Date()) {
  const d = new Date(now.getTime() + 7 * 3600_000);
  const date = d.toISOString().slice(0, 10);
  const jan1 = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - jan1) / 864e5 + new Date(jan1).getUTCDay() + 1) / 7);
  return { date, hour: d.getUTCHours(), weekday: d.getUTCDay(), weekKey: `${d.getUTCFullYear()}-W${week}` };
}

async function digestFor(m: typeof schema.members.$inferSelect, since: Date) {
  const intel = await import('@/lib/intel/service');
  const { taskCode } = await import('@/lib/util');
  const actor: Actor = { id: m.id, role: m.role, division: m.division };
  const lines: string[] = [];
  const today = wib().date;
  const soon = new Date(Date.now() + 3 * 864e5 + 7 * 3600_000).toISOString().slice(0, 10);
  const tasks = (await db.select().from(schema.tasks).where(and(eq(schema.tasks.ownerMemberId, m.id), inArray(schema.tasks.status, ['todo', 'in_progress', 'blocked']))));
  const overdue = tasks.filter((t) => t.dueDate && t.dueDate < today); const due = tasks.filter((t) => t.dueDate && t.dueDate >= today && t.dueDate <= soon);
  if (overdue.length) lines.push(`⏰ Terlambat: ${overdue.map((t) => `${taskCode(t.id)} ${t.title}`).join('; ')}`);
  if (due.length) lines.push(`📅 Tenggat ≤3 hari: ${due.map((t) => `${taskCode(t.id)} ${t.title} (${t.dueDate})`).join('; ')}`);
  const appr = (await db.select().from(schema.approvals).where(eq(schema.approvals.status, 'pending'))).filter((a) => can(actor, `approval.${a.domain}` as any));
  if (appr.length) lines.push(`✋ ${appr.length} persetujuan menunggu kamu (balas /approval)`);
  if (can(actor, 'partner.write')) {
    const fu = (await db.select().from(schema.partners)).filter((p) => p.nextFollowUp && p.nextFollowUp <= soon && p.status !== 'declined');
    if (fu.length) lines.push(`🤝 Follow-up mitra: ${fu.map((p) => `${p.name} (${p.nextFollowUp})`).join('; ')}`);
  }
  const done = await db.select().from(schema.executions).where(and(eq(schema.executions.requestedBy, m.id), gte(schema.executions.finishedAt, since)));
  if (done.length) lines.push(`🤖 Hasil kerja AI sejak kemarin: ${done.map((e) => `EXEC-${String(e.id).padStart(3, '0')} ${e.status}`).join(', ')}`);
  const waiting = await db.select().from(schema.executions).where(and(eq(schema.executions.requestedBy, m.id), inArray(schema.executions.status, ['WAITING_INPUT', 'WAITING_APPROVAL', 'BLOCKED'])));
  if (waiting.length) lines.push(`⏸ Menunggu kamu/penyedia AI: ${waiting.map((e) => `EXEC-${String(e.id).padStart(3, '0')} ${e.status}${e.waitingFor ? ` (${e.waitingFor.slice(0, 60)})` : ''}`).join(', ')}`);
  try {
    const next = await intel.generateNextActions(m.id, { persist: false });
    if (next.length) lines.push(`👉 Saran hari ini:\n${next.slice(0, 3).map((r, i) => `   ${i + 1}. ${r.title}`).join('\n')}`);
  } catch { /* no intelligence data yet */ }
  return lines;
}

async function morningDigest(s: AutopilotSettings, w: ReturnType<typeof wib>) {
  if (!s.digest || w.hour < s.digestHour || s.last.digest === w.date) return null;
  await saveAutopilot({ last: { digest: w.date } });
  const { tellMember } = await import('@/lib/channels/deliver');
  const members = await db.select().from(schema.members).where(eq(schema.members.active, true));
  const since = new Date(Date.now() - 26 * 3600_000);
  let sent = 0;
  for (const m of members) {
    const lines = await digestFor(m, since);
    if (!lines.length) continue;
    await tellMember(m.id, `☀️ Pagi ${m.fullName.split(' ')[0]}! Ringkasan dari kantor PKM-PI (${w.date}):\n\n${lines.join('\n')}\n\nSemua dari data aplikasi — buka ${process.env.APP_URL ?? ''}/dashboard`, `digest:${w.date}:${m.id}`, '/dashboard');
    sent++;
  }
  return `morning digest sent to ${sent} member(s)`;
}

async function weeklyBriefing(s: AutopilotSettings, w: ReturnType<typeof wib>) {
  if (!s.weeklyBriefing || w.weekday !== 1 || w.hour < 7 || s.last.weekly === w.weekKey) return null;
  await saveAutopilot({ last: { weekly: w.weekKey } });
  const [leader] = await db.select().from(schema.members).where(and(eq(schema.members.role, 'ADMIN'), eq(schema.members.active, true)));
  if (!leader) return null;
  const { workflow } = await import('@/lib/exec/workflows');
  const { createExecution, execCode } = await import('@/lib/exec/engine');
  const { linkOf } = await import('@/lib/channels/hub');
  const wf = workflow('pm.weekly_briefing')!;
  const tg = await linkOf(leader.id, 'telegram');
  const { execution } = await createExecution({ agentId: wf.agentId, instruction: `Workflow: ${wf.title} (autopilot ${w.weekKey})`, requestedBy: leader.id, channel: tg ? 'telegram' : 'app', channelRef: tg?.externalId ?? null, workflowId: wf.id, plan: { goal: wf.title, steps: wf.steps({}) } });
  return `weekly briefing started as ${execCode(execution.id)}`;
}

async function followups(s: AutopilotSettings, w: ReturnType<typeof wib>) {
  if (!s.followups || w.hour < 19 || s.last.followups === w.date) return null;
  await saveAutopilot({ last: { followups: w.date } });
  const { TOOLS } = await import('@/lib/exec/tools');
  const r = await TOOLS['ops.followup_tasks'].run({ withinDays: 2 }, { executionId: 0, agentId: 'operations', requestedBy: 'autopilot', stepKey: 'autopilot', idempotencyKey: `autopilot:followups:${w.date}`, memory: {}, instruction: '' });
  if (r.output.created.length) {
    const { tellMember } = await import('@/lib/channels/deliver');
    for (const m of await db.select().from(schema.members).where(and(eq(schema.members.division, 'OPERATIONS'), eq(schema.members.active, true))))
      await tellMember(m.id, `🤝 Raka (AI) membuat ${r.output.created.length} tugas follow-up mitra untuk besok: ${r.output.partners.join(', ')}. Cek di Tasks ya.`, `followups:${w.date}:${m.id}`, '/tasks');
  }
  return r.summary;
}

/** Background replies for captures that waited for an AI provider. */
async function captures() {
  const { drainCaptures } = await import('@/lib/capture/service');
  const done = await drainCaptures(10);
  if (!done.length) return null;
  const { tellMember } = await import('@/lib/channels/deliver');
  for (const r of done) if (r.reply) await tellMember(r.capture.memberId, r.reply, `capture:${r.capture.id}`, '/dashboard');
  return `${done.length} saved message(s) processed`;
}

export async function autopilotTick(now = new Date()) {
  const s = await autopilotSettings();
  if (!s.enabled) return ['autopilot off'];
  const w = wib(now);
  const out: string[] = [];
  for (const [name, fn] of [['captures', () => captures()], ['digest', () => morningDigest(s, w)], ['weekly', () => weeklyBriefing(s, w)], ['followups', () => followups(s, w)]] as const) {
    try { const r = await fn(); if (r) out.push(`${name}: ${r}`); } catch (e: any) { out.push(`${name}: error ${String(e.message).slice(0, 160)}`); }
  }
  if (out.length) await logActivity('system', null, 'autopilot', out.join(' | ').slice(0, 900));
  return out;
}

export async function recentAutopilotRuns(limit = 8) {
  return db.select().from(schema.activityLogs).where(eq(schema.activityLogs.action, 'autopilot')).orderBy(desc(schema.activityLogs.id)).limit(limit);
}
