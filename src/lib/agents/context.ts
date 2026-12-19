import { and, desc, eq, ne } from 'drizzle-orm';
import { db, schema } from '@/db';
import { dataVersion } from '@/lib/events';
import { financeSnapshot, listPartners, listMeetings, listSocial, listIssues, listDeployments, listOpsActivities } from '@/lib/services/domains';
import { listSections, proposalProgress, listMembers } from '@/lib/services/core';
import { CATEGORY_LABEL, SOURCE_LABEL } from '@/lib/finance/calc';
import { rupiah, taskCode } from '@/lib/util';

type Task = typeof schema.tasks.$inferSelect;

/** Deterministic analysis: overdue, blocked, and deadline conflicts (same owner, ≥2 open tasks due within 1 day; dependency due later than dependent). */
export function analyzeTasks(tasks: Task[], today = new Date().toISOString().slice(0, 10)) {
  const open = tasks.filter((t) => t.status !== 'done');
  const overdue = open.filter((t) => t.dueDate && t.dueDate < today);
  const blocked = open.filter((t) => t.status === 'blocked');
  const conflicts: string[] = [];
  const byOwner = new Map<string, Task[]>();
  for (const t of open) if (t.ownerMemberId && t.dueDate) byOwner.set(t.ownerMemberId, [...(byOwner.get(t.ownerMemberId) ?? []), t]);
  for (const [owner, list] of byOwner) {
    const sorted = [...list].sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
    for (let i = 1; i < sorted.length; i++) {
      const gap = (Date.parse(sorted[i].dueDate!) - Date.parse(sorted[i - 1].dueDate!)) / 864e5;
      if (gap <= 1) conflicts.push(`${owner}: ${taskCode(sorted[i - 1].id)} and ${taskCode(sorted[i].id)} are due within 1 day of each other`);
    }
  }
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const t of open) for (const d of t.dependsOn ?? []) {
    const dep = byId.get(d);
    if (dep && dep.status !== 'done' && dep.dueDate && t.dueDate && dep.dueDate > t.dueDate) {
      conflicts.push(`${taskCode(t.id)} is due ${t.dueDate} but depends on ${taskCode(dep.id)} due ${dep.dueDate}`);
    }
  }
  return { open, overdue, blocked, conflicts };
}

const line = (t: Task) => `${taskCode(t.id)} | ${t.title} | owner:${t.ownerMemberId ?? '-'} | ${t.status} | ${t.priority} | due:${t.dueDate ?? '-'}${t.blocker ? ` | blocker:${t.blocker}` : ''}`;

async function header() {
  const [p] = await db.select().from(schema.project).limit(1);
  const members = await listMembers();
  const prog = await proposalProgress();
  return [
    `Project: ${p?.name ?? 'PKM-PI'} (program year ${p?.programYear ?? '?'}). Today: ${new Date().toISOString().slice(0, 10)}.`,
    `Team: ${members.map((m) => `${m.id}=${m.fullName} (${m.division})`).join('; ')}`,
    `Proposal: ${prog.percent}% weighted progress; sections final ${prog.counts.final}, review ${prog.counts.review}, drafting ${prog.counts.drafting}, not started ${prog.counts.not_started} of ${prog.total}.`,
  ].join('\n');
}

async function tasksBlock(filterDivision?: string, limit = 25) {
  const all = await db.select().from(schema.tasks).orderBy(desc(schema.tasks.id));
  const a = analyzeTasks(all);
  const scope = filterDivision ? a.open.filter((t) => t.division === filterDivision) : a.open;
  return [
    `Open tasks (${scope.length}${scope.length > limit ? `, showing ${limit}` : ''}):`,
    ...(scope.length ? scope.slice(0, limit).map(line) : ['(none recorded)']),
    `Overdue: ${a.overdue.length ? a.overdue.map((t) => taskCode(t.id)).join(', ') : 'none'}. Blocked: ${a.blocked.length ? a.blocked.map((t) => `${taskCode(t.id)} (${t.blocker})`).join(', ') : 'none'}.`,
    `Deadline conflicts: ${a.conflicts.length ? a.conflicts.join('; ') : 'none detected'}.`,
    `Done tasks: ${all.filter((t) => t.status === 'done').length}.`,
  ].join('\n');
}

async function proposalBlock(codes?: string[]) {
  const s = await listSections();
  return 'Proposal sections (code | owner | status | words):\n' + s.filter((x) => !codes || codes.includes(x.code))
    .map((x) => `${x.code} ${x.title} | ${x.ownerMemberId ?? '-'} | ${x.status} | ${x.content.trim() ? x.content.trim().split(/\s+/).length : 0}`).join('\n');
}

