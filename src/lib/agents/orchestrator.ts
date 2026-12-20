import { and, asc, desc, eq, inArray, lte, gte } from 'drizzle-orm';
import { db, schema } from '@/db';
import { publish } from '@/lib/events';
import { logActivity, notify } from '@/lib/audit';
import { managedGenerate } from '@/lib/llm/managed';
import { anyProviderReady } from '@/lib/llm/health';
import { NoProviderAvailableError, ResourceBudgetError } from '@/lib/llm/types';
import { budgetCanStart } from '@/lib/llm/resourceBudget';
import { buildContext } from './context';
import { actionGuide, applyActions, extractActions } from './actions';
import { jobCode } from '@/lib/util';
import { isSpecial, planSpecial, specialFailed } from './special';
import { isServerless } from '@/lib/runtime';
import { sql, lt } from 'drizzle-orm';

export type JobKind = 'ASK' | 'DELEGATE' | 'RESEARCH' | 'REPORT' | 'BRIEFING' | 'NEXT_ACTIONS' | 'EVIDENCE_EXTRACT' | 'RESEARCH_EVIDENCE';
type Job = typeof schema.agentJobs.$inferSelect;

const ACTIVE = ['QUEUED', 'RUNNING', 'WAITING_PROVIDER'];
const g = globalThis as unknown as { __pkmWorker?: { timer: NodeJS.Timeout; running: Set<number>; lastProviderCheck: number; started: boolean } };

export const shortTitle = (s: string) => (s.length > 70 ? s.slice(0, 67) + '…' : s);

export async function setAgentStatus(agentId: string, status: string, statusDetail: string, currentJobId: number | null) {
  await db.update(schema.agents).set({ status, statusDetail: statusDetail.slice(0, 300), currentJobId, updatedAt: new Date() }).where(eq(schema.agents.id, agentId));
  publish({ type: 'agent', agentId, status, statusDetail, currentJobId });
}

async function jobEvent(job: Pick<Job, 'id' | 'agentId'>, type: string, message: string, status?: string) {
  await db.insert(schema.agentEvents).values({ jobId: job.id, agentId: job.agentId, type, message: message.slice(0, 1000) });
  publish({ type: 'job', jobId: job.id, agentId: job.agentId, event: type, message, status });
}

export async function enqueueJob(input: { agentId: string; prompt: string; kind: JobKind; requestedBy: string | null; taskId?: number | null; payload?: unknown }) {
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, input.agentId));
  if (!agent) throw new Error(`Unknown agent "${input.agentId}".`);
  const prompt = input.prompt.trim().slice(0, 4000);
  if (prompt.length < 3) throw new Error('The request is empty.');
  // Avoid duplicate executions of the same request.
  const dup = await db.select().from(schema.agentJobs).where(and(eq(schema.agentJobs.agentId, input.agentId), eq(schema.agentJobs.prompt, prompt), inArray(schema.agentJobs.status, ACTIVE)));
  if (dup.length) return { job: dup[0], duplicate: true };
  const [job] = await db.insert(schema.agentJobs).values({ agentId: input.agentId, prompt, kind: input.kind, requestedBy: input.requestedBy, taskId: input.taskId ?? null, payload: input.payload ?? null }).returning();
  await jobEvent(job, 'queued', `${jobCode(job.id)} queued: ${shortTitle(prompt)}`, 'QUEUED');
  await logActivity(input.requestedBy ? 'member' : 'system', input.requestedBy, `agent.${input.kind.toLowerCase()}`, `${agent.name} (${agent.id}) ← ${jobCode(job.id)} ${shortTitle(prompt)}`);
  kickWorker();
  return { job, duplicate: false };
}

export async function retryJob(jobId: number) {
  const [job] = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.id, jobId));
  if (!job) throw new Error(`${jobCode(jobId)} not found.`);
  if (!['WAITING_PROVIDER', 'FAILED'].includes(job.status)) throw new Error(`${jobCode(jobId)} is ${job.status}; only waiting or failed jobs can be retried.`);
  await db.update(schema.agentJobs).set({ status: 'QUEUED', error: null }).where(eq(schema.agentJobs.id, jobId));
  await jobEvent(job, 'queued', `${jobCode(job.id)} re-queued for retry`, 'QUEUED');
  kickWorker();
}

