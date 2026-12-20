/**
 * Autopilot — what the AI office does on its own, also while everybody sleeps.
 * Triggered by Vercel cron (/api/cron/tick, once per hour) and opportunistically by app traffic.
 *  - finishes queued work (executions, knowledge/OCR, captures that waited for an AI provider)
 *  - morning digest per member (deterministic facts from the database) → in-app + Telegram
 *  - Monday: Lumi runs the weekly briefing workflow for the leader
 *  - evening: overdue/due partner follow-ups become tasks for Operations
 * Nothing here sends anything outside the team, changes money, or publishes: those still need approvals.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { logActivity } from '@/lib/audit';
import { can, type Actor } from '@/lib/rbac';
import { coverage } from '@/lib/evidence/service';
import { autonomousControl, checkpointHashChanged, claimAutonomousRun, claimAutonomousTick, finishAutonomousRun, releaseAutonomousTick } from '@/lib/autonomous/state';
import { sendProactive } from '@/lib/autonomous/notify';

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
  const members = await db.select().from(schema.members).where(eq(schema.members.active, true));
  const since = new Date(Date.now() - 26 * 3600_000);
  let sent = 0;
  for (const m of members) {
    const lines = await digestFor(m, since);
    if (!lines.length) continue;
    await sendProactive(m.id, `☀️ Pagi ${m.fullName.split(' ')[0]}! Ringkasan dari kantor PKM-PI (${w.date}):\n\n${lines.join('\n')}\n\nSemua dari data aplikasi — buka ${process.env.APP_URL ?? ''}/dashboard`, `digest:${w.date}:${m.id}`, '/dashboard', 'daily');
    sent++;
  }
  return `morning digest sent to ${sent} member(s)`;
}

async function weeklyBriefing(s: AutopilotSettings, w: ReturnType<typeof wib>) {
  if (!s.weeklyBriefing || w.weekday !== 1 || w.hour < 7 || s.last.weekly === w.weekKey) return null;
  const [leader] = await db.select().from(schema.members).where(and(eq(schema.members.role, 'ADMIN'), eq(schema.members.active, true)));
  if (!leader) return 'no active project lead; weekly briefing skipped';
  const snapshot = await projectHealthSnapshot();
  const state = await autonomousControl();
  if (state.checkpoints.weeklyReportHash === snapshot.hash) return 'weekly briefing skipped; project records have not changed';
  const runId = await claimAutonomousRun(`weekly:${w.weekKey}`, snapshot.hash);
  if (!runId) return null;
  const { workflow } = await import('@/lib/exec/workflows');
  const { createExecution, execCode } = await import('@/lib/exec/engine');
  const wf = workflow('pm.weekly_briefing')!;
  try {
    const { execution } = await createExecution({ agentId: wf.agentId, instruction: `Workflow: ${wf.title} (autopilot ${w.weekKey})`, requestedBy: leader.id, channel: 'app', workflowId: wf.id, autonomous: true, priority: 'project_analysis', plan: { goal: wf.title, steps: wf.steps({}) } });
    await checkpointHashChanged('weeklyReportHash', snapshot.hash);
    await saveAutopilot({ last: { weekly: w.weekKey } });
    await finishAutonomousRun(`weekly:${w.weekKey}`, snapshot.hash, { status: 'waiting', executionId: execution.id, summary: `${execCode(execution.id)} queued` });
    await sendProactive(leader.id, `Lumi mengantrekan briefing mingguan ${w.weekKey} dari catatan proyek yang berubah. Tidak ada klaim publikasi atau keputusan final.`, `weekly:${w.weekKey}:${snapshot.hash}`, `/executions/${execution.id}`, 'weekly');
    return `weekly briefing started as ${execCode(execution.id)}`;
  } catch (e: any) {
    await finishAutonomousRun(`weekly:${w.weekKey}`, snapshot.hash, { status: 'failed', error: String(e?.message ?? e).slice(0, 300) });
    throw e;
  }
}

function stableHash(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }

/** Deterministic project-state read. This never calls an LLM and never reads conversation/message tables. */
async function projectHealthSnapshot(now = new Date()) {
  const today = wib(now).date;
  const soon = new Date(now.getTime() + 3 * 864e5 + 7 * 3600_000).toISOString().slice(0, 10);
  const [tasks, approvals, artifacts, captures, evidence] = await Promise.all([
    db.select().from(schema.tasks),
    db.select({ id: schema.approvals.id, status: schema.approvals.status, domain: schema.approvals.domain }).from(schema.approvals).where(eq(schema.approvals.status, 'pending')),
    db.select({ id: schema.artifacts.id, fileName: schema.artifacts.fileName, kind: schema.artifacts.kind, verified: schema.artifacts.verified, createdAt: schema.artifacts.createdAt }).from(schema.artifacts).orderBy(desc(schema.artifacts.id)).limit(40),
    db.select({ id: schema.captures.id, status: schema.captures.status, createdAt: schema.captures.createdAt }).from(schema.captures).orderBy(desc(schema.captures.id)).limit(40),
    coverage(),
  ]);
  const active = tasks.filter((t) => ['todo', 'in_progress', 'blocked'].includes(t.status));
  const overdue = active.filter((t) => t.dueDate && t.dueDate < today);
  const dueSoon = active.filter((t) => t.dueDate && t.dueDate >= today && t.dueDate <= soon);
  const unassigned = active.filter((t) => !t.ownerMemberId);
  const unverifiedDocs = artifacts.filter((a) => ['docx', 'pdf', 'md'].includes(a.kind) && !a.verified);
  const missingEvidence = evidence.filter((e: any) => e.state === 'missing');
  const recentNotes = captures.filter((c) => !['undone', 'chat', 'ignored', 'failed'].includes(c.status)).slice(0, 20);
  const snapshot = {
    tasks: active.map((t) => ({ id: t.id, status: t.status, owner: t.ownerMemberId, dueDate: t.dueDate, priority: t.priority })).sort((a, b) => a.id - b.id),
    approvals: approvals.map((a) => ({ id: a.id, domain: a.domain })).sort((a, b) => a.id - b.id),
    artifacts: artifacts.map((a) => ({ id: a.id, kind: a.kind, verified: a.verified, createdAt: a.createdAt.toISOString() })).sort((a, b) => a.id - b.id),
    notes: recentNotes.map((c) => ({ id: c.id, status: c.status, createdAt: c.createdAt.toISOString() })).sort((a, b) => a.id - b.id),
    evidence: evidence.map((e: any) => ({ code: e.code, state: e.state, status: e.status })).sort((a: any, b: any) => String(a.code).localeCompare(String(b.code))),
  };
  return { hash: stableHash(snapshot), snapshot, overdue, dueSoon, unassigned, approvals, unverifiedDocs, missingEvidence, recentNotes };
}

