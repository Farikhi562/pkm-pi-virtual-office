import { z } from 'zod';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { logActivity } from '@/lib/audit';
import { publish } from '@/lib/events';
import { ForbiddenError, type Actor } from '@/lib/rbac';
import { createTask, UserError, zParse } from '@/lib/services/core';
import { financeSnapshot, upcomingFollowUps, listIssues, listSocial, listMeetings } from '@/lib/services/domains';
import { analyzeTasks } from '@/lib/agents/context';
import { taskCode, todayISO } from '@/lib/util';
import { evCode, categoryLabel } from '@/lib/evidence/constants';
import { coverage } from '@/lib/evidence/service';
import { buildContext, criticalChain, findCycle, milestoneRisk, taskRisk, daysBetween, RISK_ORDER, type Risk, type RiskLevel } from './risk';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const isLeader = (a: Actor) => a.role === 'ADMIN';

// ---------------- snapshot ----------------
export async function intelSnapshot(today = todayISO()) {
  const [tasks, milestones, approvals, members] = await Promise.all([
    db.select().from(schema.tasks), db.select().from(schema.milestones).orderBy(schema.milestones.dueDate),
    db.select().from(schema.approvals).where(eq(schema.approvals.status, 'pending')),
    db.select({ id: schema.members.id, fullName: schema.members.fullName, division: schema.members.division }).from(schema.members),
  ]);
  const taskApprovals = approvals.filter((a: any) => a.payload?.taskId).map((a: any) => ({ taskId: Number(a.payload.taskId), id: a.id }));
  const ctx = buildContext(tasks as any, milestones, taskApprovals, today);
  const risks = tasks.map((t) => taskRisk(t as any, ctx));
  const riskOf = (id: number) => risks.find((r) => r.taskId === id)!;
  const ms = milestones.map((m) => ({ ...m, risk: milestoneRisk(m, risks, ctx) }));
  const a = analyzeTasks(tasks, today);
  const counts = Object.fromEntries(RISK_ORDER.map((l) => [l, risks.filter((r) => r.level === l).length])) as Record<RiskLevel, number>;
  return {
    today, tasks, members, milestones: ms, risks, riskOf, counts,
    blocked: a.blocked, overdue: a.overdue, conflicts: a.conflicts, waitingApproval: taskApprovals,
    chain: criticalChain(tasks as any),
    top: risks.filter((r) => r.level === 'critical' || r.level === 'high').sort((x, y) => RISK_ORDER.indexOf(y.level) - RISK_ORDER.indexOf(x.level)),
  };
}

// ---------------- milestones & dependencies (team leader) ----------------
export const milestoneInput = z.object({ title: z.string().trim().min(3).max(200), description: z.string().max(2000).default(''), dueDate: isoDate, status: z.enum(['planned', 'in_progress', 'done']).default('planned') });
export async function saveMilestone(actor: Actor, input: z.input<typeof milestoneInput>, id?: number) {
  if (!isLeader(actor)) throw new ForbiddenError('Only the team leader manages milestones.');
  const v = zParse(milestoneInput, input);
  const [row] = id ? await db.update(schema.milestones).set(v).where(eq(schema.milestones.id, id)).returning() : await db.insert(schema.milestones).values({ ...v, createdBy: actor.id }).returning();
  await logActivity('member', actor.id, id ? 'milestone.update' : 'milestone.create', `${row.title} (${row.dueDate})`);
  publish({ type: 'data', scope: 'intel' });
  return row;
}

