import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { db, schema } from '@/db';
import { anyProviderReady } from '@/lib/llm/health';
import { pendingApprovals } from './core';
import { housekeeping, kickWorker } from '@/lib/agents/orchestrator';
import { isServerless } from '@/lib/runtime';
import { intelSnapshot } from '@/lib/intel/service';
import { taskCode } from '@/lib/util';

export async function officeSnapshot(opts: { maintain?: boolean } = {}) {
  if (opts.maintain && isServerless()) {
    const h = await housekeeping();
    if (h.queued) kickWorker();
    // Refresh the Instagram long-lived token when it gets old (no network call otherwise; no-op when not connected).
    const { refreshInstagramToken } = await import('@/lib/channels/integrations');
    void refreshInstagramToken().catch(() => {});
  }
  const agents = await db.select().from(schema.agents);
  const jobIds = agents.map((a) => a.currentJobId).filter((x): x is number => !!x);
  const jobs = jobIds.length ? await db.select().from(schema.agentJobs).where(inArray(schema.agentJobs.id, jobIds)) : [];
  const queue = await db.select().from(schema.agentJobs).where(inArray(schema.agentJobs.status, ['QUEUED', 'WAITING_PROVIDER', 'RUNNING']));
  const execQueue = await db.select({ agentId: schema.executions.agentId }).from(schema.executions).where(inArray(schema.executions.status, ['QUEUED', 'PLANNING', 'EXECUTING', 'VERIFYING', 'WAITING_APPROVAL', 'WAITING_INPUT']));
  const now = new Date();
  const meetings = await db.select().from(schema.meetings).where(and(lte(schema.meetings.startAt, new Date(now.getTime() + 864e5)), gte(schema.meetings.endAt, now)));
  const approvals = await pendingApprovals();
  const provider = await anyProviderReady();
  const tasks = await db.select().from(schema.tasks);
  const sections = await db.select().from(schema.proposalSections);
  const recent = await db.select().from(schema.agentEvents).orderBy(desc(schema.agentEvents.id)).limit(8);
  const wall = await projectWall();
  return {
    wall,
    recentEvents: recent.map((e) => ({ id: e.id, agentId: e.agentId, type: e.type, message: e.message, at: e.createdAt })),
    agents: agents.map((a) => ({
      id: a.id, name: a.name, role: a.role, status: a.status, statusDetail: a.statusDetail, appearance: a.appearance, supportsMemberId: a.supportsMemberId,
      currentJob: jobs.find((j) => j.id === a.currentJobId) ? { id: a.currentJobId!, prompt: jobs.find((j) => j.id === a.currentJobId)!.prompt, kind: jobs.find((j) => j.id === a.currentJobId)!.kind } : null,
      queued: queue.filter((j) => j.agentId === a.id && j.status === 'QUEUED').length + execQueue.filter((x) => x.agentId === a.id).length,
      waitingProvider: queue.filter((j) => j.agentId === a.id && j.status === 'WAITING_PROVIDER').length,
      pendingApprovals: approvals.filter((p) => p.agentId === a.id).length,
    })),
    meetings: meetings.map((m) => ({ id: m.id, title: m.title, topic: m.topic, startAt: m.startAt, endAt: m.endAt, agentIds: m.agentIds, memberIds: m.memberIds, active: m.startAt <= now })),
    provider,
    stats: {
      openTasks: tasks.filter((t) => t.status !== 'done').length, doneTasks: tasks.filter((t) => t.status === 'done').length,
      blocked: tasks.filter((t) => t.status === 'blocked').length,
      proposalFinal: sections.filter((s) => s.status === 'final').length, proposalTotal: sections.length,
      approvals: approvals.length,
    },
  };
}