async function dailyProjectCheck(w: ReturnType<typeof wib>) {
  const snapshot = await projectHealthSnapshot();
  const runKey = `daily-project-check:${w.date}`;
  const runId = await claimAutonomousRun(runKey, snapshot.hash);
  if (!runId) return null;
  const summary = [
    `terlambat ${snapshot.overdue.length}`,
    `tanpa penanggung jawab ${snapshot.unassigned.length}`,
    `mendekati tenggat ${snapshot.dueSoon.length}`,
    `persetujuan menunggu ${snapshot.approvals.length}`,
    `dokumen belum diverifikasi ${snapshot.unverifiedDocs.length}`,
    `bagian bukti kosong ${snapshot.missingEvidence.length}`,
  ];
  const issueCount = snapshot.overdue.length + snapshot.unassigned.length + snapshot.dueSoon.length + snapshot.approvals.length + snapshot.unverifiedDocs.length + snapshot.missingEvidence.length;
  if (!issueCount) {
    await finishAutonomousRun(runKey, snapshot.hash, { status: 'completed', summary: 'No actionable project conditions found; no LLM call made.' });
    return 'database check completed; no actionable work found';
  }
  const text = `🔎 Pemeriksaan proyek Raka (${w.date})\n\n${summary.map((x) => `• ${x}`).join('\n')}\n\nAngka ini hanya mencerminkan catatan aplikasi. Data evidence kosong tidak membuktikan kegiatan lapangan tidak dilakukan. Buka /tasks dan /proposal untuk meninjau.`;
  try {
    const recipients = await db.select().from(schema.members).where(eq(schema.members.active, true));
    const relevant = recipients.filter((m) => m.role === 'ADMIN' || m.division === 'OPERATIONS');
    const urgent = snapshot.overdue.some((t) => t.priority === 'high' || t.priority === 'critical') || snapshot.dueSoon.some((t) => t.dueDate === w.date);
    for (const m of relevant) await sendProactive(m.id, text, `${runKey}:${snapshot.hash}:${m.id}`, '/dashboard', urgent ? 'urgent' : 'daily');
    await finishAutonomousRun(runKey, snapshot.hash, { status: 'completed', summary: summary.join('; ') });
    return `database check found ${issueCount} actionable condition(s)`;
  } catch (e: any) {
    await finishAutonomousRun(runKey, snapshot.hash, { status: 'failed', error: String(e?.message ?? e).slice(0, 300) });
    throw e;
  }
}

