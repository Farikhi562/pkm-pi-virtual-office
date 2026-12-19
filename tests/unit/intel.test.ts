import { describe, expect, it } from 'vitest';
import { buildContext, criticalChain, findCycle, milestoneRisk, sectionCoverage, taskRisk, validateRefs } from '@/lib/intel/risk';
import { segmentsFromText } from '@/lib/evidence/extract';

const T = (id: number, x: any = {}) => ({ id, title: 't' + id, status: 'pending', priority: 'medium', dueDate: null, ownerMemberId: 'dian', dependsOn: [], milestoneId: null, blocker: null, ...x });
const today = '2027-01-10';

describe('deadline risk rules', () => {
  it('grades overdue, near-due, blocked and done tasks deterministically', () => {
    const tasks = [T(1, { dueDate: '2027-01-08' }), T(2, { dueDate: '2027-01-02' }), T(3, { dueDate: '2027-01-11' }), T(4, { dueDate: '2027-01-12', priority: 'high' }), T(5, { status: 'blocked', blocker: 'no data', dueDate: '2027-01-12' }), T(6, { status: 'done', dueDate: '2026-12-01' }), T(7, { dueDate: '2027-02-01', status: 'in_progress' })];
    const c = buildContext(tasks, [], [], today);
    const lvl = (id: number) => taskRisk(tasks.find((t) => t.id === id)!, c).level;
    expect([lvl(1), lvl(2), lvl(3), lvl(4), lvl(5), lvl(6), lvl(7)]).toEqual(['high', 'critical', 'high', 'high', 'critical', 'none', 'none']);
  });
  it('flags dependency, approval, ownership and milestone problems with reasons', () => {
    const tasks = [T(1, { dueDate: '2027-01-20', dependsOn: [2] }), T(2, { dueDate: '2027-01-25' }), T(3, { ownerMemberId: null, dueDate: '2027-02-01' }), T(4, { dueDate: '2027-01-30', milestoneId: 1 })];
    const c = buildContext(tasks, [{ id: 1, title: 'Submit proposal', dueDate: '2027-01-15', status: 'planned' }], [{ taskId: 3, id: 9 }], today);
    const r1 = taskRisk(tasks[0], c); expect(r1.level).toBe('high'); expect(r1.reasons.join()).toContain('TASK-002');
    const r3 = taskRisk(tasks[2], c); expect(r3.level).toBe('moderate'); expect(r3.reasons.join()).toMatch(/approval #9.*no owner|no owner.*approval #9|approval #9/);
    const r4 = taskRisk(tasks[3], c); expect(r4.level).toBe('high'); expect(r4.reasons.join()).toContain('after milestone');
    const m = milestoneRisk({ id: 1, title: 'Submit proposal', dueDate: '2027-01-15', status: 'planned' }, tasks.map((t) => taskRisk(t, c)), c);
    expect(m.level).toBe('high');
  });
  it('refuses circular dependencies and finds the critical chain', () => {
    const map = new Map([[1, { dependsOn: [2] }], [2, { dependsOn: [3] }], [3, { dependsOn: [] }]]);
    expect(findCycle(map, 3, [1])).toEqual([3, 1, 2, 3]);
    expect(findCycle(map, 3, [])).toBeNull();
    expect(criticalChain([T(1, { dependsOn: [2] }), T(2, { dependsOn: [3] }), T(3), T(4)] as any)).toEqual([3, 2, 1]);
  });
});

describe('evidence traceability', () => {
  it('counts a section as supported only with human-verified evidence', () => {
    const secs = [{ id: 1, code: '1.3' }, { id: 2, code: '1.2' }, { id: 3, code: '2.1' }];
    const links = [{ sectionId: 1, evidenceId: 10 }, { sectionId: 2, evidenceId: 11 }, { sectionId: 2, evidenceId: 12 }];
    const ev = [{ id: 10, status: 'verified', category: 'partner_interview' }, { id: 11, status: 'extracted', category: 'business_performance' }, { id: 12, status: 'rejected', category: 'partner_profile' }];
    const c = sectionCoverage(secs, links, ev);
    expect(c.map((x) => x.state)).toEqual(['supported', 'pending', 'missing']);
    expect(c[0].missingCategories).toEqual(['meeting_records']);
    expect(c[1].unverified).toBe(1);
  });
  it('validates AI citations against labels actually provided', () => {
    const allowed = new Set(['EV-001 p.1 ¶1', 'EV-001 p.2 ¶1']);
    expect(validateRefs(['EV-001 p.1 ¶1'], allowed)).toEqual({ refs: ['EV-001 p.1 ¶1'], valid: true });
    expect(validateRefs(['EV-001 p.9 ¶1'], allowed).valid).toBe(false);
    expect(validateRefs([], allowed).valid).toBe(false);
    expect(validateRefs('nonsense', allowed).valid).toBe(false);
  });
  it('splits notes into citable paragraphs', () => {
    const s = segmentsFromText('Omzet turun 30% sejak Juni.\n\nPemilik mencatat manual di buku.\n- Stok sering habis');
    expect(s.map((x) => x.ref)).toEqual(['¶1', '¶2', '¶3']);
    expect(s[1].text).toBe('Pemilik mencatat manual di buku.');
  });
});