export async function cancelJob(jobId: number, by: string) {
  const [job] = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.id, jobId));
  if (!job) throw new Error(`${jobCode(jobId)} not found.`);
  if (!['QUEUED', 'WAITING_PROVIDER', 'FAILED'].includes(job.status)) throw new Error(`${jobCode(jobId)} is ${job.status} and cannot be cancelled now.`);
  await db.update(schema.agentJobs).set({ status: 'CANCELLED', finishedAt: new Date() }).where(eq(schema.agentJobs.id, jobId));
  await specialFailed(job, 'cancelled by ' + by).catch(() => {});
  await jobEvent(job, 'cancelled', `${jobCode(job.id)} cancelled by ${by}`, 'CANCELLED');
}

async function supportedMember(agentId: string) {
  const [a] = await db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
  return a?.supportsMemberId ?? null;
}

/** Runs one job end-to-end. Exported for integration tests. */
export async function runJob(jobId: number) {
  // Atomically claim the job so two serverless invocations can never run it twice.
  const [job] = await db.update(schema.agentJobs).set({ status: 'RUNNING', startedAt: new Date(), attempts: sql`${schema.agentJobs.attempts} + 1`, error: null })
    .where(and(eq(schema.agentJobs.id, jobId), eq(schema.agentJobs.status, 'QUEUED'))).returning();
  if (!job) return;
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, job.agentId));

  // 1. Preflight: never show an agent as working when no free provider can answer.
  const pre = await anyProviderReady();
  if (!pre.ready) {
    await db.update(schema.agentJobs).set({ status: 'WAITING_PROVIDER', error: pre.reason, startedAt: null }).where(eq(schema.agentJobs.id, job.id));
    await jobEvent(job, 'waiting_provider', `AI provider unavailable — request saved. ${pre.reason}`, 'WAITING_PROVIDER');
    if (agent.status === 'IDLE' || agent.status === 'COMPLETED') await setAgentStatus(agent.id, 'IDLE', 'AI provider unavailable — 1+ request waiting', null);
    return;
  }

  const working = ['RESEARCH', 'EVIDENCE_EXTRACT', 'RESEARCH_EVIDENCE'].includes(job.kind) ? 'RESEARCHING' : 'WORKING';
  await setAgentStatus(agent.id, working, shortTitle(job.prompt), job.id);
  await jobEvent(job, 'started', `${agent.name} started ${jobCode(job.id)}`, 'RUNNING');

  try {
    if (isSpecial(job.kind)) {
      await jobEvent(job, 'context', 'Reading the records for this request');
      const plan = await planSpecial(job);
      await jobEvent(job, 'llm_request', 'Sending request to the free LLM provider');
      const res = await managedGenerate({ system: plan.system, prompt: plan.prompt, maxTokens: plan.maxTokens }, {
        priority: job.kind === 'REPORT' ? 'project_analysis' : 'user_request',
        onFallback: (from, reason) => { void jobEvent(job, 'fallback', `${from} unavailable (${reason.slice(0, 120)}), trying next free provider`); },
      });
      await jobEvent(job, 'llm_response', `Answer received from ${res.provider} · ${res.model}`);
      const result = await plan.post(res.text, { provider: res.provider, model: res.model });
      await db.update(schema.agentJobs).set({ status: 'COMPLETED', result, provider: res.provider, model: res.model, finishedAt: new Date() }).where(eq(schema.agentJobs.id, job.id));
      await jobEvent(job, 'completed', `${jobCode(job.id)} finished`, 'COMPLETED');
      await logActivity('agent', agent.id, `agent.${job.kind.toLowerCase()}`, `${jobCode(job.id)} ${shortTitle(job.prompt)} (${res.provider}/${res.model})`);
      if (job.requestedBy) await notify(job.requestedBy, `${agent.name} finished ${jobCode(job.id)}: ${shortTitle(job.prompt)}`, `/agents/${agent.id}`);
      await setAgentStatus(agent.id, 'COMPLETED', shortTitle(job.prompt), job.id);
      if (!isServerless()) setTimeout(() => { void settleCompleted(agent.id, job.id); }, 7000);
      return;
    }
    await jobEvent(job, 'context', 'Reading current project records');
    const context = await buildContext(agent.id);
    const lang = (process.env.AGENT_LANGUAGE ?? 'id') === 'en' ? 'Answer in English.' : 'Jawab dalam Bahasa Indonesia yang jelas dan ringkas.';
    const [requester] = job.requestedBy ? await db.select().from(schema.members).where(eq(schema.members.id, job.requestedBy)) : [];
    const system = `${agent.instructions}\n${lang}\n\n${actionGuide(agent.permissions)}`;
    const prompt = `PROJECT DATA (from the application database):\n${context}\n\nREQUEST (${job.kind}) from ${requester?.fullName ?? 'the system'}:\n${job.prompt}`;
    await jobEvent(job, 'llm_request', 'Sending request to the free LLM provider');
    const res = await managedGenerate({ system, prompt, maxTokens: job.kind === 'REPORT' ? 1400 : 1000, light: job.kind === 'ASK' && job.prompt.length < 160 }, {
      onFallback: (from, reason) => { void jobEvent(job, 'fallback', `${from} unavailable (${reason.slice(0, 120)}), trying next free provider`); },
    });
    await jobEvent(job, 'llm_response', `Answer received from ${res.provider} · ${res.model}`);

    const { report, actions, parseError } = extractActions(res.text);
    const outcomes = actions.length ? await applyActions(agent.id, job.id, agent.permissions, actions) : [];
    for (const o of outcomes) await jobEvent(job, 'action', `${o.ok ? '✓' : '✗'} ${o.type}: ${o.note}`);
    if (parseError) await jobEvent(job, 'action', parseError);
    const result = report + (outcomes.length ? `\n\n---\nActions:\n${outcomes.map((o) => `- ${o.ok ? '✓' : '✗'} ${o.note}`).join('\n')}` : '');

    const pendingApprovals = outcomes.filter((o) => o.approvalId).length;
    await db.update(schema.agentJobs).set({ status: pendingApprovals ? 'WAITING_APPROVAL' : 'COMPLETED', result, provider: res.provider, model: res.model, finishedAt: new Date() }).where(eq(schema.agentJobs.id, job.id));
    await jobEvent(job, 'completed', `${jobCode(job.id)} finished${pendingApprovals ? `, ${pendingApprovals} action(s) waiting for approval` : ''}`, pendingApprovals ? 'WAITING_APPROVAL' : 'COMPLETED');
    await logActivity('agent', agent.id, 'agent.report', `${jobCode(job.id)} ${shortTitle(job.prompt)} (${res.provider}/${res.model})`);
    if (job.requestedBy) await notify(job.requestedBy, `${agent.name} finished ${jobCode(job.id)}`, `/agents/${agent.id}`);
    if (pendingApprovals) {
      await setAgentStatus(agent.id, 'WAITING_APPROVAL', `${pendingApprovals} action(s) need approval`, job.id);
      await notify(await supportedMember(agent.id), `${agent.name} is waiting for your approval`, '/approvals');
    } else {
      await setAgentStatus(agent.id, 'COMPLETED', shortTitle(job.prompt), job.id);
      setTimeout(() => { void settleCompleted(agent.id, job.id); }, 7000);
    }
  } catch (e: any) {
    if (e instanceof NoProviderAvailableError || e instanceof ResourceBudgetError) {
      await db.update(schema.agentJobs).set({ status: 'WAITING_PROVIDER', error: e.message, ...(e instanceof ResourceBudgetError ? { attempts: job.attempts } : {}) }).where(eq(schema.agentJobs.id, job.id));
      await jobEvent(job, 'waiting_provider', `No free provider answered — request saved for retry. ${e.message}`, 'WAITING_PROVIDER');
      await setAgentStatus(agent.id, 'IDLE', 'AI provider unavailable — request saved', null);
    } else {
      const msg = e?.message ?? String(e);
      await db.update(schema.agentJobs).set({ status: 'FAILED', error: msg, finishedAt: new Date() }).where(eq(schema.agentJobs.id, job.id));
      await jobEvent(job, 'failed', `${jobCode(job.id)} failed: ${msg}`, 'FAILED');
      await specialFailed(job, msg).catch(() => {});
      await setAgentStatus(agent.id, 'BLOCKED', `Blocked: ${msg}`.slice(0, 280), job.id);
      await notify(await supportedMember(agent.id), `${agent.name} is blocked on ${jobCode(job.id)}: ${msg}`, `/agents/${agent.id}`);
      await logActivity('agent', agent.id, 'agent.blocked', `${jobCode(job.id)}: ${msg}`);
    }
  }
}