/** Dependencies are only ever created by people (the team leader); the system never infers them. */
export async function setDependencies(actor: Actor, taskId: number, deps: number[], milestoneId?: number | null) {
  if (!isLeader(actor)) throw new ForbiddenError('Only the team leader manages task dependencies.');
  const all = await db.select().from(schema.tasks);
  const map = new Map(all.map((t) => [t.id, t]));
  if (!map.has(taskId)) throw new UserError(`${taskCode(taskId)} does not exist.`);
  const clean = [...new Set(deps)].filter((d) => d !== taskId);
  for (const d of clean) if (!map.has(d)) throw new UserError(`${taskCode(d)} does not exist.`);
  const cyc = findCycle(map as any, taskId, clean);
  if (cyc) throw new UserError(`That would create a circular dependency: ${cyc.map(taskCode).join(' → ')}`);
  const set: any = { dependsOn: clean, updatedAt: new Date() };
  if (milestoneId !== undefined) set.milestoneId = milestoneId;
  await db.update(schema.tasks).set(set).where(eq(schema.tasks.id, taskId));
  await logActivity('member', actor.id, 'task.dependencies', `${taskCode(taskId)} depends on ${clean.map(taskCode).join(', ') || 'nothing'}${milestoneId !== undefined ? `; milestone ${milestoneId ?? 'none'}` : ''}`);
  publish({ type: 'data', scope: 'tasks' });
}

// ---------------- briefings ----------------
const SCOPE: Record<string, string[] | null> = { fauzan: null, chantika: ['OPERATIONS'], dian: ['FINANCE'], fawwaz: ['TECHNICAL'] };

export async function briefingFacts(memberId: string) {
  const snap = await intelSnapshot();
  const today = snap.today;
  const [m] = await db.select().from(schema.members).where(eq(schema.members.id, memberId));
  if (!m) throw new UserError('Unknown member.');
  const all = m.role === 'ADMIN';
  const divs = SCOPE[memberId] ?? (all ? null : [m.division]);
  const mine = (t: typeof snap.tasks[number]) => all || t.ownerMemberId === memberId || (divs?.includes(t.division) ?? false);
  const open = snap.tasks.filter((t) => t.status !== 'done' && mine(t));
  const line = (t: typeof snap.tasks[number]) => { const r = snap.riskOf(t.id); return { ref: taskCode(t.id), title: t.title, owner: t.ownerMemberId, due: t.dueDate, status: t.status, risk: r.level, why: r.reasons.slice(0, 3) }; };
  const ranked = [...open].sort((x, y) => RISK_ORDER.indexOf(snap.riskOf(y.id).level) - RISK_ORDER.indexOf(snap.riskOf(x.id).level) || (x.dueDate ?? '9').localeCompare(y.dueDate ?? '9'));
  const cov = await coverage();
  const facts: any = {
    member: { id: m.id, name: m.fullName, scope: all ? 'all divisions' : divs?.join(', ') },
    date: today,
    condition: { openTasks: open.length, done: snap.tasks.filter((t) => t.status === 'done' && mine(t)).length, riskCounts: snap.counts },
    todayDeadlines: open.filter((t) => t.dueDate === today).map(line),
    overdue: open.filter((t) => t.dueDate && t.dueDate < today).map(line),
    topTasks: ranked.slice(0, 5).map(line),
    blocked: open.filter((t) => t.status === 'blocked').map(line),
    milestones: snap.milestones.filter((x) => x.status !== 'done' && daysBetween(today, x.dueDate) <= 21).map((x) => ({ title: x.title, due: x.dueDate, risk: x.risk.level, open: x.risk.open, why: x.risk.reasons.slice(0, 3) })),
    sections: cov.filter((c) => (all || c.ownerMemberId === memberId) && (c.status !== 'final')).filter((c) => c.state !== 'supported' || c.status === 'not_started').slice(0, 8)
      .map((c) => ({ ref: c.code, title: c.title, status: c.status, evidence: c.state, missing: c.missingCategories.map(categoryLabel) })),
  };
  if (all || memberId === 'dian') {
    const f = await financeSnapshot();
    facts.finance = { rabTotal: f.budget.total, spent: f.ledger.expense, remaining: f.ledger.remainingBudget, failingRules: f.checks.filter((c) => !c.ok).map((c) => `${c.label}: ${c.message}`), expensesWithoutReceipt: f.txns.filter((t) => t.kind === 'expense' && !t.evidencePath).map((t) => `#${t.id} ${t.description} (${t.amount})`).slice(0, 8) };
  }
  if (all || memberId === 'chantika') {
    const [fu, meet, social] = await Promise.all([upcomingFollowUps(7), listMeetings(0), listSocial()]);
    facts.partners = fu.map((p) => ({ name: p.name, followUp: p.nextFollowUp, status: p.status }));
    facts.meetings = meet.filter((x) => daysBetween(today, x.startAt.toISOString().slice(0, 10)) <= 7).map((x) => ({ title: x.title, at: x.startAt.toISOString().slice(0, 16) }));
    facts.publications = social.filter((c) => c.scheduledAt && c.scheduledAt >= today && daysBetween(today, c.scheduledAt) <= 7).map((c) => ({ title: c.title, date: c.scheduledAt, status: c.status }));
  }
  if (all || memberId === 'fawwaz') {
    const iss = (await listIssues()).filter((i) => i.status !== 'done');
    facts.technical = { open: iss.length, bugs: iss.filter((i) => i.type === 'bug').map((i) => `ISS-${i.id} ${i.title} (${i.priority})`), testing: iss.filter((i) => i.status === 'testing').map((i) => `ISS-${i.id} ${i.title}`) };
  }
  const ev = await db.select().from(schema.evidence).where(inArray(schema.evidence.status, ['awaiting_review', 'extracted']));
  facts.evidenceToReview = ev.filter((e) => all || e.responsibleMemberId === memberId || (divs?.includes(e.division) ?? false)).map((e) => `${evCode(e.id)} ${e.title} (${e.status})`);
  facts.priorities = (await generateNextActions(memberId, { persist: false })).map((r) => `${r.title} — ${r.reason}`);
  return facts;
}

