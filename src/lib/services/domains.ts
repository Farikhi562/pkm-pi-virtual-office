import { z } from 'zod';
import { and, asc, desc, eq, gte, lte, isNotNull } from 'drizzle-orm';
import { db, schema } from '@/db';
import { logActivity } from '@/lib/audit';
import { publish } from '@/lib/events';
import { assertCan, ForbiddenError, can, type Actor } from '@/lib/rbac';
import { runChecks, summarizeBudget, summarizeTransactions, CATEGORIES, SOURCES } from '@/lib/finance/calc';
import { UserError, zParse } from './core';
import { createApproval } from './core';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');
const money = z.coerce.number().int('whole rupiah only').min(0).max(1_000_000_000);

// ================= FINANCE =================
export async function financeSnapshot() {
  const [items, txns, cfg] = await Promise.all([
    db.select().from(schema.budgetItems).orderBy(asc(schema.budgetItems.category), asc(schema.budgetItems.id)),
    db.select().from(schema.transactions).orderBy(desc(schema.transactions.date), desc(schema.transactions.id)),
    db.select().from(schema.budgetConfig),
  ]);
  const budget = summarizeBudget(items);
  const ledger = summarizeTransactions(txns as any, budget.total);
  const checks = runChecks(items, cfg);
  return { items, txns, cfg, budget, ledger, checks };
}

export const budgetItemInput = z.object({
  category: z.enum(CATEGORIES), name: z.string().trim().min(2).max(200), qty: z.coerce.number().int().min(1).max(100000),
  unit: z.string().trim().max(30).default('unit'), unitPrice: money, source: z.enum(SOURCES).default('belmawa'),
  isSocialAds: z.coerce.boolean().default(false), notes: z.string().max(1000).default(''),
});
export async function addBudgetItem(actor: Actor, input: z.input<typeof budgetItemInput>) {
  assertCan(actor, 'finance.write');
  const v = zParse(budgetItemInput, input);
  const [row] = await db.insert(schema.budgetItems).values({ ...v, createdBy: actor.id }).returning();
  await logActivity('member', actor.id, 'finance.rab.add', `${v.name} ${v.qty}×${v.unitPrice} (${v.category}, ${v.source})`);
  publish({ type: 'data', scope: 'finance' });
  return row;
}
export async function deleteBudgetItem(actor: Actor, id: number) {
  assertCan(actor, 'finance.write');
  const [row] = await db.delete(schema.budgetItems).where(eq(schema.budgetItems.id, id)).returning();
  if (!row) throw new UserError('RAB item not found.');
  await logActivity('member', actor.id, 'finance.rab.delete', `${row.name} (${row.qty}×${row.unitPrice})`);
  publish({ type: 'data', scope: 'finance' });
  return row;
}