async function settleCompleted(agentId: string, jobId: number) {
  const [a] = await db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
  if (a && a.status === 'COMPLETED' && a.currentJobId === jobId) await setAgentStatus(agentId, 'IDLE', '', null);
}

export async function refreshAgentAfterApproval(agentId: string) {
  const pending = await db.select().from(schema.approvals).where(and(eq(schema.approvals.agentId, agentId), eq(schema.approvals.status, 'pending')));
  const [a] = await db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
  if (!a) return;
  // Close jobs whose approvals are all decided.
  const waiting = await db.select().from(schema.agentJobs).where(and(eq(schema.agentJobs.agentId, agentId), eq(schema.agentJobs.status, 'WAITING_APPROVAL')));
  for (const j of waiting) {
    if (!pending.some((p) => p.jobId === j.id)) {
      await db.update(schema.agentJobs).set({ status: 'COMPLETED' }).where(eq(schema.agentJobs.id, j.id));
      await jobEvent(j, 'completed', `${jobCode(j.id)} approvals decided`, 'COMPLETED');
    }
  }
  if (!pending.length && a.status === 'WAITING_APPROVAL') await setAgentStatus(agentId, 'IDLE', '', null);
}

export async function unblockAgent(agentId: string, by: string) {
  const [a] = await db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
  if (!a) throw new Error('Unknown agent');
  if (a.status !== 'BLOCKED') throw new Error(`${a.name} is not blocked.`);
  await setAgentStatus(agentId, 'IDLE', '', null);
  await logActivity('member', by, 'agent.unblock', a.name);
}

