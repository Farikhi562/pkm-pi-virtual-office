import { describe, expect, it } from 'vitest';
import { findPath, workstation, roomAt, ROOMS } from '@/lib/office/layout';
import { chooseIdle, planForStatus, seededRng } from '@/lib/office/behavior';

describe('office navigation', () => {
  it('routes through doors to a workstation and ends exactly on the chair', () => {
    const from = workstation('finance').stand; const to = workstation('product').chair;
    const path = findPath(from, to);
    expect(path[path.length - 1]).toEqual(to);
    expect(path.some((p) => p[0] === ROOMS.find((r) => r.id === 'finance')!.door[0] && p[1] === ROOMS.find((r) => r.id === 'finance')!.door[1])).toBe(true);
    expect(path.some((p) => p[0] === ROOMS.find((r) => r.id === 'product')!.door[0])).toBe(true);
  });
  it('every workstation chair lies inside its own room', () => {
    for (const id of ['product', 'operations', 'finance', 'technical', 'coordinator']) expect(roomAt(workstation(id).chair)?.id).toBe(id);
  });
});

describe('character state machine', () => {
  it('maps real business status to the right place and animation', () => {
    expect(planForStatus('finance', 'WORKING')).toMatchObject({ activity: 'sit_work', target: workstation('finance').chair });
    expect(planForStatus('technical', 'RESEARCHING')?.activity).toBe('sit_research');
    expect(roomAt(planForStatus('product', 'MEETING')!.target)?.id).toBe('meeting');
    expect(planForStatus('product', 'WAITING_APPROVAL')?.activity).toBe('wait');
    expect(planForStatus('product', 'BLOCKED')?.activity).toBe('blocked');
    expect(planForStatus('product', 'COMPLETED')).toMatchObject({ activity: 'cheer', duration: 3 });
    expect(planForStatus('product', 'IDLE')).toBeNull();
  });
  it('idle routine never uses work animations and is reproducible', () => {
    const a = seededRng(7), b = seededRng(7);
    for (let i = 0; i < 50; i++) {
      const p = chooseIdle('operations', a), q = chooseIdle('operations', b);
      expect(p).toEqual(q);
      expect(['sit_work', 'sit_research', 'meet_sit', 'wait', 'blocked']).not.toContain(p.activity);
      expect(p.duration).toBeGreaterThanOrEqual(6); expect(p.duration).toBeLessThanOrEqual(16);
    }
  });
});