export const txnInput = z.object({
  kind: z.enum(['income', 'expense']), date: isoDate, category: z.string().trim().min(2).max(40),
  description: z.string().trim().min(2).max(500), amount: money.refine((n) => n > 0, 'must be greater than 0'),
  source: z.enum(SOURCES).default('belmawa'), evidencePath: z.string().max(300).nullable().optional(),
});
export async function addTransaction(actor: Actor | { agentApproval: number; decidedBy: string }, input: z.input<typeof txnInput>) {
  if (!('agentApproval' in actor)) assertCan(actor, 'finance.write');
  const v = zParse(txnInput, input);
  if (v.kind === 'expense' && !(CATEGORIES as readonly string[]).includes(v.category)) throw new UserError(`Expense category must be one of: ${CATEGORIES.join(', ')}`);
  const by = 'agentApproval' in actor ? actor.decidedBy : actor.id;
  const [row] = await db.insert(schema.transactions).values({ ...v, createdBy: by }).returning();
  await logActivity('member', by, `finance.${v.kind}.add`, `${v.description}: ${v.amount}${'agentApproval' in actor ? ` (approved agent proposal #${actor.agentApproval})` : ''}`);
  publish({ type: 'data', scope: 'finance' });
  return row;
}
export async function deleteTransaction(actor: Actor, id: number) {
  assertCan(actor, 'finance.write');
  const [row] = await db.delete(schema.transactions).where(eq(schema.transactions.id, id)).returning();
  if (!row) throw new UserError('Transaction not found.');
  await logActivity('member', actor.id, 'finance.txn.delete', `${row.kind} ${row.description}: ${row.amount}`);
  publish({ type: 'data', scope: 'finance' });
  return row;
}
export async function updateBudgetConfig(actor: Actor, key: string, value: number) {
  assertCan(actor, 'finance.write');
  const v = zParse(z.number().int().min(0).max(1_000_000_000), value);
  const [row] = await db.update(schema.budgetConfig).set({ value: v }).where(eq(schema.budgetConfig.key, key)).returning();
  if (!row) throw new UserError(`Unknown budget rule "${key}".`);
  await logActivity('member', actor.id, 'finance.config', `${key} = ${v}`);
  publish({ type: 'data', scope: 'finance' });
  return row;
}

// ================= PARTNERS =================
export const PARTNER_STATUSES = ['prospect', 'contacted', 'meeting_scheduled', 'agreed', 'declined'] as const;
export const partnerInput = z.object({
  name: z.string().trim().min(2).max(200), ownerName: z.string().max(200).default(''), contact: z.string().max(300).default(''),
  address: z.string().max(500).default(''), businessProfile: z.string().max(5000).default(''),
  status: z.enum(PARTNER_STATUSES).default('prospect'), notes: z.string().max(5000).default(''), nextFollowUp: isoDate.nullable().optional(),
});
export async function listPartners() { return db.select().from(schema.partners).orderBy(asc(schema.partners.nextFollowUp), asc(schema.partners.id)); }
export async function addPartner(actor: Actor, input: z.input<typeof partnerInput>) {
  assertCan(actor, 'partner.write');
  const v = zParse(partnerInput, input);
  const [row] = await db.insert(schema.partners).values({ ...v, createdBy: actor.id }).returning();
  await logActivity('member', actor.id, 'partner.add', v.name);
  publish({ type: 'data', scope: 'partners' });
  return row;
}
export async function updatePartner(actor: Actor, id: number, patch: Partial<z.input<typeof partnerInput>>) {
  assertCan(actor, 'partner.write');
  const v = zParse(partnerInput.partial(), patch);
  const [row] = await db.update(schema.partners).set(v).where(eq(schema.partners.id, id)).returning();
  if (!row) throw new UserError('Partner not found.');
  await logActivity('member', actor.id, 'partner.update', `${row.name}: ${Object.keys(v).join(', ')}`);
  publish({ type: 'data', scope: 'partners' });
  return row;
}
export async function addInteraction(actor: Actor | { agent: string }, partnerId: number, i: { date: string; channel: string; summary: string; isDraft?: boolean }) {
  const isAgent = 'agent' in actor;
  if (!isAgent) assertCan(actor, 'partner.write');
  const v = zParse(z.object({ date: isoDate, channel: z.string().min(2).max(40), summary: z.string().min(2).max(5000), isDraft: z.boolean().default(false) }), i);
  if (isAgent && !v.isDraft) throw new ForbiddenError('Agents may only store drafts.');
  const [row] = await db.insert(schema.partnerInteractions).values({ ...v, partnerId, by: isAgent ? `agent:${actor.agent}` : actor.id }).returning();
  await logActivity(isAgent ? 'agent' : 'member', isAgent ? actor.agent : actor.id, v.isDraft ? 'partner.draft' : 'partner.interaction', `${partnerId}: ${v.summary.slice(0, 120)}`);
  publish({ type: 'data', scope: 'partners' });
  return row;
}
export async function partnerInteractions(partnerId: number) {
  return db.select().from(schema.partnerInteractions).where(eq(schema.partnerInteractions.partnerId, partnerId)).orderBy(desc(schema.partnerInteractions.date));
}
export async function upcomingFollowUps(days = 14) {
  const until = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
  return db.select().from(schema.partners).where(and(isNotNull(schema.partners.nextFollowUp), lte(schema.partners.nextFollowUp, until))).orderBy(asc(schema.partners.nextFollowUp));
}

// ================= SOCIAL =================
export const SOCIAL_STATUSES = ['idea', 'draft', 'review', 'approved', 'published'] as const;
export const socialInput = z.object({
  title: z.string().trim().min(2).max(200), platform: z.enum(['instagram', 'tiktok', 'youtube', 'facebook', 'other']).default('instagram'),
  format: z.enum(['post', 'reel', 'story', 'carousel', 'video']).default('post'), caption: z.string().max(5000).default(''),
  status: z.enum(['idea', 'draft', 'review']).default('idea'), scheduledAt: isoDate.nullable().optional(),
});
export async function listSocial() { return db.select().from(schema.socialContents).orderBy(asc(schema.socialContents.scheduledAt), desc(schema.socialContents.id)); }
export async function addSocial(actor: Actor | { agent: string }, input: z.input<typeof socialInput>) {
  const isAgent = 'agent' in actor;
  if (!isAgent) assertCan(actor, 'social.write');
  const v = zParse(socialInput, input);
  const [row] = await db.insert(schema.socialContents).values({ ...v, status: isAgent ? 'draft' : v.status, createdBy: isAgent ? `agent:${actor.agent}` : actor.id }).returning();
  await logActivity(isAgent ? 'agent' : 'member', isAgent ? actor.agent : actor.id, 'social.create', `${row.title} (${row.platform})`);
  publish({ type: 'data', scope: 'social' });
  return row;
}
/** Approval & publication are human-only steps. Publishing only records the URL: this app never posts to social networks. */
export async function setSocialStatus(actor: Actor, id: number, status: (typeof SOCIAL_STATUSES)[number], publishedUrl?: string) {
  assertCan(actor, 'social.write');
  const [c] = await db.select().from(schema.socialContents).where(eq(schema.socialContents.id, id));
  if (!c) throw new UserError('Content not found.');
  if ((status === 'approved' || status === 'published') && !can(actor, 'social.approve')) throw new ForbiddenError('Only the team leader or operations can approve content.');
  if (status === 'published' && c.status !== 'approved') throw new UserError('Content must be approved before it is marked published.');
  if (status === 'published' && !publishedUrl) throw new UserError('Provide the published link with --url.');
  const [row] = await db.update(schema.socialContents).set({ status, publishedUrl: publishedUrl ?? c.publishedUrl, approvedBy: status === 'approved' ? actor.id : c.approvedBy })
    .where(eq(schema.socialContents.id, id)).returning();
  await logActivity('member', actor.id, `social.${status}`, row.title);
  publish({ type: 'data', scope: 'social' });
  return row;
}

// ================= OPERATIONS =================
export const meetingInput = z.object({
  title: z.string().trim().min(2).max(200), topic: z.string().max(2000).default(''),
  startAt: z.coerce.date(), endAt: z.coerce.date(), location: z.string().max(200).default('Online'),
  agentIds: z.array(z.string()).default([]), memberIds: z.array(z.string()).default([]), notes: z.string().max(5000).default(''),
}).refine((m) => m.endAt > m.startAt, 'end must be after start');
export async function addMeeting(actor: Actor, input: z.input<typeof meetingInput>) {
  if (!can(actor, 'ops.write') && !can(actor, 'project.manage')) throw new ForbiddenError('Only operations or the team leader can schedule meetings.');
  const v = zParse(meetingInput, input);
  const [row] = await db.insert(schema.meetings).values({ ...v, createdBy: actor.id }).returning();
  await logActivity('member', actor.id, 'meeting.schedule', `${row.title} ${row.startAt.toISOString()}`);
  publish({ type: 'data', scope: 'meetings' });
  return row;
}
export async function listMeetings(fromDaysAgo = 30) {
  return db.select().from(schema.meetings).where(gte(schema.meetings.endAt, new Date(Date.now() - fromDaysAgo * 864e5))).orderBy(asc(schema.meetings.startAt));
}
export async function updateMeetingNotes(actor: Actor, id: number, notes: string) {
  if (!can(actor, 'ops.write') && !can(actor, 'project.manage')) throw new ForbiddenError();
  const [row] = await db.update(schema.meetings).set({ notes: notes.slice(0, 5000) }).where(eq(schema.meetings.id, id)).returning();
  await logActivity('member', actor.id, 'meeting.notes', row?.title ?? String(id));
  return row;
}
export async function addOpsActivity(actor: Actor, input: { title: string; date: string; responsibleMemberId?: string | null; notes?: string }) {
  assertCan(actor, 'ops.write');
  const v = zParse(z.object({ title: z.string().min(2).max(200), date: isoDate, responsibleMemberId: z.string().nullable().optional(), notes: z.string().max(3000).default('') }), input);
  const [row] = await db.insert(schema.opsActivities).values(v).returning();
  await logActivity('member', actor.id, 'ops.activity', v.title);
  publish({ type: 'data', scope: 'ops' });
  return row;
}
export async function setOpsActivityStatus(actor: Actor, id: number, status: 'planned' | 'done' | 'cancelled') {
  assertCan(actor, 'ops.write');
  const [row] = await db.update(schema.opsActivities).set({ status }).where(eq(schema.opsActivities.id, id)).returning();
  await logActivity('member', actor.id, 'ops.activity.status', `${row?.title} → ${status}`);
  return row;
}
export async function listOpsActivities() { return db.select().from(schema.opsActivities).orderBy(desc(schema.opsActivities.date)); }

// ================= TECHNICAL =================
export const ISSUE_STATUSES = ['open', 'in_progress', 'testing', 'done'] as const;
export const issueInput = z.object({
  title: z.string().trim().min(3).max(200), description: z.string().max(5000).default(''),
  type: z.enum(['feature', 'bug', 'chore', 'doc', 'test']).default('feature'), priority: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
  assigneeMemberId: z.string().nullable().optional(),
});
export async function listIssues() { return db.select().from(schema.techIssues).orderBy(asc(schema.techIssues.status), desc(schema.techIssues.id)); }
export async function addIssue(actor: Actor | { agent: string }, input: z.input<typeof issueInput>) {
  const isAgent = 'agent' in actor;
  if (!isAgent) assertCan(actor, 'tech.write');
  const v = zParse(issueInput, input);
  const [row] = await db.insert(schema.techIssues).values({ ...v, createdBy: isAgent ? `agent:${actor.agent}` : actor.id }).returning();
  await logActivity(isAgent ? 'agent' : 'member', isAgent ? actor.agent : actor.id, 'tech.issue.create', `ISS-${row.id} ${row.title}`);
  publish({ type: 'data', scope: 'tech' });
  return row;
}
export async function updateIssue(actor: Actor, id: number, patch: { status?: string; priority?: string; assigneeMemberId?: string | null; testResult?: string }) {
  assertCan(actor, 'tech.write');
  const v = zParse(z.object({ status: z.enum(ISSUE_STATUSES).optional(), priority: z.enum(['low', 'medium', 'high', 'critical']).optional(), assigneeMemberId: z.string().nullable().optional(), testResult: z.string().max(5000).optional() }), patch);
  const [row] = await db.update(schema.techIssues).set({ ...v, updatedAt: new Date() }).where(eq(schema.techIssues.id, id)).returning();
  if (!row) throw new UserError(`ISS-${id} not found.`);
  await logActivity('member', actor.id, 'tech.issue.update', `ISS-${id} ${Object.entries(v).map(([k, x]) => `${k}=${x}`).join(', ')}`);
  publish({ type: 'data', scope: 'tech' });
  return row;
}
export async function addDeployment(actor: Actor, input: { version: string; environment: string; date: string; notes?: string }) {
  assertCan(actor, 'tech.write');
  const v = zParse(z.object({ version: z.string().min(1).max(50), environment: z.string().min(2).max(50), date: isoDate, notes: z.string().max(3000).default('') }), input);
  const [row] = await db.insert(schema.techDeployments).values({ ...v, by: actor.id }).returning();
  await logActivity('member', actor.id, 'tech.deploy', `${v.version} → ${v.environment}`);
  return row;
}
export async function listDeployments() { return db.select().from(schema.techDeployments).orderBy(desc(schema.techDeployments.date)); }

// ================= APPROVAL EXECUTION =================
export async function decideApproval(actor: Actor, id: number, approve: boolean) {
  const [a] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, id));
  if (!a) throw new UserError(`Approval #${id} not found.`);
  if (a.status !== 'pending') throw new UserError(`Approval #${id} is already ${a.status}.`);
  if (!can(actor, `approval.${a.domain}` as any)) throw new ForbiddenError(`You cannot decide ${a.domain} approvals.`);
  let status = approve ? 'approved' : 'rejected';
  let resultNote = approve ? '' : 'Rejected by ' + actor.id;
  if (approve) {
    try {
      const p: any = a.payload;
      switch (a.actionType) {
        case 'add_expense': { const t = await addTransaction({ agentApproval: id, decidedBy: actor.id }, { ...p, kind: 'expense' }); resultNote = `Expense #${t.id} recorded.`; break; }
        case 'update_task_status': {
          const { updateTask } = await import('./core');
          await updateTask({ ...actor, role: 'ADMIN' }, p.taskId, { status: p.status, blocker: p.blocker ?? undefined }); resultNote = `Task ${p.taskId} → ${p.status}.`; break;
        }
        case 'mark_partner_message_sent': {
          await db.update(schema.partnerInteractions).set({ isDraft: false }).where(eq(schema.partnerInteractions.id, p.interactionId));
          resultNote = 'Draft marked as sent. (Send it yourself from your own WhatsApp/Instagram — the app does not send messages.)'; break;
        }
        case 'exec_step': { const { onExecApproval } = await import('@/lib/exec/engine'); resultNote = await onExecApproval(a, true, actor.id); break; }
        default: {
          const { applyChannelApproval } = await import('@/lib/channels/approvals');
          const r = await applyChannelApproval(a, actor.id);
          if (r === null) throw new UserError(`Unknown action ${a.actionType}`);
          resultNote = r;
        }
      }
    } catch (e: any) { status = 'failed'; resultNote = e?.message ?? String(e); }
  }
  if (!approve && a.actionType === 'exec_step') { const { onExecApproval } = await import('@/lib/exec/engine'); resultNote = await onExecApproval(a, false, actor.id).catch((e) => e.message); }
  if (!approve && a.actionType !== 'exec_step') { const { rejectChannelApproval } = await import('@/lib/channels/approvals'); await rejectChannelApproval(a, actor.id).catch(() => {}); }
  await db.update(schema.approvals).set({ status, decidedBy: actor.id, decidedAt: new Date(), resultNote }).where(eq(schema.approvals.id, id));
  await logActivity('member', actor.id, `approval.${status}`, `#${id} ${a.summary}${resultNote ? ' — ' + resultNote : ''}`);
  publish({ type: 'approval', approvalId: id, status });
  // Agent leaves WAITING_APPROVAL once nothing is pending for it.
  if (a.agentId) {
    const { refreshAgentAfterApproval } = await import('@/lib/agents/orchestrator');
    await refreshAgentAfterApproval(a.agentId);
  }
  return { status, resultNote };
}

export { createApproval };
