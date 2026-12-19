import { z } from 'zod';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { logActivity, notify } from '@/lib/audit';
import { publish } from '@/lib/events';
import { assertCan, can, ForbiddenError, type Actor } from '@/lib/rbac';
import { taskCode } from '@/lib/util';

export class UserError extends Error {}

export const TASK_STATUSES = ['pending', 'in_progress', 'blocked', 'review', 'done'] as const;
export const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export const SECTION_STATUSES = ['not_started', 'drafting', 'review', 'final'] as const;

export function zParse<T>(s: z.ZodType<T>, v: unknown): T {
  const r = s.safeParse(v);
  if (!r.success) throw new UserError(r.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
  return r.data;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');

// ---------------- members ----------------
export async function listMembers() {
  return db.select({
    id: schema.members.id, fullName: schema.members.fullName, position: schema.members.position, division: schema.members.division,
    role: schema.members.role, email: schema.members.email, active: schema.members.active, responsibilities: schema.members.responsibilities,
    inviteExpiresAt: schema.members.inviteExpiresAt,
  }).from(schema.members).orderBy(asc(schema.members.createdAt));
}

/** Accepts id, full name, or a unique first name/part ("Chantika", "dian"). */
export async function resolveMember(nameOrId: string) {
  const q = nameOrId.trim().toLowerCase();
  const all = await listMembers();
  const exact = all.find((m) => m.id === q || m.fullName.toLowerCase() === q);
  if (exact) return exact;
  const partial = all.filter((m) => m.fullName.toLowerCase().split(/\s+/).includes(q) || m.fullName.toLowerCase().includes(q));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) throw new UserError(`"${nameOrId}" matches several members: ${partial.map((m) => m.fullName).join(', ')}`);
  throw new UserError(`No team member called "${nameOrId}". Members: ${all.map((m) => m.fullName).join(', ')}`);
}

// ---------------- tasks ----------------
export const taskInput = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().max(5000).optional().default(''),
  ownerMemberId: z.string().optional().nullable(),
  assigneeAgentId: z.string().optional().nullable(),
  division: z.enum(['LEAD', 'OPERATIONS', 'FINANCE', 'TECHNICAL']).optional(),
  priority: z.enum(PRIORITIES).optional().default('medium'),
  dueDate: isoDate.optional().nullable(),
  sectionId: z.number().int().optional().nullable(),
});

export async function createTask(actor: Actor | { agent: string }, input: z.input<typeof taskInput>) {
  const v = zParse(taskInput, input);
  const isAgent = 'agent' in actor;
  if (!isAgent) assertCan(actor, 'task.create');
  let division = v.division;
  if (!division && v.ownerMemberId) {
    const [m] = await db.select().from(schema.members).where(eq(schema.members.id, v.ownerMemberId));
    division = (m?.division as any) ?? 'LEAD';
  }
  const createdBy = isAgent ? `agent:${actor.agent}` : `member:${actor.id}`;
  const [row] = await db.insert(schema.tasks).values({ ...v, division: division ?? 'LEAD', createdBy }).returning();
  await logActivity(isAgent ? 'agent' : 'member', isAgent ? actor.agent : actor.id, 'task.create', `${taskCode(row.id)} ${row.title}`);
  if (row.ownerMemberId && (isAgent || row.ownerMemberId !== (actor as Actor).id)) await notify(row.ownerMemberId, `New task ${taskCode(row.id)}: ${row.title}`, '/tasks');
  publish({ type: 'data', scope: 'tasks' });
  return row;
}

export const taskPatch = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  description: z.string().max(5000).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  ownerMemberId: z.string().nullable().optional(),
  dueDate: isoDate.nullable().optional(),
  blocker: z.string().max(1000).nullable().optional(),
  assigneeAgentId: z.string().nullable().optional(),
});

export async function getTask(id: number) {
  const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, id));
  if (!t) throw new UserError(`${taskCode(id)} does not exist.`);
  return t;
}

export async function updateTask(actor: Actor, id: number, patch: z.input<typeof taskPatch>) {
  const v = zParse(taskPatch, patch);
  const t = await getTask(id);
  const own = t.ownerMemberId === actor.id;
  if (!can(actor, 'task.update.any') && !(own && can(actor, 'task.update.own'))) {
    throw new ForbiddenError(`Only the task owner or the team leader can update ${taskCode(id)}.`);
  }
  if (v.ownerMemberId !== undefined && v.ownerMemberId !== t.ownerMemberId && !can(actor, 'task.update.any')) {
    throw new ForbiddenError('Only the team leader can reassign tasks.');
  }
  if (v.status === 'blocked' && !v.blocker && !t.blocker) throw new UserError('Describe the blocker with --blocker "..." when marking a task blocked.');
  const set: any = { ...v, updatedAt: new Date() };
  if (v.status && v.status !== 'blocked') set.blocker = v.blocker ?? null;
  const [row] = await db.update(schema.tasks).set(set).where(eq(schema.tasks.id, id)).returning();
  await logActivity('member', actor.id, 'task.update', `${taskCode(id)} ${Object.entries(v).map(([k, x]) => `${k}=${x}`).join(', ')}`);
  if (v.status === 'blocked') {
    const leaders = await db.select().from(schema.members).where(eq(schema.members.role, 'ADMIN'));
    for (const l of leaders) if (l.id !== actor.id) await notify(l.id, `${taskCode(id)} is blocked: ${row.blocker}`, '/tasks');
  }
  publish({ type: 'data', scope: 'tasks' });
  return row;
}

