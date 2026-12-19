import { describe, expect, it } from 'vitest';
import { planForStatus } from '@/lib/office/behavior';
import { workstation, PROJECT_WALL, MEETING_SEATS, roomAt } from '@/lib/office/layout';
import { todayISO } from '@/lib/util';

describe('office 2.0 behaviour', () => {
  it('briefing and next-action jobs send the agent to the project wall', () => {
    const c = planForStatus('coordinator', 'WORKING', 'BRIEFING')!;
    expect(c.target).toEqual(PROJECT_WALL.spots.coordinator);
    expect(c.activity).toBe('present');
    const p = planForStatus('product', 'WORKING', 'NEXT_ACTIONS')!;
    expect(p.target).toEqual(PROJECT_WALL.spots.product);
  });
  it('desk work walks round the desk through the approach points, inside the room', () => {
    const plan = planForStatus('finance', 'WORKING')!;
    const ws = workstation('finance');
    expect(plan.target).toEqual(ws.chair);
    expect(plan.via?.length).toBeGreaterThan(0);
    for (const v of plan.via!) expect(roomAt(v)?.id).toBe('finance');
  });
  it('meeting room has eight seats on both sides of the table', () => {
    expect(MEETING_SEATS).toHaveLength(8);
    expect(new Set(MEETING_SEATS.map((s) => s.face)).size).toBe(2);
  });
  it('today is computed in WIB, not UTC', () => {
    // 18:30 UTC on 19 Dec is already 20 Dec in Jakarta.
    expect(todayISO(new Date('2026-12-19T18:30:00Z'))).toBe('2026-12-20');
  });
});
