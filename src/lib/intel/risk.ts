/**
 * Deterministic project intelligence: risk levels, dependency analysis, evidence coverage.
 * Pure functions (no database, no AI) so every rule is testable and explainable.
 */
import { taskCode } from '@/lib/util';

export type RiskLevel = 'none' | 'low' | 'moderate' | 'high' | 'critical';
export const RISK_ORDER: RiskLevel[] = ['none', 'low', 'moderate', 'high', 'critical'];
const maxLevel = (a: RiskLevel, b: RiskLevel) => (RISK_ORDER.indexOf(a) >= RISK_ORDER.indexOf(b) ? a : b);

export interface TaskLike { id: number; title: string; status: string; priority: string; dueDate: string | null; ownerMemberId: string | null; dependsOn: number[]; milestoneId?: number | null; blocker?: string | null }
export interface MilestoneLike { id: number; title: string; dueDate: string; status: string }
export interface RiskContext { today: string; tasks: Map<number, TaskLike>; milestones: Map<number, MilestoneLike>; approvalsByTask: Map<number, number[]>; openByOwner: Map<string, number> }
export interface Risk { taskId: number; level: RiskLevel; reasons: string[] }

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 864e5);

export function buildContext(tasks: TaskLike[], milestones: MilestoneLike[], approvals: { taskId: number; id: number }[], today: string): RiskContext {
  const openByOwner = new Map<string, number>();
  for (const t of tasks) if (t.status !== 'done' && t.ownerMemberId) openByOwner.set(t.ownerMemberId, (openByOwner.get(t.ownerMemberId) ?? 0) + 1);
  const approvalsByTask = new Map<number, number[]>();
  for (const a of approvals) approvalsByTask.set(a.taskId, [...(approvalsByTask.get(a.taskId) ?? []), a.id]);
  return { today, tasks: new Map(tasks.map((t) => [t.id, t])), milestones: new Map(milestones.map((m) => [m.id, m])), approvalsByTask, openByOwner };
}

/** Rules (all deterministic):
 *  overdue → high (critical if >3 days late or priority high/critical) · blocked → high (critical if due ≤3 days)
 *  due ≤1 day & not started → high · due ≤3 days & not started → moderate (high if priority high/critical) · due ≤7 days & not started → low
 *  unfinished dependency that is overdue or due after this task → high · unfinished dependency & due ≤3 days → high
 *  pending approval → moderate · no owner → moderate · owner has ≥8 open tasks → moderate
 *  due after its milestone → high · milestone ≤7 days away & task not started → high · no due date → low */
export function taskRisk(t: TaskLike, c: RiskContext): Risk {
  if (t.status === 'done') return { taskId: t.id, level: 'none', reasons: [] };
  let level: RiskLevel = 'none'; const reasons: string[] = [];
  const add = (l: RiskLevel, r: string) => { level = maxLevel(level, l); reasons.push(r); };
  const urgent = t.priority === 'high' || t.priority === 'critical';
  const notStarted = t.status === 'pending';
  if (t.dueDate) {
    const d = daysBetween(c.today, t.dueDate);
    if (d < 0) add(-d > 3 || urgent ? 'critical' : 'high', `overdue by ${-d} day(s) (due ${t.dueDate})`);
    else if (d <= 1 && notStarted) add('high', `due ${d === 0 ? 'today' : 'tomorrow'} and not started`);
    else if (d <= 3 && notStarted) add(urgent ? 'high' : 'moderate', `due in ${d} days and not started`);
    else if (d <= 7 && notStarted) add('low', `due in ${d} days and not started`);
    if (t.status === 'blocked') add(d <= 3 ? 'critical' : 'high', `blocked${t.blocker ? `: ${t.blocker}` : ''}`);
  } else {
    if (t.status === 'blocked') add('high', `blocked${t.blocker ? `: ${t.blocker}` : ''}`);
    add(urgent ? 'moderate' : 'low', 'no due date');
  }
  for (const depId of t.dependsOn ?? []) {
    const dep = c.tasks.get(depId);
    if (!dep || dep.status === 'done') continue;
    if (dep.dueDate && dep.dueDate < c.today) add('high', `depends on ${taskCode(dep.id)} which is overdue`);
    else if (dep.dueDate && t.dueDate && dep.dueDate > t.dueDate) add('high', `depends on ${taskCode(dep.id)} due ${dep.dueDate}, after this task's deadline`);
    else if (t.dueDate && daysBetween(c.today, t.dueDate) <= 3) add('high', `waiting for ${taskCode(dep.id)} (${dep.status}) with the deadline ≤3 days away`);
    else add('low', `waiting for ${taskCode(dep.id)} (${dep.status})`);
  }
  const ap = c.approvalsByTask.get(t.id);
  if (ap?.length) add('moderate', `waiting for approval ${ap.map((x) => '#' + x).join(', ')}`);
  if (!t.ownerMemberId) add('moderate', 'no owner assigned');
  else if ((c.openByOwner.get(t.ownerMemberId) ?? 0) >= 8) add('moderate', `${t.ownerMemberId} has ${c.openByOwner.get(t.ownerMemberId)} open tasks`);
  if (t.milestoneId) {
    const m = c.milestones.get(t.milestoneId);
    if (m && m.status !== 'done') {
      if (t.dueDate && t.dueDate > m.dueDate) add('high', `due after milestone "${m.title}" (${m.dueDate})`);
      const md = daysBetween(c.today, m.dueDate);
      if (md <= 7 && notStarted) add('high', `milestone "${m.title}" is ${md < 0 ? 'overdue' : `in ${md} day(s)`} and this task has not started`);
    }
  }
  return { taskId: t.id, level, reasons };
}