export function renderBriefing(f: any): string {
  const L: string[] = [];
  const list = (title: string, items: string[]) => { if (items?.length) { L.push(`\n${title}`); items.forEach((i) => L.push(`• ${i}`)); } };
  const t = (x: any) => `${x.ref} ${x.title}${x.owner ? ` (${x.owner})` : ''}${x.due ? `, due ${x.due}` : ''} — ${x.risk}${x.why?.length ? `: ${x.why.join('; ')}` : ''}`;
  L.push(`Briefing ${f.date} — ${f.member.name} (${f.member.scope})`);
  L.push(`Open tasks ${f.condition.openTasks} · done ${f.condition.done} · risk: critical ${f.condition.riskCounts.critical}, high ${f.condition.riskCounts.high}, moderate ${f.condition.riskCounts.moderate}`);
  list('Deadlines today', f.todayDeadlines.map(t)); list('Overdue', f.overdue.map(t)); list('Most important unfinished tasks', f.topTasks.map(t)); list('Blocked', f.blocked.map(t));
  list('Upcoming milestones (21 days)', f.milestones.map((m: any) => `${m.title}, due ${m.due} — ${m.risk}${m.why.length ? ': ' + m.why.join('; ') : ''}`));
  list('Proposal sections needing attention', f.sections.map((s: any) => `${s.ref} ${s.title} — ${s.status}, evidence ${s.evidence}${s.missing.length ? ` (missing: ${s.missing.join(', ')})` : ''}`));
  if (f.finance) list('Finance', [`RAB ${f.finance.rabTotal} · spent ${f.finance.spent} · remaining ${f.finance.remaining}`, ...f.finance.failingRules.map((x: string) => '⚠ ' + x), ...f.finance.expensesWithoutReceipt.map((x: string) => 'No receipt: ' + x)]);
  if (f.partners) list('Partner follow-ups (7 days)', f.partners.map((p: any) => `${p.followUp} ${p.name} [${p.status}]`));
  if (f.meetings) list('Meetings (7 days)', f.meetings.map((m: any) => `${m.at} ${m.title}`));
  if (f.publications) list('Publications (7 days)', f.publications.map((p: any) => `${p.date} ${p.title} [${p.status}]`));
  if (f.technical) list('Technical', [`${f.technical.open} open issue(s)`, ...f.technical.bugs.map((b: string) => 'Bug: ' + b), ...f.technical.testing.map((b: string) => 'Testing: ' + b)]);
  list('Evidence waiting for review', f.evidenceToReview);
  list('Recommended priorities', f.priorities);
  if (L.length <= 2) L.push('\nNothing recorded needs attention. Add tasks, milestones and evidence to get a richer briefing.');
  return L.join('\n');
}