/** Agents attend real meetings: status MEETING while a scheduled meeting that lists them is in progress. */
export async function meetingTick(now = new Date()) {
  const active = await db.select().from(schema.meetings).where(and(lte(schema.meetings.startAt, now), gte(schema.meetings.endAt, now)));
  const inMeeting = new Map<string, string>();
  for (const m of active) for (const id of m.agentIds) inMeeting.set(id, m.title);
  const agents = await db.select().from(schema.agents);
  for (const a of agents) {
    const title = inMeeting.get(a.id);
    if (title && (a.status === 'IDLE' || a.status === 'COMPLETED')) await setAgentStatus(a.id, 'MEETING', title, null);
    else if (!title && a.status === 'MEETING') await setAgentStatus(a.id, 'IDLE', '', null);
  }
}

export async function processQueue() {
  const w = g.__pkmWorker; if (!w) return;
  const limit = Math.max(1, Number(process.env.AGENT_CONCURRENCY ?? 1));
  if (w.running.size >= limit) return;
  const queued = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.status, 'QUEUED')).orderBy(asc(schema.agentJobs.id)).limit(20);
  const busyAgents = new Set((await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.status, 'RUNNING'))).map((j) => j.agentId));
  for (const j of queued) {
    if (w.running.size >= limit) break;
    if (busyAgents.has(j.agentId) || w.running.has(j.id)) continue;
    busyAgents.add(j.agentId); w.running.add(j.id);
    runJob(j.id).catch((e) => console.error('[agents] job error', e)).finally(() => { w.running.delete(j.id); kickWorker(); });
  }
  if (!w.running.size && !(w as any).execBusy) {
    (w as any).execBusy = true;
    Promise.all([import('@/lib/exec/engine'), import('@/lib/knowledge/service')]).then(async ([m, k]) => { await k.drainKnowledge(90_000); await m.execHousekeeping(); await m.drainExecutions(60_000); }).catch((e) => console.error('[exec]', e)).finally(() => { (w as any).execBusy = false; });
  }
  // Every minute: if a provider became available, re-queue saved requests (max 5 automatic attempts).
  if (Date.now() - w.lastProviderCheck > 60_000) {
    w.lastProviderCheck = Date.now();
    const waiting = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.status, 'WAITING_PROVIDER')).orderBy(asc(schema.agentJobs.id)).limit(10);
    if (waiting.length && (await anyProviderReady()).ready) {
      for (const j of waiting) if (j.attempts < 5) {
        const priority = j.kind === 'REPORT' ? 'project_analysis' : 'user_request';
        if (!(await budgetCanStart(priority)).allowed) continue;
        await db.update(schema.agentJobs).set({ status: 'QUEUED' }).where(eq(schema.agentJobs.id, j.id));
        await jobEvent(j, 'queued', `${jobCode(j.id)} re-queued: a free provider is available again`, 'QUEUED');
      }
    }
  }
}

