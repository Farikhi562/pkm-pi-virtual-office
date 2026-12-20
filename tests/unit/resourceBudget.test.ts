import { describe, expect, it } from 'vitest';
import { assessReservation, budgetUtilization, DEFAULT_RESOURCE_LIMITS, normalizeUsage, priorityAllowed, resourceWindowKeys, shouldAnalyzeCheckpoint } from '@/lib/llm/resourceBudget';

function usageAt(dayCalls: number, now = new Date('2026-12-21T05:00:00.000Z')) {
  const keys = resourceWindowKeys(now);
  return {
    day: { key: keys.day, calls: dayCalls, inputTokens: 0, outputTokens: 0 },
    week: { key: keys.week, calls: 0, inputTokens: 0, outputTokens: 0 },
    month: { key: keys.month, calls: 0, inputTokens: 0, outputTokens: 0 },
  };
}

describe('resource budget policy', () => {
  it('keeps database-only checkpoint checks silent when data has not changed', () => {
    expect(shouldAnalyzeCheckpoint('same-snapshot', 'same-snapshot')).toBe(false);
    expect(shouldAnalyzeCheckpoint('old-snapshot', 'new-snapshot')).toBe(true);
  });

  it('applies 50%, 75%, 90% and 100% thresholds', () => {
    const limits = { ...DEFAULT_RESOURCE_LIMITS, dailyCalls: 100, weeklyCalls: 1000, monthlyCalls: 5000 };
    const statuses = [49, 50, 75, 90, 100].map((calls) => budgetUtilization(limits, usageAt(calls)).status);
    const thresholds = [49, 50, 75, 90, 100].map((calls) => budgetUtilization(limits, usageAt(calls)).threshold);
    expect(statuses).toEqual(['normal', 'low', 'critical', 'critical', 'exhausted']);
    expect(thresholds).toEqual([0, 50, 75, 90, 100]);
  });

  it('hard-stops a reservation that would exceed daily, weekly, or monthly caps', () => {
    const limits = { ...DEFAULT_RESOURCE_LIMITS, dailyCalls: 1, weeklyCalls: 5, monthlyCalls: 10 };
    expect(assessReservation(limits, usageAt(0), 'user_request', 10, 10).allowed).toBe(true);
    const denied = assessReservation(limits, usageAt(1), 'user_request', 10, 10);
    expect(denied.allowed).toBe(false);
    expect(denied.hardExceeded).toBe(true);
  });

  it('preserves higher priority work as the budget falls and stops creative work at 50%', () => {
    expect(priorityAllowed(49, 'creative')).toBe(true);
    expect(priorityAllowed(50, 'creative')).toBe(false);
    expect(priorityAllowed(50, 'project_analysis')).toBe(true);
    expect(priorityAllowed(75, 'deadline')).toBe(true);
    expect(priorityAllowed(90, 'deadline')).toBe(true);
    expect(priorityAllowed(90, 'project_analysis')).toBe(false);
    expect(priorityAllowed(100, 'security')).toBe(false);
  });

  it('resets daily counters on Jakarta midnight and keeps the weekly period until Monday', () => {
    const monday = new Date('2026-12-20T18:00:00.000Z'); // Monday 01:00 WIB
    const tuesday = new Date('2026-12-21T18:00:00.000Z'); // Tuesday 01:00 WIB
    const before = resourceWindowKeys(monday); const after = resourceWindowKeys(tuesday);
    const usage = usageAt(7, monday);
    const rolled = normalizeUsage(usage, tuesday);
    expect(after.day).not.toBe(before.day);
    expect(after.week).toBe(before.week);
    expect(rolled.day.calls).toBe(0);
    expect(rolled.week.calls).toBe(0); // fixture's week counter begins empty and retains its same key
  });
});