export async function createBriefing(actor: Actor, memberId: string, withAi: boolean) {
  if (!isLeader(actor) && actor.id !== memberId) throw new ForbiddenError('You can only generate your own briefing.');
  const facts = await briefingFacts(memberId);
  const [b] = await db.insert(schema.briefings).values({ memberId, day: facts.date, facts }).returning();
  let jobId: number | null = null;
  if (withAi) {
    const { enqueueJob } = await import('@/lib/agents/orchestrator');
    const { job } = await enqueueJob({ agentId: 'coordinator', kind: 'BRIEFING', requestedBy: actor.id, prompt: `Daily briefing for ${facts.member.name} (${facts.date})`, payload: { briefingId: b.id } });
    jobId = job.id;
    await db.update(schema.briefings).set({ jobId }).where(eq(schema.briefings.id, b.id));
  }
  await logActivity('member', actor.id, 'intel.briefing', `${memberId} ${facts.date}${withAi ? ' (+AI narrative)' : ''}`);
  return { ...b, jobId };
}

export async function latestBriefing(memberId: string) {
  const [b] = await db.select().from(schema.briefings).where(eq(schema.briefings.memberId, memberId)).orderBy(desc(schema.briefings.id)).limit(1);
  return b ?? null;
}

// ---------------- next actions ----------------
export interface Candidate { key: string; memberId: string; title: string; reason: string; priority: 'low' | 'medium' | 'high' | 'critical'; milestoneId: number | null; relatedTaskIds: number[]; dependency: string; suggestedOwner: string | null; evidence: string[]; score: number }
const PRI_SCORE = { low: 1, medium: 2, high: 3, critical: 4 } as const;
const OWNER_BY_CATEGORY: Record<string, string> = { partner_profile: 'chantika', partner_interview: 'chantika', partner_problems: 'chantika', meeting_records: 'chantika', operational_documentation: 'chantika', business_performance: 'dian', financial_evidence: 'dian', technical_documentation: 'fawwaz', implementation_evidence: 'fawwaz', research_references: 'fawwaz' };

