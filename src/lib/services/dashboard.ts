import { desc } from 'drizzle-orm';
import { db, schema } from '@/db';
import { analyzeTasks } from '@/lib/agents/context';
import { financeSnapshot, listSocial, listIssues, upcomingFollowUps } from './domains';
import { listSections, proposalProgress, pendingApprovals } from './core';
import { dbProviderStore } from '@/lib/llm/store';

export async function dashboardData() {
  const today = new Date().toISOString().slice(0, 10);
  const in7 = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const [tasks, sections, prog, fin, social, issues, follow, agents, activity, providers, approvals, members] = await Promise.all([
    db.select().from(schema.tasks), listSections(), proposalProgress(), financeSnapshot(), listSocial(), listIssues(), upcomingFollowUps(14),
    db.select().from(schema.agents), db.select().from(schema.activityLogs).orderBy(desc(schema.activityLogs.id)).limit(12),
    db.select().from(schema.providerConfigs), pendingApprovals(), db.select({ id: schema.members.id, fullName: schema.members.fullName, division: schema.members.division }).from(schema.members),
  ]);
  const a = analyzeTasks(tasks, today);
  const done = tasks.filter((t) => t.status === 'done').length;
  const divisions = ['LEAD', 'OPERATIONS', 'FINANCE', 'TECHNICAL'].map((d) => {
    const list = tasks.filter((t) => t.division === d);
    return { division: d, open: list.filter((t) => t.status !== 'done').length, done: list.filter((t) => t.status === 'done').length, blocked: list.filter((t) => t.status === 'blocked').length, overdue: list.filter((t) => t.status !== 'done' && t.dueDate && t.dueDate < today).length };
  });
  const taskPct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  return {
    overall: tasks.length ? Math.round((taskPct + prog.percent) / 2) : prog.percent, taskPct, prog, sections,
    counts: { total: tasks.length, active: a.open.length, done, overdue: a.overdue.length, blocked: a.blocked.length },
    overdue: a.overdue, conflicts: a.conflicts,
    upcoming: a.open.filter((t) => t.dueDate && t.dueDate >= today && t.dueDate <= in7).sort((x, y) => x.dueDate!.localeCompare(y.dueDate!)),
    divisions, fin, social: social.filter((c) => c.scheduledAt && c.scheduledAt >= today).slice(0, 6),
    socialCounts: Object.fromEntries(['idea', 'draft', 'review', 'approved', 'published'].map((k) => [k, social.filter((c) => c.status === k).length])),
    issues: { open: issues.filter((i) => i.status !== 'done').length, bugs: issues.filter((i) => i.type === 'bug' && i.status !== 'done').length, testing: issues.filter((i) => i.status === 'testing').length, done: issues.filter((i) => i.status === 'done').length },
    follow, agents, activity, approvals: approvals.length, members,
    providers: (await dbProviderStore.list()).sort((x, y) => x.priority - y.priority).map((p) => ({ ...p, apiKey: p.apiKey ? 'set' : null, row: providers.find((r) => r.id === p.id)! })),
  };
}