/** Serverless: run queued jobs inside the current request's lifetime (after the response is sent), bounded in time. */
export async function drainQueue(budgetMs = 240_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < budgetMs) {
    const running = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.status, 'RUNNING'));
    if (running.length >= Math.max(1, Number(process.env.AGENT_CONCURRENCY ?? 1))) break;
    const busy = new Set(running.map((j) => j.agentId));
    const queued = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.status, 'QUEUED')).orderBy(asc(schema.agentJobs.id)).limit(10);
    const next = queued.find((j) => !busy.has(j.agentId));
    if (!next) break;
    await runJob(next.id);
  }
  // Documents waiting for OCR/processing, then autonomous executions, share the same request-scoped time budget.
  { const { drainKnowledge } = await import('@/lib/knowledge/service'); const l = budgetMs - (Date.now() - t0); if (l > 40_000) await drainKnowledge(Math.min(l, 150_000)).catch((e) => console.error('[kb] drain', e)); }
  const left = budgetMs - (Date.now() - t0);
  if (left > 30_000) { const { drainExecutions } = await import('@/lib/exec/engine'); await drainExecutions(left); }
}

/** Housekeeping that a permanent worker would do; on serverless it runs on each office poll. Cheap and idempotent. */
export async function housekeeping() {
  const now = Date.now();
  // Jobs interrupted mid-run (function timeout / crash) go back to the queue.
  const stale = await db.update(schema.agentJobs).set({ status: 'QUEUED', startedAt: null })
    .where(and(eq(schema.agentJobs.status, 'RUNNING'), lt(schema.agentJobs.startedAt, new Date(now - 6 * 60_000)))).returning();
  for (const j of stale) {
    await jobEvent(j, 'queued', `${jobCode(j.id)} was interrupted and has been re-queued`, 'QUEUED');
    const [a] = await db.select().from(schema.agents).where(eq(schema.agents.id, j.agentId));
    if (a && a.currentJobId === j.id) await setAgentStatus(a.id, 'IDLE', '', null);
  }
  // "Completed" celebration lasts ~7 s, then the agent is idle again.
  for (const a of await db.select().from(schema.agents).where(and(eq(schema.agents.status, 'COMPLETED'), lt(schema.agents.updatedAt, new Date(now - 7000))))) {
    await setAgentStatus(a.id, 'IDLE', '', null);
  }
  await meetingTick();
  // Once a minute: retry saved requests if a provider is available again.
  const [last] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, 'lastProviderRequeue'));
  if (!last || now - Number(last.value) > 60_000) {
    await db.insert(schema.appSettings).values({ key: 'lastProviderRequeue', value: now }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value: now } });
    const waiting = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.status, 'WAITING_PROVIDER')).orderBy(asc(schema.agentJobs.id)).limit(10);
    if (waiting.length && (await anyProviderReady()).ready) {
      for (const j of waiting) if (j.attempts < 5) {
        const priority = j.kind === 'REPORT' ? 'project_analysis' : 'user_request';
        if (!(await budgetCanStart(priority)).allowed) continue;
        await db.update(schema.agentJobs).set({ status: 'QUEUED' }).where(eq(schema.agentJobs.id, j.id));
        await jobEvent(j, 'queued', `${jobCode(j.id)} re-queued: a free provider is available again`, 'QUEUED');
      }
    }
  }
  const queued = await db.select({ id: schema.agentJobs.id }).from(schema.agentJobs).where(eq(schema.agentJobs.status, 'QUEUED')).limit(1);
  // Autopilot also runs on normal app traffic (at most every 10 minutes), in addition to the hourly cron.
  const [lastAuto] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, 'lastAutopilotTick'));
  if (!lastAuto || now - Number(lastAuto.value) > 600_000) {
    await db.insert(schema.appSettings).values({ key: 'lastAutopilotTick', value: now }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value: now } });
    const { autopilotTick } = await import('@/lib/autopilot');
    void autopilotTick().catch((e) => console.error('[autopilot]', e));
  }
  const { execHousekeeping } = await import('@/lib/exec/engine');
  const ex = await execHousekeeping();
  const { knowledgePending } = await import('@/lib/knowledge/service');
  return { queued: queued.length > 0 || ex.runnable || (await knowledgePending()) };
}