export async function listTasks(f: { status?: string; ownerMemberId?: string; division?: string; q?: string } = {}) {
  const conds = [] as any[];
  if (f.status) conds.push(eq(schema.tasks.status, f.status));
  if (f.ownerMemberId) conds.push(eq(schema.tasks.ownerMemberId, f.ownerMemberId));
  if (f.division) conds.push(eq(schema.tasks.division, f.division));
  if (f.q) conds.push(or(ilike(schema.tasks.title, `%${f.q}%`), ilike(schema.tasks.description, `%${f.q}%`)));
  return db.select().from(schema.tasks).where(conds.length ? and(...conds) : undefined)
    .orderBy(sql`case ${schema.tasks.status} when 'done' then 1 else 0 end`, asc(schema.tasks.dueDate), desc(schema.tasks.id));
}

// ---------------- proposal ----------------
export async function listSections() {
  return db.select().from(schema.proposalSections).orderBy(asc(schema.proposalSections.order));
}
export async function getSectionByCode(code: string) {
  const [s] = await db.select().from(schema.proposalSections).where(eq(schema.proposalSections.code, code));
  if (!s) throw new UserError(`Section ${code} does not exist.`);
  return s;
}
export const sectionPatch = z.object({
  content: z.string().max(60000).optional(),
  notes: z.string().max(5000).optional(),
  status: z.enum(SECTION_STATUSES).optional(),
  ownerMemberId: z.string().nullable().optional(),
});
export async function updateSection(actor: Actor, id: number, patch: z.input<typeof sectionPatch>) {
  const v = zParse(sectionPatch, patch);
  const [s] = await db.select().from(schema.proposalSections).where(eq(schema.proposalSections.id, id));
  if (!s) throw new UserError('Section not found.');
  const own = s.ownerMemberId === actor.id;
  if (!can(actor, 'proposal.edit.any') && !(own && can(actor, 'proposal.edit.own'))) throw new ForbiddenError(`Only the owner of ${s.code} or the team leader can edit it.`);
  if (v.ownerMemberId !== undefined && !can(actor, 'proposal.edit.any')) throw new ForbiddenError('Only the team leader can change section owners.');
  if (v.content !== undefined && v.content !== s.content) {
    await db.insert(schema.proposalVersions).values({ sectionId: id, content: s.content, notes: s.notes, status: s.status, editedBy: s.updatedBy });
  }
  const [row] = await db.update(schema.proposalSections).set({ ...v, updatedBy: actor.id, updatedAt: new Date() }).where(eq(schema.proposalSections.id, id)).returning();
  await logActivity('member', actor.id, 'proposal.update', `${s.code} ${Object.keys(v).join(', ')}${v.status ? ` → ${v.status}` : ''}`);
  publish({ type: 'data', scope: 'proposal' });
  return row;
}
export async function sectionVersions(id: number) {
  return db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.sectionId, id)).orderBy(desc(schema.proposalVersions.id));
}
export async function restoreVersion(actor: Actor, versionId: number) {
  const [v] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.id, versionId));
  if (!v) throw new UserError('Version not found.');
  return updateSection(actor, v.sectionId, { content: v.content, notes: v.notes });
}
export async function proposalProgress() {
  const rows = await listSections();
  const weight: Record<string, number> = { not_started: 0, drafting: 0.4, review: 0.8, final: 1 };
  const counts: Record<string, number> = { not_started: 0, drafting: 0, review: 0, final: 0 };
  let score = 0;
  for (const r of rows) { counts[r.status] = (counts[r.status] ?? 0) + 1; score += weight[r.status] ?? 0; }
  return { total: rows.length, counts, percent: rows.length ? Math.round((score / rows.length) * 100) : 0 };
}

// ---------------- approvals ----------------
export async function createApproval(a: { agentId?: string | null; jobId?: number | null; requestedBy: string; domain: string; actionType: string; payload: any; summary: string }) {
  const [row] = await db.insert(schema.approvals).values(a).returning();
  await logActivity(a.agentId ? 'agent' : 'member', a.agentId ?? a.requestedBy, 'approval.request', `#${row.id} ${a.summary}`);
  publish({ type: 'approval', approvalId: row.id, status: 'pending' });
  return row;
}
export async function pendingApprovals(agentId?: string) {
  return db.select().from(schema.approvals)
    .where(agentId ? and(eq(schema.approvals.status, 'pending'), eq(schema.approvals.agentId, agentId)) : eq(schema.approvals.status, 'pending'))
    .orderBy(desc(schema.approvals.id));
}

export async function agentsByIds(ids: string[]) {
  if (!ids.length) return [];
  return db.select().from(schema.agents).where(inArray(schema.agents.id, ids));
}
