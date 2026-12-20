import { and, desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import type { SafeMember } from '@/lib/auth';
import { can, canUseAgent, ForbiddenError, type Actor } from '@/lib/rbac';
import { parseCommand, ParseError } from './parser';
import * as core from '@/lib/services/core';
import * as dom from '@/lib/services/domains';
import { enqueueJob, agentHistory, retryJob, cancelJob, unblockAgent, jobEvents } from '@/lib/agents/orchestrator';
import { analyzeTasks } from '@/lib/agents/context';
import { dbProviderStore } from '@/lib/llm/store';
import { anyProviderReady } from '@/lib/llm/health';
import { rupiah, taskCode, parseCode, jobCode, todayISO } from '@/lib/util';
import { CATEGORY_LABEL } from '@/lib/finance/calc';
import { logActivity } from '@/lib/audit';
import * as intel from '@/lib/intel/service';
import { coverage, listEvidence } from '@/lib/evidence/service';
import { categoryLabel, evCode } from '@/lib/evidence/constants';

export interface CommandResult {
  ok: boolean;
  text: string;
  table?: { columns: string[]; rows: (string | number)[][] };
  needsConfirm?: boolean;
  clear?: boolean;
  focusAgent?: string;
}
interface Ctx { actor: SafeMember; args: string[]; flags: Record<string, string | true>; raw: string }
interface FlagSpec { name: string; desc: string; values?: string[] }
export interface CommandSpec {
  path: string[]; summary: string; usage: string; flags?: FlagSpec[]; sensitive?: (c: Ctx) => string | null;
  run: (c: Ctx) => Promise<CommandResult>;
}

const ok = (text: string, extra: Partial<CommandResult> = {}): CommandResult => ({ ok: true, text, ...extra });
const str = (v: string | true | undefined) => (typeof v === 'string' ? v : undefined);
const req = (c: Ctx, name: string) => {
  const v = str(c.flags[name]);
  if (!v) throw new core.UserError(`Missing --${name}.`);
  return v;
};
const AGENT_ALIASES: Record<string, string> = { product: 'product', pm: 'product', operations: 'operations', ops: 'operations', partnership: 'operations', finance: 'finance', fin: 'finance', technical: 'technical', tech: 'technical', coordinator: 'coordinator', coord: 'coordinator' };
function agentId(s: string | undefined) {
  const id = s ? AGENT_ALIASES[s.toLowerCase()] : undefined;
  if (!id) throw new core.UserError(`Unknown agent "${s ?? ''}". Use: product, operations, finance, technical, coordinator.`);
  return id;
}
const actorOf = (m: SafeMember): Actor => ({ id: m.id, role: m.role, division: m.division });
const pctBar = (p: number) => '█'.repeat(Math.round(p / 10)) + '░'.repeat(10 - Math.round(p / 10)) + ` ${p}%`;

async function taskTable(rows: (typeof schema.tasks.$inferSelect)[]) {
  return { columns: ['Code', 'Title', 'Owner', 'Status', 'Priority', 'Due'], rows: rows.map((t) => [taskCode(t.id), t.title, t.ownerMemberId ?? '—', t.status, t.priority, t.dueDate ?? '—']) };
}

async function agentAsk(c: Ctx, kind: 'ASK' | 'DELEGATE' | 'RESEARCH' | 'REPORT', text?: string) {
  const id = agentId(c.args[0]);
  if (!canUseAgent(actorOf(c.actor), id)) throw new ForbiddenError(`Your role cannot use the ${id} agent.`);
  if (kind === 'DELEGATE' && id === 'coordinator' && !can(actorOf(c.actor), 'agent.delegate.coordinator') && c.actor.role !== 'ADMIN') throw new ForbiddenError('Only the team leader can delegate to the coordinator.');
  const prompt = text ?? c.args.slice(1).join(' ');
  if (!prompt.trim()) throw new core.UserError('Write the request in quotes, e.g. /agent ask product "Analyze our priorities."');
  let taskId: number | null = null;
  if (str(c.flags.task)) { taskId = parseCode(str(c.flags.task)!, 'TASK'); if (taskId) await core.getTask(taskId); }
  const { job, duplicate } = await enqueueJob({ agentId: id, prompt, kind, requestedBy: c.actor.id, taskId });
  if (taskId) await db.update(schema.tasks).set({ assigneeAgentId: id }).where(eq(schema.tasks.id, taskId));
  const ready = await anyProviderReady();
  return ok(
    duplicate ? `${jobCode(job.id)} with the same request is already ${job.status.toLowerCase()} for ${id}.`
      : `${jobCode(job.id)} queued for the ${id} agent.` + (ready.ready ? ' Watch the office — the agent walks to its desk when it starts.' : `\n⚠ No free AI provider is available (${ready.reason}). The request is saved and will run when a provider is ready.`),
    { focusAgent: id },
  );
}

export const COMMANDS: CommandSpec[] = [
  // ---------- general ----------
  { path: ['help'], summary: 'List commands or show help for one', usage: '/help [command]', run: async (c) => {
    const q = c.args.join(' ').replace(/^\//, '');
    if (q) {
      const m = COMMANDS.filter((x) => x.path.join(' ').startsWith(q));
      if (!m.length) throw new core.UserError(`No command matches "${q}".`);
      return ok(m.map((x) => `${x.usage}\n  ${x.summary}${x.flags?.length ? '\n' + x.flags.map((f) => `  --${f.name}  ${f.desc}${f.values ? ` (${f.values.join('|')})` : ''}`).join('\n') : ''}`).join('\n\n'));
    }
    return ok('PKM-PI Command Center. Type /help <command> for details.', { table: { columns: ['Command', 'What it does'], rows: COMMANDS.map((x) => [x.usage, x.summary]) } });
  } },
  { path: ['clear'], summary: 'Clear the terminal', usage: '/clear', run: async () => ok('', { clear: true }) },
  { path: ['status'], summary: 'Project, agent and AI provider status', usage: '/status', run: async () => {
    const tasks = await core.listTasks(); const a = analyzeTasks(tasks as any);
    const prog = await core.proposalProgress(); const agents = await db.select().from(schema.agents);
    const ready = await anyProviderReady(); const approvals = await core.pendingApprovals();
    return ok([
      `Proposal   ${pctBar(prog.percent)}`,
      `Tasks      ${a.open.length} open · ${tasks.length - a.open.length} done · ${a.overdue.length} overdue · ${a.blocked.length} blocked`,
      `Approvals  ${approvals.length} pending`,
      `AI         ${ready.ready ? `ready (${ready.reason})` : `unavailable — ${ready.reason}`}`,
      `Agents     ${agents.map((x) => `${x.name}:${x.status}`).join('  ')}`,
    ].join('\n'));
  } },
  { path: ['team'], summary: 'Human team members', usage: '/team', run: async () => {
    const m = await core.listMembers();
    return ok('Team', { table: { columns: ['ID', 'Name', 'Position', 'Account'], rows: m.map((x) => [x.id, x.fullName, x.position, x.active ? 'active' : 'not activated']) } });
  } },
  { path: ['project'], summary: 'Project information', usage: '/project', run: async () => {
    const [p] = await db.select().from(schema.project).limit(1);
    return ok(`${p.name}\nProgram year: ${p.programYear}\n${p.description}`);
  } },
  { path: ['activity'], summary: 'Recent activity log', usage: '/activity [--limit 15]', flags: [{ name: 'limit', desc: 'rows' }], run: async (c) => {
    const n = Math.min(100, Number(str(c.flags.limit) ?? 15) || 15);
    const rows = await db.select().from(schema.activityLogs).orderBy(desc(schema.activityLogs.id)).limit(n);
    return ok(rows.length ? 'Recent activity' : 'No activity yet.', { table: { columns: ['When', 'Who', 'Action', 'Detail'], rows: rows.map((r) => [r.createdAt.toISOString().slice(5, 16).replace('T', ' '), `${r.actorType}:${r.actorId ?? '-'}`, r.action, r.detail.slice(0, 80)]) } });
  } },
  { path: ['office'], summary: 'Where every AI employee is and what it does', usage: '/office', run: async () => {
    const agents = await db.select().from(schema.agents);
    return ok('Office floor', { table: { columns: ['Agent', 'Role', 'Status', 'Doing'], rows: agents.map((a) => [a.name, a.role, a.status, a.statusDetail || '—']) } });
  } },
  { path: ['notifications'], summary: 'Your unread notifications', usage: '/notifications', run: async (c) => {
    const rows = await db.select().from(schema.notifications).where(and(eq(schema.notifications.memberId, c.actor.id), eq(schema.notifications.read, false))).orderBy(desc(schema.notifications.id)).limit(20);
    await db.update(schema.notifications).set({ read: true }).where(eq(schema.notifications.memberId, c.actor.id));
    return ok(rows.length ? rows.map((r) => `• ${r.message}`).join('\n') : 'No unread notifications.');
  } },

  // ---------- tasks ----------
  { path: ['task', 'list'], summary: 'List tasks', usage: '/task list [--status pending] [--owner name]', flags: [{ name: 'status', desc: 'filter', values: [...core.TASK_STATUSES] }, { name: 'owner', desc: 'member name' }], run: async (c) => {
    const owner = str(c.flags.owner) ? (await core.resolveMember(str(c.flags.owner)!)).id : undefined;
    const st = str(c.flags.status); if (st && !(core.TASK_STATUSES as readonly string[]).includes(st)) throw new core.UserError(`Status must be one of ${core.TASK_STATUSES.join(', ')}`);
    const rows = await core.listTasks({ status: st, ownerMemberId: owner });
    return ok(rows.length ? `${rows.length} task(s)` : 'No tasks match.', { table: await taskTable(rows) });
  } },
  { path: ['task', 'mine'], summary: 'Your tasks', usage: '/task mine', run: async (c) => {
    const rows = (await core.listTasks({ ownerMemberId: c.actor.id })).filter((t) => t.status !== 'done');
    return ok(rows.length ? `${rows.length} open task(s) for you` : 'You have no open tasks.', { table: await taskTable(rows) });
  } },
  { path: ['task', 'create'], summary: 'Create a task', usage: '/task create --title "..." --owner "Name" --priority high [--due YYYY-MM-DD]',
    flags: [{ name: 'title', desc: 'required' }, { name: 'owner', desc: 'member name' }, { name: 'priority', desc: '', values: [...core.PRIORITIES] }, { name: 'due', desc: 'YYYY-MM-DD' }, { name: 'description', desc: 'details' }],
    run: async (c) => {
      const owner = str(c.flags.owner) ? await core.resolveMember(str(c.flags.owner)!) : null;
      const t = await core.createTask(actorOf(c.actor), { title: req(c, 'title'), ownerMemberId: owner?.id ?? null, priority: (str(c.flags.priority) as any) ?? 'medium', dueDate: str(c.flags.due) ?? null, description: str(c.flags.description) ?? '' });
      return ok(`Created ${taskCode(t.id)} "${t.title}"${owner ? ` → ${owner.fullName}` : ''} (${t.priority}).`);
    } },
  { path: ['task', 'assign'], summary: 'Assign a task to a member', usage: '/task assign TASK-001 --owner "Name"', flags: [{ name: 'owner', desc: 'member' }], run: async (c) => {
    const id = parseCode(c.args[0] ?? '', 'TASK'); if (!id) throw new core.UserError('Give a task code, e.g. TASK-001');
    const owner = await core.resolveMember(req(c, 'owner'));
    await core.updateTask(actorOf(c.actor), id, { ownerMemberId: owner.id });
    return ok(`${taskCode(id)} assigned to ${owner.fullName}.`);
  } },
  { path: ['task', 'update'], summary: 'Update a task', usage: '/task update TASK-001 --status in_progress [--priority high] [--due YYYY-MM-DD] [--blocker "..."]',
    flags: [{ name: 'status', desc: '', values: [...core.TASK_STATUSES] }, { name: 'priority', desc: '', values: [...core.PRIORITIES] }, { name: 'due', desc: 'YYYY-MM-DD' }, { name: 'blocker', desc: 'reason when blocked' }, { name: 'title', desc: 'new title' }],
    run: async (c) => {
      const id = parseCode(c.args[0] ?? '', 'TASK'); if (!id) throw new core.UserError('Give a task code, e.g. TASK-001');
      const patch: any = {};
      for (const [f, k] of [['status', 'status'], ['priority', 'priority'], ['due', 'dueDate'], ['blocker', 'blocker'], ['title', 'title'], ['description', 'description']]) if (str(c.flags[f]) !== undefined) patch[k] = str(c.flags[f]);
      if (!Object.keys(patch).length) throw new core.UserError('Nothing to update. Use --status, --priority, --due, --blocker or --title.');
      const t = await core.updateTask(actorOf(c.actor), id, patch);
      return ok(`${taskCode(id)} updated: ${t.status} · ${t.priority} · due ${t.dueDate ?? '—'}`);
    } },
  { path: ['task', 'detail'], summary: 'Show one task', usage: '/task detail TASK-001', run: async (c) => {
    const id = parseCode(c.args[0] ?? '', 'TASK'); if (!id) throw new core.UserError('Give a task code.');
    const t = await core.getTask(id);
    return ok(`${taskCode(t.id)} ${t.title}\nOwner: ${t.ownerMemberId ?? '—'} · Division: ${t.division} · AI: ${t.assigneeAgentId ?? '—'}\nStatus: ${t.status} · Priority: ${t.priority} · Due: ${t.dueDate ?? '—'}${t.blocker ? `\nBlocker: ${t.blocker}` : ''}\nCreated by ${t.createdBy} on ${t.createdAt.toISOString().slice(0, 10)}\n\n${t.description || '(no description)'}`);
  } },

  // ---------- agents ----------
  { path: ['agent', 'list'], summary: 'AI employees', usage: '/agent list', run: async () => {
    const a = await db.select().from(schema.agents);
    return ok('AI employees', { table: { columns: ['ID', 'Name', 'Role', 'Supports', 'Status'], rows: a.map((x) => [x.id, x.name, x.role, x.supportsMemberId ?? '—', x.status]) } });
  } },
  { path: ['agent', 'status'], summary: 'Status of one or all agents', usage: '/agent status [agent]', run: async (c) => {
    const rows = c.args[0] ? await db.select().from(schema.agents).where(eq(schema.agents.id, agentId(c.args[0]))) : await db.select().from(schema.agents);
    const lines = await Promise.all(rows.map(async (a) => {
      const q = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.agentId, a.id));
      const cnt = (s: string) => q.filter((j) => j.status === s).length;
      return `${a.name} (${a.id}) — ${a.status}${a.statusDetail ? `: ${a.statusDetail}` : ''}\n  queue ${cnt('QUEUED')} · running ${cnt('RUNNING')} · waiting provider ${cnt('WAITING_PROVIDER')} · waiting approval ${cnt('WAITING_APPROVAL')} · done ${cnt('COMPLETED')} · failed ${cnt('FAILED')}`;
    }));
    return ok(lines.join('\n'), { focusAgent: c.args[0] ? agentId(c.args[0]) : undefined });
  } },
  { path: ['agent', 'ask'], summary: 'Ask an agent a question (real LLM call)', usage: '/agent ask product "Analyze our project priorities."', flags: [{ name: 'task', desc: 'link TASK-001' }], run: (c) => agentAsk(c, 'ASK') },
  { path: ['agent', 'delegate'], summary: 'Delegate work to an agent', usage: '/agent delegate operations "Prepare the next partner meeting checklist." [--task TASK-001]', flags: [{ name: 'task', desc: 'link TASK-001' }], run: (c) => agentAsk(c, 'DELEGATE') },
  { path: ['agent', 'research'], summary: 'Research a topic from project data', usage: '/agent research technical "Compare options for the IPTEK solution"', run: (c) => agentAsk(c, 'RESEARCH') },
  { path: ['agent', 'report'], summary: 'Show the latest report, or --new to generate one', usage: '/agent report coordinator [--new]', flags: [{ name: 'new', desc: 'generate a fresh report' }], run: async (c) => {
    const id = agentId(c.args[0] ?? 'coordinator');
    if (c.flags.new) return agentAsk({ ...c, args: [id] }, 'REPORT', id === 'coordinator' ? 'Prepare a unified progress report across all divisions: progress, blocked work, deadline conflicts, risks and next actions per person.' : 'Prepare a progress report for your division with risks and next actions.');
    const [j] = await db.select().from(schema.agentJobs).where(and(eq(schema.agentJobs.agentId, id), eq(schema.agentJobs.status, 'COMPLETED'))).orderBy(desc(schema.agentJobs.id)).limit(1);
    if (!j) return ok(`No completed report from ${id} yet. Run /agent report ${id} --new`);
    return ok(`${jobCode(j.id)} · ${j.provider}/${j.model} · ${j.finishedAt?.toISOString().slice(0, 16).replace('T', ' ')}\n> ${j.prompt}\n\n${j.result}`, { focusAgent: id });
  } },
  { path: ['agent', 'history'], summary: 'Recent jobs of an agent', usage: '/agent history finance', run: async (c) => {
    const id = agentId(c.args[0]); const rows = await agentHistory(id, 15);
    return ok(rows.length ? `${id} history` : 'No jobs yet.', { table: { columns: ['Job', 'Kind', 'Status', 'Provider', 'Request'], rows: rows.map((j) => [jobCode(j.id), j.kind, j.status, j.provider ?? '—', j.prompt.slice(0, 60)]) } });
  } },
  { path: ['agent', 'job'], summary: 'Execution events of a job', usage: '/agent job JOB-001', run: async (c) => {
    const id = parseCode(c.args[0] ?? '', 'JOB'); if (!id) throw new core.UserError('Give a job code, e.g. JOB-001');
    const [j] = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.id, id)); if (!j) throw new core.UserError('Job not found.');
    const ev = await jobEvents(id);
    return ok(`${jobCode(id)} · ${j.agentId} · ${j.status}${j.error ? `\nError: ${j.error}` : ''}\n` + ev.map((e) => `${e.createdAt.toISOString().slice(11, 19)}  ${e.type.padEnd(16)} ${e.message}`).join('\n') + (j.result ? `\n\n${j.result}` : ''));
  } },
  { path: ['agent', 'retry'], summary: 'Retry a job waiting for a provider', usage: '/agent retry JOB-001', run: async (c) => {
    const id = parseCode(c.args[0] ?? '', 'JOB'); if (!id) throw new core.UserError('Give a job code.');
    const [j] = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.id, id));
    if (j && j.requestedBy !== c.actor.id && c.actor.role !== 'ADMIN') throw new ForbiddenError('Only the requester or team leader can retry this job.');
    await retryJob(id); return ok(`${jobCode(id)} re-queued.`);
  } },
  { path: ['agent', 'cancel'], summary: 'Cancel a queued job', usage: '/agent cancel JOB-001', run: async (c) => {
    const id = parseCode(c.args[0] ?? '', 'JOB'); if (!id) throw new core.UserError('Give a job code.');
    const [j] = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.id, id));
    if (j && j.requestedBy !== c.actor.id && c.actor.role !== 'ADMIN') throw new ForbiddenError('Only the requester or team leader can cancel this job.');
    await cancelJob(id, c.actor.id); return ok(`${jobCode(id)} cancelled.`);
  } },
  { path: ['agent', 'unblock'], summary: 'Clear a blocked agent after fixing the cause', usage: '/agent unblock technical', run: async (c) => {
    const id = agentId(c.args[0]); if (!canUseAgent(actorOf(c.actor), id)) throw new ForbiddenError();
    await unblockAgent(id, c.actor.id); return ok(`${id} is idle again.`);
  } },

  // ---------- approvals ----------
  { path: ['approval', 'list'], summary: 'Pending approvals', usage: '/approval list', run: async () => {
    const rows = await core.pendingApprovals();
    return ok(rows.length ? `${rows.length} pending` : 'Nothing waiting for approval.', { table: { columns: ['ID', 'Domain', 'Requested by', 'Action'], rows: rows.map((a) => [a.id, a.domain, a.requestedBy, a.summary]) } });
  } },
  { path: ['approval', 'approve'], summary: 'Approve a pending action', usage: '/approval approve 3 --confirm', sensitive: (c) => `Approve #${c.args[0]}? The action will be executed.`, run: async (c) => {
    const r = await dom.decideApproval(actorOf(c.actor), Number(c.args[0]), true); return ok(`#${c.args[0]} ${r.status}. ${r.resultNote}`);
  } },
  { path: ['approval', 'reject'], summary: 'Reject a pending action', usage: '/approval reject 3', run: async (c) => {
    const r = await dom.decideApproval(actorOf(c.actor), Number(c.args[0]), false); return ok(`#${c.args[0]} ${r.status}.`);
  } },

  // ---------- proposal ----------
  { path: ['proposal'], summary: 'Proposal overview', usage: '/proposal', run: async () => {
    const p = await core.proposalProgress();
    return ok(`Proposal progress ${pctBar(p.percent)}\nfinal ${p.counts.final} · review ${p.counts.review} · drafting ${p.counts.drafting} · not started ${p.counts.not_started} (of ${p.total})\nUse /proposal sections for details.`);
  } },
  { path: ['proposal', 'sections'], summary: 'All proposal sections', usage: '/proposal sections', run: async () => {
    const s = await core.listSections();
    return ok('Proposal sections', { table: { columns: ['Code', 'Title', 'Owner', 'Status', 'Words'], rows: s.map((x) => [x.code, x.title, x.ownerMemberId ?? '—', x.status, x.content.trim() ? x.content.trim().split(/\s+/).length : 0]) } });
  } },
  { path: ['proposal', 'status'], summary: 'Status per chapter, or set a section status', usage: '/proposal status [1.4 drafting]', run: async (c) => {
    if (c.args.length >= 2) {
      const s = await core.getSectionByCode(c.args[0]);
      await core.updateSection(actorOf(c.actor), s.id, { status: c.args[1] as any });
      return ok(`${s.code} → ${c.args[1]}`);
    }
    const s = await core.listSections();
    const chapters = [...new Set(s.map((x) => x.chapter))];
    return ok(chapters.map((ch) => {
      const list = s.filter((x) => x.chapter === ch);
      return `BAB ${ch} ${list[0].chapterTitle}: ${list.filter((x) => x.status === 'final').length}/${list.length} final — ${list.map((x) => `${x.code}:${x.status}`).join(' ')}`;
    }).join('\n'));
  } },
  { path: ['proposal', 'report'], summary: 'Deterministic proposal progress report', usage: '/proposal report', run: async () => {
    const s = await core.listSections(); const p = await core.proposalProgress();
    const byOwner = new Map<string, string[]>();
    for (const x of s) if (x.status !== 'final') byOwner.set(x.ownerMemberId ?? 'unassigned', [...(byOwner.get(x.ownerMemberId ?? 'unassigned') ?? []), `${x.code} (${x.status})`]);
    return ok(`Proposal report — ${todayISO()}\nOverall ${pctBar(p.percent)}\n\nOutstanding by owner:\n${[...byOwner].map(([o, l]) => `• ${o}: ${l.join(', ')}`).join('\n') || 'All sections final.'}\n\nEmpty sections: ${s.filter((x) => !x.content.trim()).map((x) => x.code).join(', ') || 'none'}`);
  } },

  // ---------- finance ----------
  { path: ['finance'], summary: 'Finance overview', usage: '/finance', run: async () => {
    const f = await dom.financeSnapshot(); const fails = f.checks.filter((x) => !x.ok);
    return ok(`RAB total ${rupiah(f.budget.total)} · spent ${rupiah(f.ledger.expense)} (${f.ledger.spentPct}%) · remaining ${rupiah(f.ledger.remainingBudget)}\nRule checks: ${f.checks.length - fails.length}/${f.checks.length} pass${fails.length ? '\n' + fails.map((x) => `⚠ ${x.label}: ${x.message}`).join('\n') : ''}`);
  } },
  { path: ['finance', 'budget'], summary: 'RAB lines and budget rule checks', usage: '/finance budget', run: async () => {
    const f = await dom.financeSnapshot();
    return ok(`RAB total ${rupiah(f.budget.total)}\n` + f.checks.map((x) => `${x.ok ? '✓' : '⚠'} ${x.label}: ${x.unit === 'pct' ? x.actual + '%' : rupiah(x.actual)} (limit ${x.unit === 'pct' ? x.limit + '%' : rupiah(x.limit)})`).join('\n'),
      { table: { columns: ['Category', 'Item', 'Qty', 'Unit price', 'Total', 'Source'], rows: f.items.map((i) => [CATEGORY_LABEL[i.category] ?? i.category, i.name, `${i.qty} ${i.unit}`, rupiah(i.unitPrice), rupiah(i.qty * i.unitPrice), i.source]) } });
  } },
  { path: ['finance', 'expense', 'add'], summary: 'Record an expense', usage: '/finance expense add --amount 150000 --category materials --description "..." [--date YYYY-MM-DD] [--source belmawa]',
    flags: [{ name: 'amount', desc: 'rupiah' }, { name: 'category', desc: '', values: ['materials', 'rental_services', 'transport', 'other', 'admin'] }, { name: 'description', desc: '' }, { name: 'date', desc: 'YYYY-MM-DD' }, { name: 'source', desc: '', values: ['belmawa', 'university', 'other'] }],
    sensitive: (c) => `Record expense ${rupiah(Number(str(c.flags.amount) ?? 0))} (${str(c.flags.category)}) — "${str(c.flags.description)}"?`,
    run: async (c) => {
      const t = await dom.addTransaction(actorOf(c.actor), { kind: 'expense', amount: Number(req(c, 'amount')), category: req(c, 'category'), description: req(c, 'description'), date: str(c.flags.date) ?? todayISO(), source: (str(c.flags.source) as any) ?? 'belmawa' });
      return ok(`Expense #${t.id} recorded: ${rupiah(t.amount)} ${t.category}.`);
    } },
  { path: ['finance', 'income', 'add'], summary: 'Record received funds', usage: '/finance income add --amount 6000000 --source belmawa --description "..."', sensitive: (c) => `Record income ${rupiah(Number(str(c.flags.amount) ?? 0))}?`, run: async (c) => {
    const t = await dom.addTransaction(actorOf(c.actor), { kind: 'income', amount: Number(req(c, 'amount')), category: 'funding', description: req(c, 'description'), date: str(c.flags.date) ?? todayISO(), source: (str(c.flags.source) as any) ?? 'belmawa' });
    return ok(`Income #${t.id} recorded: ${rupiah(t.amount)}.`);
  } },
  { path: ['finance', 'expense', 'list'], summary: 'Expense records', usage: '/finance expense list', run: async () => {
    const f = await dom.financeSnapshot(); const e = f.txns.filter((t) => t.kind === 'expense');
    return ok(e.length ? `${e.length} expense(s), total ${rupiah(f.ledger.expense)}` : 'No expenses recorded.', { table: { columns: ['#', 'Date', 'Category', 'Description', 'Amount', 'Evidence'], rows: e.map((t) => [t.id, t.date, t.category, t.description, rupiah(t.amount), t.evidencePath ? 'yes' : '—']) } });
  } },
  { path: ['finance', 'summary'], summary: 'Totals by category and source', usage: '/finance summary', run: async () => {
    const f = await dom.financeSnapshot();
    return ok([`Budget (RAB): ${rupiah(f.budget.total)} · operational ${f.budget.operationalPct}%`,
      ...Object.entries(f.budget.byCategory).map(([k, v]) => `  ${(CATEGORY_LABEL[k] ?? k).padEnd(20)} ${rupiah(v).padStart(14)}  ${f.budget.categoryPct[k]}%   spent ${rupiah(f.ledger.expenseByCategory[k] ?? 0)}`),
      `Income ${rupiah(f.ledger.income)} · Expenses ${rupiah(f.ledger.expense)} · Balance ${rupiah(f.ledger.balance)} · Remaining budget ${rupiah(f.ledger.remainingBudget)}`].join('\n'));
  } },

  // ---------- operations & partners ----------
  { path: ['ops'], summary: 'Operations overview', usage: '/ops', run: async () => {
    const [m, a, f] = await Promise.all([dom.listMeetings(0), dom.listOpsActivities(), dom.upcomingFollowUps()]);
    return ok(`Upcoming meetings:\n${m.map((x) => `• ${x.startAt.toISOString().slice(0, 16).replace('T', ' ')} ${x.title} (${x.location})${x.agentIds.length ? ` · agents: ${x.agentIds.join(', ')}` : ''}`).join('\n') || '• none'}\n\nPartner follow-ups (14 days):\n${f.map((p) => `• ${p.nextFollowUp} ${p.name} [${p.status}]`).join('\n') || '• none'}\n\nActivities:\n${a.slice(0, 8).map((x) => `• ${x.date} ${x.title} [${x.status}]`).join('\n') || '• none'}`);
  } },
  { path: ['ops', 'meeting', 'add'], summary: 'Schedule a meeting (agents listed attend it in the office)', usage: '/ops meeting add --title "..." --start "2027-01-10 10:00" --end "2027-01-10 11:00" [--agents product,coordinator] [--location "Zoom"]', run: async (c) => {
    const agents = (str(c.flags.agents) ?? '').split(',').map((s) => s.trim()).filter(Boolean).map(agentId);
    const m = await dom.addMeeting(actorOf(c.actor), { title: req(c, 'title'), topic: str(c.flags.topic) ?? '', startAt: new Date(req(c, 'start').replace(' ', 'T')), endAt: new Date(req(c, 'end').replace(' ', 'T')), location: str(c.flags.location) ?? 'Online', agentIds: agents });
    return ok(`Meeting #${m.id} "${m.title}" scheduled.`);
  } },
  { path: ['partner', 'list'], summary: 'Partner (mitra) list', usage: '/partner list', run: async () => {
    const p = await dom.listPartners();
    return ok(p.length ? `${p.length} partner(s)` : 'No partners recorded yet.', { table: { columns: ['#', 'Name', 'Owner', 'Status', 'Next follow-up', 'Contact'], rows: p.map((x) => [x.id, x.name, x.ownerName || '—', x.status, x.nextFollowUp ?? '—', x.contact || '—']) } });
  } },
  { path: ['partner', 'add'], summary: 'Add a partner', usage: '/partner add --name "..." [--owner "..."] [--contact "..."] [--status prospect] [--followup YYYY-MM-DD]', run: async (c) => {
    const p = await dom.addPartner(actorOf(c.actor), { name: req(c, 'name'), ownerName: str(c.flags.owner) ?? '', contact: str(c.flags.contact) ?? '', status: (str(c.flags.status) as any) ?? 'prospect', nextFollowUp: str(c.flags.followup) ?? null, businessProfile: str(c.flags.profile) ?? '' });
    return ok(`Partner #${p.id} ${p.name} added.`);
  } },
  { path: ['partner', 'followup'], summary: 'Set next follow-up and log a note', usage: '/partner followup 1 --date YYYY-MM-DD [--note "..."] [--status contacted]', run: async (c) => {
    const id = Number(c.args[0]); if (!id) throw new core.UserError('Give the partner number.');
    const p = await dom.updatePartner(actorOf(c.actor), id, { nextFollowUp: req(c, 'date'), ...(str(c.flags.status) ? { status: str(c.flags.status) as any } : {}) });
    if (str(c.flags.note)) await dom.addInteraction(actorOf(c.actor), id, { date: todayISO(), channel: str(c.flags.channel) ?? 'note', summary: str(c.flags.note)! });
    return ok(`${p.name}: next follow-up ${p.nextFollowUp}${str(c.flags.status) ? `, status ${p.status}` : ''}.`);
  } },

  // ---------- social ----------
  { path: ['social'], summary: 'Social media pipeline', usage: '/social', run: async () => {
    const s = await dom.listSocial(); const by = (st: string) => s.filter((x) => x.status === st).length;
    return ok(`Content: idea ${by('idea')} · draft ${by('draft')} · review ${by('review')} · approved ${by('approved')} · published ${by('published')}`);
  } },
  { path: ['social', 'calendar'], summary: 'Publication calendar', usage: '/social calendar [--month 2027-01]', run: async (c) => {
    const month = str(c.flags.month); const s = (await dom.listSocial()).filter((x) => x.scheduledAt && (!month || x.scheduledAt.startsWith(month)));
    return ok(s.length ? 'Calendar' : 'Nothing scheduled.', { table: { columns: ['Date', '#', 'Title', 'Platform', 'Format', 'Status'], rows: s.map((x) => [x.scheduledAt!, x.id, x.title, x.platform, x.format, x.status]) } });
  } },
  { path: ['social', 'content', 'create'], summary: 'Create a content idea/draft', usage: '/social content create --title "..." [--platform instagram] [--format reel] [--date YYYY-MM-DD] [--caption "..."]', run: async (c) => {
    const x = await dom.addSocial(actorOf(c.actor), { title: req(c, 'title'), platform: (str(c.flags.platform) as any) ?? 'instagram', format: (str(c.flags.format) as any) ?? 'post', caption: str(c.flags.caption) ?? '', scheduledAt: str(c.flags.date) ?? null, status: str(c.flags.caption) ? 'draft' : 'idea' });
    return ok(`Content #${x.id} "${x.title}" created (${x.status}).`);
  } },
  { path: ['social', 'content', 'status'], summary: 'Move content through draft → review → approved → published', usage: '/social content status 3 approved | published --url https://...',
    sensitive: (c) => (['approved', 'published'].includes(c.args[1]) ? `Mark content #${c.args[0]} as ${c.args[1]}?` : null), run: async (c) => {
      const x = await dom.setSocialStatus(actorOf(c.actor), Number(c.args[0]), c.args[1] as any, str(c.flags.url));
      return ok(`#${x.id} "${x.title}" → ${x.status}.${x.status === 'published' ? ' (Recorded only — this app does not post to social networks.)' : ''}`);
    } },

  // ---------- technical ----------
  { path: ['tech'], summary: 'Technical overview', usage: '/tech', run: async () => {
    const i = await dom.listIssues(); const d = await dom.listDeployments(); const by = (s: string) => i.filter((x) => x.status === s).length;
    return ok(`Issues: open ${by('open')} · in progress ${by('in_progress')} · testing ${by('testing')} · done ${by('done')}\nBugs open: ${i.filter((x) => x.type === 'bug' && x.status !== 'done').length}\nLast deployment: ${d[0] ? `${d[0].date} ${d[0].version} → ${d[0].environment}` : 'none'}`);
  } },
  { path: ['tech', 'backlog'], summary: 'Technical backlog', usage: '/tech backlog', run: async () => {
    const i = (await dom.listIssues()).filter((x) => x.status !== 'done');
    return ok(i.length ? `${i.length} open item(s)` : 'Backlog is empty.', { table: { columns: ['Code', 'Type', 'Title', 'Priority', 'Status', 'Assignee'], rows: i.map((x) => [`ISS-${x.id}`, x.type, x.title, x.priority, x.status, x.assigneeMemberId ?? '—']) } });
  } },
  { path: ['tech', 'issue', 'create'], summary: 'Create a technical issue', usage: '/tech issue create --title "..." [--type bug] [--priority high] [--assignee Fawwaz]', run: async (c) => {
    const as = str(c.flags.assignee) ? await core.resolveMember(str(c.flags.assignee)!) : null;
    const x = await dom.addIssue(actorOf(c.actor), { title: req(c, 'title'), type: (str(c.flags.type) as any) ?? 'feature', priority: (str(c.flags.priority) as any) ?? 'medium', description: str(c.flags.description) ?? '', assigneeMemberId: as?.id ?? null });
    return ok(`ISS-${x.id} "${x.title}" created.`);
  } },
  { path: ['tech', 'issue', 'update'], summary: 'Update a technical issue', usage: '/tech issue update ISS-001 --status testing [--test "passed on Chrome"]', run: async (c) => {
    const id = parseCode(c.args[0] ?? '', 'ISS'); if (!id) throw new core.UserError('Give an issue code, e.g. ISS-001');
    const as = str(c.flags.assignee) ? await core.resolveMember(str(c.flags.assignee)!) : null;
    const x = await dom.updateIssue(actorOf(c.actor), id, { status: str(c.flags.status), priority: str(c.flags.priority), testResult: str(c.flags.test), ...(as ? { assigneeMemberId: as.id } : {}) });
    return ok(`ISS-${x.id} → ${x.status} · ${x.priority}`);
  } },


  // ---------- project intelligence & evidence ----------
  { path: ['intel', 'risks'], summary: 'Deadline risk levels (rule-based)', usage: '/intel risks', run: async () => {
    const s = await intel.intelSnapshot();
    const rows = s.risks.filter((r) => r.level !== 'none').sort((a, b) => ['critical', 'high', 'moderate', 'low'].indexOf(a.level) - ['critical', 'high', 'moderate', 'low'].indexOf(b.level));
    return ok(`critical ${s.counts.critical} · high ${s.counts.high} · moderate ${s.counts.moderate} · low ${s.counts.low}${s.chain.length ? `\nCritical chain: ${s.chain.map(taskCode).join(' → ')}` : ''}`, { table: { columns: ['Task', 'Risk', 'Why'], rows: rows.map((r) => [taskCode(r.taskId), r.level, r.reasons.join('; ').slice(0, 110)]) } });
  } },
  { path: ['intel', 'briefing'], summary: 'Daily briefing from project records', usage: '/intel briefing [member] [--ai]', run: async (c) => {
    const m = c.args[0] ? (await core.resolveMember(c.args[0])).id : c.actor.id;
    const b = await intel.createBriefing(actorOf(c.actor), m, c.flags.ai === true);
    return ok(intel.renderBriefing(b.facts) + (b.jobId ? `\n\nAI narrative queued: ${jobCode(b.jobId)} (Lumi).` : ''), { focusAgent: b.jobId ? 'coordinator' : undefined });
  } },
  { path: ['intel', 'next'], summary: 'What should we do next? (top 3, rule-based)', usage: '/intel next [member]', run: async (c) => {
    const m = c.args[0] ? (await core.resolveMember(c.args[0])).id : c.actor.id;
    if (m !== c.actor.id && c.actor.role !== 'ADMIN') throw new ForbiddenError('Only the team leader can view others.');
    const recs = await intel.generateNextActions(m);
    return ok(recs.length ? recs.map((r, i) => `${i + 1}. [${r.priority}] ${r.title}\n   ${r.reason}\n   evidence: ${r.evidence.join(', ')}`).join('\n') + '\n\nAccept, edit or convert them in Project Intelligence.' : 'Nothing needs action right now.');
  } },
  { path: ['evidence', 'list'], summary: 'Evidence Vault items', usage: '/evidence list [--status verified]', run: async (c) => {
    const rows = await listEvidence({ status: str(c.flags.status) });
    return ok(rows.length ? `${rows.length} item(s)` : 'No evidence yet.', { table: { columns: ['ID', 'Title', 'Category', 'Status', 'Collected'], rows: rows.map((e) => [evCode(e.id), e.title.slice(0, 50), categoryLabel(e.category), e.status, e.collectedAt ?? '—']) } });
  } },
  { path: ['evidence', 'coverage'], summary: 'Which proposal sections have verified evidence', usage: '/evidence coverage', run: async () => {
    const cov = await coverage();
    return ok(`${cov.filter((x) => x.state === 'supported').length}/${cov.length} sections supported by verified evidence`, { table: { columns: ['Section', 'Evidence', 'Verified', 'Missing categories'], rows: cov.map((x) => [x.code, x.state, x.verified, x.missingCategories.map(categoryLabel).join(', ') || '—']) } });
  } },
  // ---------- 3.0: executions & knowledge ----------
  { path: ['exec', 'run'], summary: 'Give an AI employee a multi-step assignment (plans, uses tools, saves verified files)', usage: '/exec run <agent> "instruction"', run: async (c) => {
    const id = agentId(c.args[0]);
    if (!canUseAgent(actorOf(c.actor), id)) throw new ForbiddenError(`Your role cannot use the ${id} agent.`);
    const { createExecution, execCode } = await import('@/lib/exec/engine');
    const { execution, duplicate } = await createExecution({ agentId: id, instruction: c.args.slice(1).join(' '), requestedBy: c.actor.id, channel: 'command' });
    return ok(`${duplicate ? 'Already running' : 'Started'} ${execCode(execution.id)} — follow it in the Agent Execution Center (/executions/${execution.id}).`);
  } },
  { path: ['exec', 'status'], summary: 'Recent executions and their status', usage: '/exec status', run: async () => {
    const { listExecutions, execCode } = await import('@/lib/exec/engine');
    const rows = await listExecutions(15);
    return ok(`${rows.length} recent execution(s)`, { table: { columns: ['ID', 'Agent', 'Status', 'Instruction'], rows: rows.map((r) => [execCode(r.id), r.agentId, r.status, r.instruction.slice(0, 70)]) } });
  } },
  { path: ['kb', 'search'], summary: 'Search the PKM-PI Knowledge Base (with page citations)', usage: '/kb search <words>', run: async (c) => {
    const { searchKnowledge } = await import('@/lib/knowledge/service');
    const hits = await searchKnowledge(c.args.join(' '), { limit: 6 });
    return ok(hits.length ? `${hits.length} passage(s)` : 'No matching passage.', { table: { columns: ['Source', 'Section', 'Text'], rows: hits.map((h) => [h.cite, h.section.slice(0, 50), h.text.replace(/\s+/g, ' ').slice(0, 160)]) } });
  } },
  { path: ['catat'], summary: 'Record information in the database from plain text (partner news, expenses, task done…)', usage: '/catat <info>', run: async (c) => {
    const text = c.args.join(' ').trim();
    if (text.length < 3) return { ok: false, text: 'Usage: /catat mitra udah ketemu Warung Cirebonan' };
    const { captureMessage } = await import('@/lib/capture/service');
    const r = await captureMessage(c.actor as any, 'command', text);
    return ok(r.reply || 'Nothing to record.');
  } },
  { path: ['salah'], summary: 'Undo a capture (CAP-N) that was recorded wrongly', usage: '/salah <N>', run: async (c) => {
    const { undoCapture } = await import('@/lib/capture/service');
    return ok(await undoCapture(actorOf(c.actor), Number(String(c.args[0] ?? '').replace(/\D/g, ''))));
  } },
  { path: ['web', 'search'], summary: 'Search the internet (free Tavily API, Wikipedia fallback) — results with links', usage: '/web search <words>', run: async (c) => {
    const q = c.args.join(' ').trim();
    if (q.length < 3) return { ok: false, text: 'Usage: /web search <words>' };
    const { webSearch } = await import('@/lib/web/search');
    const r = await webSearch(q, 6);
    return ok(r.results.length ? `${r.results.length} result(s) via ${r.provider}${r.note ? ` — ${r.note}` : ''}. Internet sources: check them yourself before relying on them.` : `No results${r.note ? ` — ${r.note}` : ''}.`, { table: { columns: ['Title', 'Link', 'Snippet'], rows: r.results.map((x) => [x.title.slice(0, 60), x.url, x.snippet.slice(0, 140)]) } });
  } },
  // ---------- providers ----------
  { path: ['provider', 'status'], summary: 'Free LLM provider status', usage: '/provider status', run: async () => {
    const list = await dbProviderStore.list(); const ready = await anyProviderReady();
    return ok(`Free-only mode: ON. Current: ${ready.ready ? ready.reason : 'none available — ' + ready.reason}`, { table: { columns: ['Provider', 'Enabled', 'Priority', 'Model', 'Key', 'Rate-limited until'], rows: list.sort((a, b) => a.priority - b.priority).map((p) => [p.id, p.enabled ? 'yes' : 'no', p.priority, p.model ?? '—', p.id === 'ollama' ? 'n/a' : p.apiKey ? 'set' : '—', p.rateLimitedUntil && p.rateLimitedUntil > new Date() ? p.rateLimitedUntil.toISOString().slice(11, 16) : '—']) } });
  } },
];