async function scheduleDrain() {
  try {
    const { after } = await import('next/server');
    after(() => drainQueue().catch((e) => console.error('[agents] drain', e)));
  } catch {
    // Outside a request (scripts/tests): nothing to schedule.
  }
}

let kickPending = false;
export function kickWorker() {
  if (isServerless()) { void scheduleDrain(); return; }
  if (!g.__pkmWorker || kickPending) return;
  kickPending = true;
  setTimeout(() => { kickPending = false; processQueue().catch((e) => console.error('[agents]', e)); }, 50);
}

export async function startWorker() {
  if (isServerless()) return; // Vercel: no permanent process; jobs run per request (see drainQueue/housekeeping).
  if (g.__pkmWorker?.started) return;
  g.__pkmWorker = { timer: null as any, running: new Set(), lastProviderCheck: 0, started: true };
  // Recover from a restart: jobs that were mid-run go back to the queue; agents return to idle.
  try {
    await db.update(schema.agentJobs).set({ status: 'QUEUED' }).where(eq(schema.agentJobs.status, 'RUNNING'));
    for (const a of await db.select().from(schema.agents)) {
      if (['WORKING', 'RESEARCHING', 'COMPLETED', 'MEETING'].includes(a.status)) await setAgentStatus(a.id, 'IDLE', '', null);
    }
  } catch (e) { console.error('[agents] recovery skipped:', (e as Error).message); }
  let n = 0;
  g.__pkmWorker.timer = setInterval(() => {
    processQueue().catch((e) => console.error('[agents]', e));
    if (n++ % 8 === 0) meetingTick().catch((e) => console.error('[meetings]', e));
  }, 2000);
  console.log('[agents] worker started (concurrency', process.env.AGENT_CONCURRENCY ?? 1, ')');
}

export function stopWorker() {
  if (g.__pkmWorker) { clearInterval(g.__pkmWorker.timer); g.__pkmWorker = undefined; }
}

export async function agentHistory(agentId: string, limit = 20) {
  return db.select().from(schema.agentJobs).where(eq(schema.agentJobs.agentId, agentId)).orderBy(desc(schema.agentJobs.id)).limit(limit);
}
export async function jobEvents(jobId: number) {
  return db.select().from(schema.agentEvents).where(eq(schema.agentEvents.jobId, jobId)).orderBy(asc(schema.agentEvents.id));
}