async function financeBlock() {
  const f = await financeSnapshot();
  const fails = f.checks.filter((c) => !c.ok);
  return [
    `RAB total: ${rupiah(f.budget.total)} (${f.items.length} items). By source: ${Object.entries(f.budget.bySource).map(([k, v]) => `${SOURCE_LABEL[k] ?? k} ${rupiah(v)}`).join(', ')}.`,
    `By category: ${Object.entries(f.budget.byCategory).map(([k, v]) => `${CATEGORY_LABEL[k] ?? k} ${rupiah(v)} (${f.budget.categoryPct[k]}%)`).join(', ')}. Operational share ${f.budget.operationalPct}%. Social ads ${rupiah(f.budget.socialAds)}.`,
    `Ledger: income ${rupiah(f.ledger.income)}, expenses ${rupiah(f.ledger.expense)}, remaining budget ${rupiah(f.ledger.remainingBudget)} (${f.ledger.spentPct}% spent).`,
    `Rule checks: ${f.checks.length - fails.length}/${f.checks.length} pass.${fails.length ? ' Failing: ' + fails.map((c) => `${c.label} — ${c.message}`).join('; ') : ''}`,
    `Recent transactions: ${f.txns.slice(0, 12).map((t) => `${t.date} ${t.kind} ${t.category} ${rupiah(t.amount)} "${t.description}"`).join('; ') || 'none'}`,
  ].join('\n');
}

async function opsBlock() {
  const [partners, meetings, social, acts] = await Promise.all([listPartners(), listMeetings(7), listSocial(), listOpsActivities()]);
  return [
    `Partners (${partners.length}): ${partners.map((p) => `#${p.id} ${p.name} [${p.status}] owner:${p.ownerName || '-'} next follow-up:${p.nextFollowUp ?? '-'}`).join('; ') || 'none recorded'}`,
    `Meetings: ${meetings.map((m) => `${m.title} ${m.startAt.toISOString().slice(0, 16)} (${m.location})`).join('; ') || 'none scheduled'}`,
    `Ops activities: ${acts.slice(0, 10).map((a) => `${a.date} ${a.title} [${a.status}]`).join('; ') || 'none'}`,
    `Social content: ${social.slice(0, 12).map((c) => `#${c.id} ${c.title} ${c.platform}/${c.format} [${c.status}] ${c.scheduledAt ?? ''}`).join('; ') || 'none'}`,
  ].join('\n');
}

async function techBlock() {
  const [issues, deps] = await Promise.all([listIssues(), listDeployments()]);
  const open = issues.filter((i) => i.status !== 'done');
  return [
    `Technical issues open (${open.length}): ${open.slice(0, 25).map((i) => `ISS-${i.id} ${i.type} ${i.title} [${i.status}, ${i.priority}] ${i.assigneeMemberId ?? ''}`).join('; ') || 'none'}`,
    `Done issues: ${issues.length - open.length}. Deployments: ${deps.slice(0, 5).map((d) => `${d.date} ${d.version}→${d.environment}`).join('; ') || 'none'}`,
  ].join('\n');
}

async function agentsBlock() {
  const rows = await db.select().from(schema.agents);
  const jobs = await db.select().from(schema.agentJobs).where(and(ne(schema.agentJobs.status, 'COMPLETED'), ne(schema.agentJobs.status, 'CANCELLED'))).limit(20);
  return `AI agents: ${rows.map((a) => `${a.id}:${a.status}`).join(', ')}. Pending AI jobs: ${jobs.length}.`;
}

const cache = new Map<string, { v: number; at: number; text: string }>();

export async function buildContext(agentId: string): Promise<string> {
  const v = dataVersion();
  const hit = cache.get(agentId);
  if (hit && hit.v === v && Date.now() - hit.at < 60_000) return hit.text;
  const parts = [await header()];
  switch (agentId) {
    case 'product': parts.push(await tasksBlock(), await proposalBlock()); break;
    case 'operations': parts.push(await tasksBlock('OPERATIONS', 15), await opsBlock(), await proposalBlock(['1.1', '1.2', '1.3', '1.10', '3.6'])); break;
    case 'finance': parts.push(await financeBlock(), await tasksBlock('FINANCE', 10), await proposalBlock(['4.1'])); break;
    case 'technical': parts.push(await techBlock(), await tasksBlock('TECHNICAL', 15), await proposalBlock(['1.6', '1.7', '2.2', '2.3', '3.3', '3.5'])); break;
    default: parts.push(await tasksBlock(), await proposalBlock(), await financeBlock(), await opsBlock(), await techBlock(), await agentsBlock());
  }
  const text = parts.join('\n\n');
  cache.set(agentId, { v, at: Date.now(), text });
  return text;
}

export async function agentTaskTitles(agentId: string) {
  return db.select().from(schema.tasks).where(eq(schema.tasks.assigneeAgentId, agentId));
}