export function milestoneRisk(m: MilestoneLike, risks: Risk[], c: RiskContext): { level: RiskLevel; open: number; done: number; reasons: string[] } {
  const linked = [...c.tasks.values()].filter((t) => t.milestoneId === m.id);
  const open = linked.filter((t) => t.status !== 'done');
  let level: RiskLevel = 'none'; const reasons: string[] = [];
  if (m.status === 'done') return { level, open: open.length, done: linked.length - open.length, reasons };
  const d = daysBetween(c.today, m.dueDate);
  if (d < 0 && open.length) { level = 'critical'; reasons.push(`overdue with ${open.length} open task(s)`); }
  for (const t of open) {
    const r = risks.find((x) => x.taskId === t.id);
    if (r && (r.level === 'high' || r.level === 'critical')) { level = maxLevel(level, r.level); reasons.push(`${taskCode(t.id)} is ${r.level} risk`); }
  }
  if (!linked.length && d <= 14) { level = maxLevel(level, 'moderate'); reasons.push('no tasks linked to this milestone yet'); }
  if (level === 'none' && open.length) level = d <= 7 ? 'moderate' : 'low';
  return { level, open: open.length, done: linked.length - open.length, reasons };
}

/** Returns a cycle (task ids) if adding these dependencies to `taskId` would create one. */
export function findCycle(tasks: Map<number, { dependsOn: number[] }>, taskId: number, newDeps: number[]): number[] | null {
  const deps = (id: number) => (id === taskId ? newDeps : tasks.get(id)?.dependsOn ?? []);
  const stack: number[] = [];
  const seen = new Set<number>();
  const visit = (id: number): number[] | null => {
    if (stack.includes(id)) return [...stack.slice(stack.indexOf(id)), id];
    if (seen.has(id)) return null;
    seen.add(id); stack.push(id);
    for (const d of deps(id)) { const c = visit(d); if (c) return c; }
    stack.pop(); return null;
  };
  return visit(taskId);
}

/** Longest chain of unfinished tasks through dependencies (the critical chain). */
export function criticalChain(tasks: TaskLike[]): number[] {
  const open = new Map(tasks.filter((t) => t.status !== 'done').map((t) => [t.id, t]));
  const memo = new Map<number, number[]>();
  const longest = (id: number, guard: Set<number>): number[] => {
    if (memo.has(id)) return memo.get(id)!;
    if (guard.has(id)) return [id];
    guard.add(id);
    let best: number[] = [];
    for (const d of open.get(id)?.dependsOn ?? []) if (open.has(d)) { const c = longest(d, guard); if (c.length > best.length) best = c; }
    guard.delete(id);
    const res = [...best, id]; memo.set(id, res); return res;
  };
  let best: number[] = [];
  for (const id of open.keys()) { const c = longest(id, new Set()); if (c.length > best.length) best = c; }
  return best.length > 1 ? best : [];
}

// ---------------- evidence expectations ----------------
/** Which evidence categories normally support each proposal section (from the PKM-PI template's intent).
 *  Used only to show gaps — never to mark a section complete. Editable here. */
export const EVIDENCE_EXPECTATIONS: Record<string, string[]> = {
  '1.1': ['partner_profile'], '1.2': ['business_performance', 'partner_profile'], '1.3': ['partner_interview', 'meeting_records'],
  '1.4': ['partner_problems', 'partner_interview'], '1.5': ['partner_problems'], '1.6': ['technical_documentation', 'research_references'],
  '1.7': ['research_references'], '1.10': ['partner_interview'], '2.1': ['research_references'], '2.2': ['research_references'], '2.3': ['research_references'],
  '3.1': ['partner_interview', 'operational_documentation'], '3.2': ['operational_documentation'], '3.6': ['meeting_records', 'partner_profile'], '4.1': ['financial_evidence'],
};

export interface Coverage { sectionId: number; code: string; linked: number; verified: number; unverified: number; state: 'supported' | 'pending' | 'missing'; expected: string[]; missingCategories: string[] }

/** A section is "supported" only when at least one linked evidence item has been verified by a human. */
export function sectionCoverage(sections: { id: number; code: string }[], links: { sectionId: number; evidenceId: number }[], evidence: { id: number; status: string; category: string }[]): Coverage[] {
  const ev = new Map(evidence.map((e) => [e.id, e]));
  return sections.map((s) => {
    const items = links.filter((l) => l.sectionId === s.id).map((l) => ev.get(l.evidenceId)).filter((e): e is NonNullable<typeof e> => !!e && e.status !== 'archived' && e.status !== 'rejected');
    const verified = items.filter((e) => e.status === 'verified');
    const expected = EVIDENCE_EXPECTATIONS[s.code] ?? [];
    const missingCategories = expected.filter((cat) => !verified.some((e) => e.category === cat));
    return { sectionId: s.id, code: s.code, linked: items.length, verified: verified.length, unverified: items.length - verified.length, state: verified.length ? 'supported' : items.length ? 'pending' : 'missing', expected, missingCategories };
  });
}

/** Checks AI citations against the labels that were actually given to the model. */
export function validateRefs(refs: unknown, allowed: Set<string>): { refs: string[]; valid: boolean } {
  const list = Array.isArray(refs) ? refs.map(String).map((r) => r.trim().replace(/^\[|\]$/g, '')) : [];
  const ok = list.filter((r) => allowed.has(r));
  return { refs: list, valid: list.length > 0 && ok.length === list.length };
}