async function socialPlanning(w: ReturnType<typeof wib>) {
  const snapshot = await projectHealthSnapshot();
  if (!snapshot.recentNotes.length) return null;
  const state = await autonomousControl();
  const notesHash = stableHash(snapshot.recentNotes.map((c) => [c.id, c.status, c.createdAt.toISOString()]));
  if (!state.checkpoints.socialNotesHash) {
    await checkpointHashChanged('socialNotesHash', notesHash);
    return 'social planning checkpoint initialized; no historic draft generated';
  }
  if (state.checkpoints.socialNotesHash === notesHash) return null;
  const key = `social-planning:${w.date}`;
  const existingToday = state.reports.find((x) => x.key === key && ['running', 'waiting', 'completed'].includes(x.status));
  if (existingToday) return null;
  const runId = await claimAutonomousRun(key, notesHash, 60 * 60_000);
  if (!runId) return null;
  try {
    const { createExecution, execCode } = await import('@/lib/exec/engine');
    const steps = [
      { id: 'project_snapshot', tool: 'project.report', input: {}, why: 'Read the latest recorded project state' },
      { id: 'new_team_notes', tool: 'team.notes', input: { days: 14 }, why: 'Use only recorded project updates' },
      { id: 'social_copy', tool: 'social.compose', input: { brief: 'Prepare one modest Instagram post idea based only on recent recorded project activity. Avoid unsupported claims, dates, numbers, and partner details.', use: ['project_snapshot', 'new_team_notes'] }, why: 'Create a sourced caption and headline' },
      { id: 'draft_post', tool: 'social.draft', input: { fromStep: 'social_copy', format: 'post' }, why: 'Save a caption-only draft for human review; do not publish' },
    ];
    const { execution } = await createExecution({ agentId: 'operations', instruction: 'Prepare one Instagram draft from recent recorded project updates. This is a draft only and requires human review.', requestedBy: null, channel: 'app', autonomous: true, priority: 'creative', plan: { goal: 'Social media draft from new project records', steps } });
    await checkpointHashChanged('socialNotesHash', notesHash);
    await finishAutonomousRun(key, notesHash, { status: 'waiting', executionId: execution.id, summary: `${execCode(execution.id)} caption draft queued` });
    const recipients = await db.select().from(schema.members).where(eq(schema.members.active, true));
    for (const member of recipients.filter((m) => m.role === 'ADMIN' || m.division === 'OPERATIONS'))
      await sendProactive(member.id, `Lumi sedang menyiapkan satu draf caption Instagram dari update proyek terbaru. Draft tidak dipublikasikan tanpa approval manusia.`, `${key}:${notesHash}:${member.id}`, `/executions/${execution.id}`, 'daily');
    return `caption-only social draft queued as ${execCode(execution.id)}; publishing remains manual`;
  } catch (e: any) {
    await finishAutonomousRun(key, notesHash, { status: 'failed', error: String(e?.message ?? e).slice(0, 300) });
    throw e;
  }
}

async function followups(s: AutopilotSettings, w: ReturnType<typeof wib>) {
  if (!s.followups || w.hour < 19 || s.last.followups === w.date) return null;
  await saveAutopilot({ last: { followups: w.date } });
  const { TOOLS } = await import('@/lib/exec/tools');
  const r = await TOOLS['ops.followup_tasks'].run({ withinDays: 2 }, { executionId: 0, agentId: 'operations', requestedBy: 'autopilot', stepKey: 'autopilot', idempotencyKey: `autopilot:followups:${w.date}`, memory: {}, instruction: '' });
  if (r.output.created.length) {
    for (const m of await db.select().from(schema.members).where(and(eq(schema.members.division, 'OPERATIONS'), eq(schema.members.active, true))))
      await sendProactive(m.id, `🤝 Raka membuat ${r.output.created.length} tugas follow-up mitra untuk besok: ${r.output.partners.join(', ')}. Cek di Tasks ya.`, `followups:${w.date}:${m.id}`, '/tasks', 'daily');
  }
  return r.summary;
}

/** Background replies for captures that waited for an AI provider. */
async function captures() {
  const { drainCaptures } = await import('@/lib/capture/service');
  const done = await drainCaptures(10);
  if (!done.length) return null;
  for (const r of done) if (r.reply) await sendProactive(r.capture.memberId, r.reply, `capture:${r.capture.id}`, '/dashboard', 'daily');
  return `${done.length} saved message(s) processed`;
}

export async function autopilotTick(now = new Date()) {
  const s = await autopilotSettings();
  if (!s.enabled) return ['autopilot off'];
  const lease = await claimAutonomousTick();
  if (!lease) return [];
  const w = wib(now);
  const out: string[] = [];
  try {
    for (const [name, fn] of [['captures', () => captures()], ['daily_check', () => dailyProjectCheck(w)], ['digest', () => morningDigest(s, w)], ['weekly', () => weeklyBriefing(s, w)], ['social', () => socialPlanning(w)], ['followups', () => followups(s, w)]] as const) {
      try { const r = await fn(); if (r) out.push(`${name}: ${r}`); } catch (e: any) { out.push(`${name}: error ${String(e.message).slice(0, 160)}`); }
    }
    if (out.length) await logActivity('system', null, 'autopilot', out.join(' | ').slice(0, 900));
    return out;
  } finally {
    await releaseAutonomousTick(lease);
  }
}

export async function recentAutopilotRuns(limit = 8) {
  return db.select().from(schema.activityLogs).where(eq(schema.activityLogs.action, 'autopilot')).orderBy(desc(schema.activityLogs.id)).limit(limit);
}
