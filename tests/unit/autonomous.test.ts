import { describe, expect, it } from 'vitest';
import { preferenceForMember, shouldClaimAutonomousRun, tickLeaseIsActive, type AutonomousRunRecord } from '@/lib/autonomous/state';
import { shouldSendProactive } from '@/lib/autonomous/notify';
import { TOOLS } from '@/lib/exec/tools';

const record = (status: AutonomousRunRecord['status'], updatedAt: string, hash = 'same'): AutonomousRunRecord => ({ key: 'daily', hash, status, startedAt: updatedAt, updatedAt });

describe('autonomous agent controls', () => {
  it('allows a scheduled data snapshot once, then suppresses the duplicate run', () => {
    const now = Date.now();
    expect(shouldClaimAutonomousRun(undefined, 'hash-1', now)).toBe(true);
    expect(shouldClaimAutonomousRun(record('completed', new Date(now - 1000).toISOString()), 'same', now)).toBe(false);
    expect(shouldClaimAutonomousRun(record('waiting', new Date(now - 1000).toISOString()), 'same', now)).toBe(false);
  });

  it('rejects duplicate cron work while the existing database lease is active', () => {
    expect(tickLeaseIsActive({ id: 'first', expiresAt: 20_000 }, 10_000)).toBe(true);
    expect(tickLeaseIsActive({ id: 'stale', expiresAt: 9_999 }, 10_000)).toBe(false);
    expect(tickLeaseIsActive(null, 10_000)).toBe(false);
  });

  it('keeps provider failures from retrying forever by imposing a cooldown', () => {
    const now = Date.now();
    expect(shouldClaimAutonomousRun(record('failed', new Date(now - 1000).toISOString()), 'same', now, 60_000)).toBe(false);
    expect(shouldClaimAutonomousRun(record('failed', new Date(now - 120_000).toISOString()), 'same', now, 60_000)).toBe(true);
  });

  it('isolates notification settings by member and respects urgent-only / off preferences', () => {
    const state = { preferences: { zan: { frequency: 'off' as const, telegram: false }, cika: { frequency: 'urgent' as const, telegram: true } } };
    expect(preferenceForMember(state, 'zan')).toEqual({ frequency: 'off', telegram: false });
    expect(preferenceForMember(state, 'cika')).toEqual({ frequency: 'urgent', telegram: true });
    expect(preferenceForMember(state, 'unknown').frequency).toBe('daily');
    expect(shouldSendProactive('urgent', 'daily')).toBe(false);
    expect(shouldSendProactive('urgent', 'urgent')).toBe(true);
    expect(shouldSendProactive('off', 'urgent')).toBe(false);
  });

  it('creates social drafts without a publish tool or an automatic external send', () => {
    expect(TOOLS['social.draft'].description).toContain('Never publishes');
    expect(TOOLS['channel.send'].description).toContain('TEAM MEMBER');
    expect(TOOLS['channel.send'].description).toContain('Not for external contacts');
    expect(Object.keys(TOOLS).some((name) => /social\.publish/i.test(name))).toBe(false);
  });
});
