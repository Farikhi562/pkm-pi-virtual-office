import { describe, expect, it } from 'vitest';
import { extractActions, actionGuide } from '@/lib/agents/actions';
import { analyzeTasks } from '@/lib/agents/context';
import { can } from '@/lib/rbac';

const t = (id: number, extra: any) => ({ id, title: 't' + id, description: '', ownerMemberId: 'dian', assigneeAgentId: null, division: 'FINANCE', priority: 'medium', status: 'pending', blocker: null, dueDate: null, sectionId: null, dependsOn: [], createdBy: 'x', createdAt: new Date(), updatedAt: new Date(), ...extra });

describe('agent output handling', () => {
  it('separates the report from the proposed actions block', () => {
    const r = extractActions('Summary here.\n\n```json\n{"actions":[{"type":"create_task","title":"Call partner"}]}\n```');
    expect(r.report).toBe('Summary here.'); expect(r.actions).toHaveLength(1);
  });
  it('ignores invalid JSON without inventing actions', () => {
    const r = extractActions('Text\n```json\n{"actions": [ broken\n```');
    expect(r.actions).toEqual([]); expect(r.parseError).toBeTruthy();
  });
  it('only describes actions the agent is permitted to propose', () => {
    expect(actionGuide(['propose_expense'])).toContain('propose_expense');
    expect(actionGuide(['propose_expense'])).not.toContain('create_issue');
    expect(actionGuide([])).toMatch(/text only/);
  });
});

describe('deterministic task analysis', () => {
  it('finds overdue, blocked and deadline conflicts', () => {
    const a = analyzeTasks([t(1, { dueDate: '2027-01-01' }), t(2, { dueDate: '2027-01-02' }), t(3, { status: 'blocked', blocker: 'waiting partner' }), t(4, { dueDate: '2027-01-10', dependsOn: [5] }), t(5, { dueDate: '2027-01-20', ownerMemberId: 'fawwaz' })], '2027-01-05');
    expect(a.overdue.map((x) => x.id)).toEqual([1, 2]);
    expect(a.blocked.map((x) => x.id)).toEqual([3]);
    expect(a.conflicts.some((c) => c.includes('TASK-001') && c.includes('TASK-002'))).toBe(true);
    expect(a.conflicts.some((c) => c.includes('depends on TASK-005'))).toBe(true);
  });
});

describe('role-based access', () => {
  const lead = { id: 'fauzan', role: 'ADMIN', division: 'LEAD' }, fin = { id: 'dian', role: 'MEMBER', division: 'FINANCE' }, tech = { id: 'fawwaz', role: 'MEMBER', division: 'TECHNICAL' }, ops = { id: 'chantika', role: 'MEMBER', division: 'OPERATIONS' };
  it('enforces division permissions', () => {
    expect(can(lead, 'finance.write')).toBe(true);
    expect(can(fin, 'finance.write')).toBe(true);
    expect(can(tech, 'finance.write')).toBe(false);
    expect(can(ops, 'social.approve')).toBe(true);
    expect(can(fin, 'social.write')).toBe(false);
    expect(can(tech, 'agent.use.technical')).toBe(true);
    expect(can(tech, 'agent.use.finance')).toBe(false);
    expect(can(ops, 'team.manage')).toBe(false);
    expect(can(fin, 'approval.finance')).toBe(true);
    expect(can(tech, 'approval.finance')).toBe(false);
  });
});
