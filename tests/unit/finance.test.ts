import { describe, expect, it } from 'vitest';
import { runChecks, summarizeBudget, summarizeTransactions, DEFAULT_BUDGET_CONFIG } from '@/lib/finance/calc';

const cfg = DEFAULT_BUDGET_CONFIG.map((c) => ({ ...c, category: null }));
const item = (category: string, qty: number, unitPrice: number, source = 'belmawa', isSocialAds = false) => ({ category, name: `${category}-${unitPrice}`, qty, unitPrice, source, isSocialAds });

describe('finance calculations (deterministic)', () => {
  const items = [item('materials', 4, 900_000), item('rental_services', 1, 900_000), item('transport', 10, 150_000), item('admin', 1, 700_000), item('other', 1, 500_000, 'university', true), item('materials', 2, 500_000, 'university')];
  it('sums budget by category and source', () => {
    const s = summarizeBudget(items);
    expect(s.total).toBe(3_600_000 + 900_000 + 1_500_000 + 700_000 + 500_000 + 1_000_000);
    expect(s.bySource.belmawa).toBe(6_700_000);
    expect(s.bySource.university).toBe(1_500_000);
    expect(s.socialAds).toBe(500_000);
    expect(s.byCategory.materials).toBe(4_600_000);
    expect(s.operationalPct).toBeCloseTo(((8_200_000 - 700_000) / 8_200_000) * 100, 1);
  });
  it('passes the 2026 rules for a valid RAB', () => {
    const checks = runChecks(items, cfg);
    const failing = checks.filter((c) => !c.ok).map((c) => c.key);
    expect(failing).toEqual([]);
  });
  it('flags rule violations', () => {
    const bad = [item('materials', 1, 1_200_000), item('admin', 1, 3_000_000), item('rental_services', 1, 2_000_000), item('other', 1, 800_000, 'belmawa', true)];
    const failing = runChecks(bad, cfg).filter((c) => !c.ok).map((c) => c.key).sort();
    expect(failing).toEqual(['admin_max_pct', 'operational_min_pct', 'rental_max_pct', 'single_item_max', 'social_ads_max', 'university_required'].sort());
  });
  it('computes ledger totals and remaining budget', () => {
    const l = summarizeTransactions([{ kind: 'income', category: 'funding', amount: 6_000_000, source: 'belmawa' }, { kind: 'expense', category: 'materials', amount: 1_250_000, source: 'belmawa' }, { kind: 'expense', category: 'transport', amount: 250_000, source: 'belmawa' }], 8_000_000);
    expect(l).toMatchObject({ income: 6_000_000, expense: 1_500_000, balance: 4_500_000, remainingBudget: 6_500_000, spentPct: 18.75 });
  });
});