/** Deterministic candidates built only from database records. Each cites the records it is based on. */
export async function generateNextActions(memberId: string, opts: { persist?: boolean } = {}): Promise<Candidate[]> {
  const snap = await intelSnapshot();
  const [m] = await db.select().from(schema.members).where(eq(schema.members.id, memberId));
  if (!m) throw new UserError('Unknown member.');
  const all = m.role === 'ADMIN';
  const out: Candidate[] = [];
  const add = (c: Omit<Candidate, 'memberId' | 'score'>) => out.push({ ...c, memberId, score: PRI_SCORE[c.priority] * 10 });
  const ms = (id: number | null | undefined) => (id ? snap.milestones.find((x) => x.id === id) : undefined);

  for (const t of snap.tasks.filter((x) => x.status !== 'done' && (x.ownerMemberId === memberId || (all && !x.ownerMemberId)))) {
    const r = snap.riskOf(t.id);
    const deps = (t.dependsOn ?? []).filter((d) => snap.tasks.find((x) => x.id === d && x.status !== 'done'));
    if (!t.ownerMemberId && all) add({ key: `assign:${t.id}`, title: `Assign an owner to ${taskCode(t.id)} "${t.title}"`, reason: 'The task has no owner, so nobody is accountable for it.', priority: 'high', milestoneId: t.milestoneId, relatedTaskIds: [t.id], dependency: '', suggestedOwner: null, evidence: [taskCode(t.id)] });
    else if (t.status === 'blocked') add({ key: `unblock:${t.id}`, title: `Unblock ${taskCode(t.id)} "${t.title}"`, reason: `Blocked: ${t.blocker ?? 'no reason given'}. ${r.reasons.filter((x) => !x.startsWith('blocked')).join('; ')}`.trim(), priority: r.level === 'critical' ? 'critical' : 'high', milestoneId: t.milestoneId, relatedTaskIds: [t.id, ...deps], dependency: deps.map(taskCode).join(', '), suggestedOwner: memberId, evidence: [taskCode(t.id)] });
    else if (r.level === 'critical' || r.level === 'high') add({ key: `risk:${t.id}:${r.level}`, title: deps.length ? `Finish ${deps.map(taskCode).join(', ')} so ${taskCode(t.id)} can proceed` : `Work on ${taskCode(t.id)} "${t.title}" now`, reason: r.reasons.join('; '), priority: r.level === 'critical' ? 'critical' : 'high', milestoneId: t.milestoneId, relatedTaskIds: [t.id, ...deps], dependency: deps.map(taskCode).join(', '), suggestedOwner: memberId, evidence: [taskCode(t.id), ...deps.map(taskCode)] });
  }

  const cov = await coverage();
  const ev = await db.select().from(schema.evidence);
  const collect = new Map<string, { owner: string | null; sections: string[] }>();
  for (const c of cov) {
    if (c.status === 'final') continue;
    const ownerIsMe = c.ownerMemberId === memberId;
    if (c.state === 'supported' && c.status === 'not_started' && (ownerIsMe || all)) {
      const verified = c.evidence.filter((e) => e.status === 'verified');
      // Newly supported sections are the most useful next step: the evidence exists, the writing has not started.
      out.push({ key: `draft:${c.code}`, memberId, title: `Start drafting ${c.code} ${c.title}`, reason: `Verified evidence is now available (${verified.map((e) => evCode(e.id)).join(', ')}); the section is still not started.`, priority: 'high', milestoneId: null, relatedTaskIds: [], dependency: '', suggestedOwner: c.ownerMemberId, evidence: [c.code, ...verified.map((e) => evCode(e.id))], score: PRI_SCORE.high * 10 + 5 });
    }
    for (const cat of c.missingCategories) {
      const owner = OWNER_BY_CATEGORY[cat] ?? c.ownerMemberId;
      if (owner !== memberId && !(all && !owner)) continue;
      const unverified = c.evidence.filter((e) => e.category === cat && e.status !== 'verified');
      if (unverified.length) add({ key: `evidence:${c.code}:${cat}`, title: `Review ${unverified.map((e) => evCode(e.id)).join(', ')} for ${c.code}`, reason: `${c.code} has ${categoryLabel(cat)} evidence that is not verified yet.`, priority: 'high', milestoneId: null, relatedTaskIds: [], dependency: '', suggestedOwner: owner ?? null, evidence: [c.code, ...unverified.map((e) => evCode(e.id))] });
      else { const g = collect.get(cat) ?? { owner: owner ?? null, sections: [] }; g.sections.push(c.code); collect.set(cat, g); }
    }
  }
  for (const [cat, g] of collect) add({ key: `collect:${cat}`, title: `Collect ${categoryLabel(cat)} evidence (${g.sections.join(', ')})`, reason: `No verified ${categoryLabel(cat)} evidence supports ${g.sections.join(', ')}; the proposal must be based on real partner conditions.`, priority: g.sections.some((x) => x.startsWith('1.')) ? 'high' : 'medium', milestoneId: null, relatedTaskIds: [], dependency: '', suggestedOwner: g.owner, evidence: g.sections });
  for (const e of ev.filter((x) => (x.status === 'extracted' || x.status === 'awaiting_review') && (x.responsibleMemberId === memberId || (all && !x.responsibleMemberId))))
    add({ key: `review:${e.id}`, title: `Verify ${evCode(e.id)} "${e.title}"`, reason: `Evidence is ${e.status.replace('_', ' ')}; only verified evidence counts as support for the proposal.`, priority: 'medium', milestoneId: null, relatedTaskIds: [], dependency: '', suggestedOwner: memberId, evidence: [evCode(e.id)] });

  if (memberId === 'chantika' || all) for (const p of await upcomingFollowUps(2))
    add({ key: `followup:${p.id}:${p.nextFollowUp}`, title: `Follow up with ${p.name}`, reason: `Follow-up is scheduled for ${p.nextFollowUp} (status ${p.status}).`, priority: 'high', milestoneId: null, relatedTaskIds: [], dependency: '', suggestedOwner: 'chantika', evidence: [`partner #${p.id}`] });
  if (memberId === 'dian' || all) {
    const f = await financeSnapshot();
    for (const c of f.checks.filter((x) => !x.ok && f.items.length)) add({ key: `fin:${c.key}`, title: `Fix RAB rule: ${c.label}`, reason: c.message, priority: 'high', milestoneId: null, relatedTaskIds: [], dependency: '', suggestedOwner: 'dian', evidence: ['RAB'] });
    const noReceipt = f.txns.filter((t) => t.kind === 'expense' && !t.evidencePath);
    if (noReceipt.length) add({ key: `receipts:${noReceipt.map((t) => t.id).join(',')}`, title: `Upload receipts for ${noReceipt.length} expense(s)`, reason: `Expenses without evidence: ${noReceipt.slice(0, 5).map((t) => `#${t.id} ${t.description}`).join(', ')}`, priority: 'medium', milestoneId: null, relatedTaskIds: [], dependency: '', suggestedOwner: 'dian', evidence: noReceipt.slice(0, 5).map((t) => `expense #${t.id}`) });
  }
  if (memberId === 'fawwaz' || all) for (const i of (await listIssues()).filter((x) => x.status !== 'done' && x.type === 'bug' && (x.priority === 'high' || x.priority === 'critical')))
    add({ key: `bug:${i.id}`, title: `Fix ISS-${i.id} "${i.title}"`, reason: `Open ${i.priority} bug (${i.status}).`, priority: i.priority as any, milestoneId: null, relatedTaskIds: i.taskId ? [i.taskId] : [], dependency: '', suggestedOwner: i.assigneeMemberId ?? 'fawwaz', evidence: [`ISS-${i.id}`] });
  if (all) for (const x of snap.milestones.filter((y) => y.status !== 'done' && (y.risk.level === 'high' || y.risk.level === 'critical')))
    add({ key: `milestone:${x.id}:${x.risk.level}`, title: `Protect milestone "${x.title}" (${x.dueDate})`, reason: x.risk.reasons.join('; '), priority: x.risk.level === 'critical' ? 'critical' : 'high', milestoneId: x.id, relatedTaskIds: [], dependency: '', suggestedOwner: 'fauzan', evidence: [`milestone #${x.id}`] });

  for (const c of out) { const mm = ms(c.milestoneId); if (mm) c.score += Math.max(0, 14 - daysBetween(snap.today, mm.dueDate)); }
  const top = out.sort((a, b) => b.score - a.score).filter((c, i, arr) => arr.findIndex((x) => x.key === c.key) === i);

  if (opts.persist === false) return top.slice(0, 3);
  // Persist the top 3 that the member has not already seen (or rejected) recently.
  const since = new Date(Date.now() - 14 * 864e5);
  const existing = await db.select().from(schema.recommendations).where(and(eq(schema.recommendations.memberId, memberId), gte(schema.recommendations.createdAt, since)));
  const fresh = top.filter((c) => !existing.some((e) => e.ruleKey === c.key)).slice(0, Math.max(0, 3 - existing.filter((e) => e.status === 'proposed').length));
  for (const c of fresh) await db.insert(schema.recommendations).values({ memberId, title: c.title, reason: c.reason, priority: c.priority, milestoneId: c.milestoneId, relatedTaskIds: c.relatedTaskIds, dependency: c.dependency, suggestedOwner: c.suggestedOwner, evidence: c.evidence, source: 'rules', ruleKey: c.key });
  return top.slice(0, 3);
}

export async function listRecommendations(memberId: string) {
  return db.select().from(schema.recommendations).where(eq(schema.recommendations.memberId, memberId)).orderBy(desc(schema.recommendations.id)).limit(30);
}

export const recEdit = z.object({ title: z.string().trim().min(3).max(200).optional(), reason: z.string().max(2000).optional(), priority: z.enum(['low', 'medium', 'high', 'critical']).optional(), suggestedOwner: z.string().nullable().optional(), dueDate: isoDate.nullable().optional() });

/** Accept / reject / edit / convert to a task. Nothing changes in project records unless the person chooses "convert". */
export async function decideRecommendation(actor: Actor, id: number, action: 'accept' | 'reject' | 'edit' | 'convert', edits: z.input<typeof recEdit> = {}) {
  const [r] = await db.select().from(schema.recommendations).where(eq(schema.recommendations.id, id));
  if (!r) throw new UserError('Recommendation not found.');
  if (r.memberId !== actor.id && !isLeader(actor)) throw new ForbiddenError('Only the person it is for, or the team leader, can decide this.');
  if (r.status === 'converted' || r.status === 'rejected') throw new UserError(`This recommendation is already ${r.status}.`);
  const v = zParse(recEdit, edits);
  if (action === 'edit') {
    const [row] = await db.update(schema.recommendations).set({ title: v.title ?? r.title, reason: v.reason ?? r.reason, priority: v.priority ?? r.priority, suggestedOwner: v.suggestedOwner !== undefined ? v.suggestedOwner : r.suggestedOwner }).where(eq(schema.recommendations.id, id)).returning();
    return row;
  }
  if (action === 'convert') {
    const t = await createTask(actor, { title: v.title ?? r.title, description: `${v.reason ?? r.reason}\n\nBased on: ${r.evidence.join(', ')}${r.dependency ? `\nDepends on: ${r.dependency}` : ''}\n(From recommendation #${r.id}, ${r.source === 'ai' ? 'AI-suggested, reviewed by ' + actor.id : 'rule-based'})`, ownerMemberId: (v.suggestedOwner !== undefined ? v.suggestedOwner : r.suggestedOwner) ?? null, priority: (v.priority ?? r.priority) as any, dueDate: v.dueDate ?? null });
    if (r.milestoneId || r.relatedTaskIds.length) await db.update(schema.tasks).set({ milestoneId: r.milestoneId ?? null }).where(eq(schema.tasks.id, t.id));
    await db.update(schema.recommendations).set({ status: 'converted', taskId: t.id, decidedBy: actor.id, decidedAt: new Date() }).where(eq(schema.recommendations.id, id));
    await logActivity('member', actor.id, 'intel.recommendation.convert', `#${id} → ${taskCode(t.id)}`);
    return t;
  }
  await db.update(schema.recommendations).set({ status: action === 'accept' ? 'accepted' : 'rejected', decidedBy: actor.id, decidedAt: new Date() }).where(eq(schema.recommendations.id, id));
  await logActivity('member', actor.id, `intel.recommendation.${action}`, `#${id} ${r.title}`);
  publish({ type: 'data', scope: 'intel' });
}

export async function askAiForNextActions(actor: Actor, memberId: string) {
  if (actor.id !== memberId && !isLeader(actor)) throw new ForbiddenError();
  const candidates = await generateNextActions(memberId, { persist: false });
  const facts = await briefingFacts(memberId);
  const { enqueueJob } = await import('@/lib/agents/orchestrator');
  return enqueueJob({ agentId: 'product', kind: 'NEXT_ACTIONS', requestedBy: actor.id, prompt: `What should ${memberId} do next? (review of priorities)`, payload: { memberId, facts, candidates } });
}

export type { Risk };