export function findCommand(words: string[]) {
  let best: CommandSpec | null = null;
  for (const c of COMMANDS) {
    if (c.path.length <= words.length && c.path.every((p, i) => p === words[i]?.toLowerCase()) && (!best || c.path.length > best.path.length)) best = c;
  }
  return best;
}

export function commandCatalog() {
  return COMMANDS.map((c) => ({ path: c.path.join(' '), usage: c.usage, summary: c.summary, flags: (c.flags ?? []).map((f) => ({ name: f.name, values: f.values ?? null })) }));
}

export async function executeCommand(actor: SafeMember, input: string): Promise<CommandResult> {
  let result: CommandResult;
  try {
    const p = parseCommand(input);
    const cmd = findCommand(p.words);
    if (!cmd) {
      const head = p.words[0] ?? '';
      const subs = COMMANDS.filter((c) => c.path[0] === head).map((c) => '/' + c.path.join(' '));
      throw new core.UserError(subs.length ? `Incomplete command. Did you mean: ${subs.join(', ')}` : `Unknown command "/${p.words.join(' ')}". Try /help`);
    }
    const ctx: Ctx = { actor, args: p.words.slice(cmd.path.length), flags: p.flags, raw: p.raw };
    const warn = cmd.sensitive?.(ctx);
    if (warn && ctx.flags.confirm !== true && ctx.flags.confirm !== 'yes') {
      return { ok: true, needsConfirm: true, text: `${warn}\nThis is a sensitive change. Re-run with --confirm to proceed.` };
    }
    result = await cmd.run(ctx);
  } catch (e: any) {
    const known = e instanceof ParseError || e instanceof core.UserError || e instanceof ForbiddenError;
    if (!known) console.error('[command]', e);
    result = { ok: false, text: known ? e.message : `Command failed: ${e?.message ?? e}` };
  }
  await db.insert(schema.commandHistory).values({ memberId: actor.id, command: input.slice(0, 1000), ok: result.ok });
  if (!result.ok) await logActivity('member', actor.id, 'command.error', `${input.slice(0, 120)} → ${result.text.slice(0, 160)}`).catch(() => {});
  return result;
}