export async function agentDetail(id: string) {
  const [a] = await db.select().from(schema.agents).where(eq(schema.agents.id, id));
  if (!a) return null;
  const history = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.agentId, id)).orderBy(desc(schema.agentJobs.id)).limit(15);
  const events = await db.select().from(schema.agentEvents).where(eq(schema.agentEvents.agentId, id)).orderBy(desc(schema.agentEvents.id)).limit(25);
  const approvals = await pendingApprovals(id);
  const [member] = a.supportsMemberId ? await db.select({ fullName: schema.members.fullName }).from(schema.members).where(eq(schema.members.id, a.supportsMemberId)) : [];
  const lastReport = history.find((j) => j.status === 'COMPLETED' || j.status === 'WAITING_APPROVAL');
  return {
    agent: { id: a.id, name: a.name, role: a.role, status: a.status, statusDetail: a.statusDetail, capabilities: a.capabilities, permissions: a.permissions, supports: member?.fullName ?? null, currentJobId: a.currentJobId },
    queue: history.filter((j) => ['QUEUED', 'RUNNING', 'WAITING_PROVIDER'].includes(j.status)).map((j) => ({ id: j.id, kind: j.kind, status: j.status, prompt: j.prompt, error: j.error })),
    history: history.map((j) => ({ id: j.id, kind: j.kind, status: j.status, prompt: j.prompt, provider: j.provider, model: j.model, createdAt: j.createdAt, finishedAt: j.finishedAt })),
    events: events.map((e) => ({ id: e.id, jobId: e.jobId, type: e.type, message: e.message, createdAt: e.createdAt })),
    lastReport: lastReport ? { id: lastReport.id, prompt: lastReport.prompt, result: lastReport.result, provider: lastReport.provider, model: lastReport.model, finishedAt: lastReport.finishedAt } : null,
    approvals: approvals.map((p) => ({ id: p.id, domain: p.domain, summary: p.summary, createdAt: p.createdAt })),
  };
}

/** Real figures for the Central Project Wall and the division screens. Nothing here is invented: every row comes from the database. */
export async function projectWall() {
  const snap = await intelSnapshot();
  const name = (id: string | null) => (id ? id.charAt(0).toUpperCase() + id.slice(1) : 'unassigned');
  const open = snap.tasks.filter((t) => t.status !== 'done');
  const workload = snap.members.map((m) => ({ member: name(m.id), open: open.filter((t) => t.ownerMemberId === m.id).length }));
  const deadlines = open.filter((t) => t.dueDate).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!)).slice(0, 6)
    .map((t) => ({ code: taskCode(t.id), title: t.title, due: t.dueDate!, owner: name(t.ownerMemberId), risk: snap.riskOf(t.id)?.level ?? 'none' }));
  const critical = snap.top.slice(0, 5).map((r) => { const t = snap.tasks.find((x) => x.id === r.taskId)!; return { code: taskCode(t.id), title: t.title, level: r.level, reason: r.reasons[0] ?? '' }; });
  const blocked = snap.blocked.slice(0, 4).map((t: any) => ({ code: taskCode(t.id), title: t.title, blocker: t.blocker ?? '' }));
  const byDivision = ['PRODUCT', 'OPERATIONS', 'FINANCE', 'TECHNICAL'].map((d) => {
    const ts = snap.tasks.filter((t) => t.division === d);
    return { division: d, open: ts.filter((t) => t.status !== 'done').length, done: ts.filter((t) => t.status === 'done').length, blocked: ts.filter((t) => t.status === 'blocked').length,
      next: ts.filter((t) => t.status !== 'done').sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9')).slice(0, 4).map((t) => ({ code: taskCode(t.id), title: t.title, status: t.status, due: t.dueDate })) };
  });
  return {
    today: snap.today, counts: snap.counts,
    milestones: snap.milestones.slice(0, 6).map((m) => ({ title: m.title, due: m.dueDate, status: m.status, risk: m.risk.level, open: m.risk.open, done: m.risk.done })),
    deadlines, workload, critical, blocked, byDivision,
    progress: { done: snap.tasks.filter((t) => t.status === 'done').length, total: snap.tasks.length },
  };
}
