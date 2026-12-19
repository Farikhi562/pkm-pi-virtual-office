/** Deterministic finance calculations. The AI never computes these numbers; it only receives the results. */
export const CATEGORIES = ['materials', 'rental_services', 'transport', 'other', 'admin'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABEL: Record<string, string> = {
  materials: 'Bahan / Materials', rental_services: 'Sewa & Jasa', transport: 'Transportasi lokal', other: 'Lain-lain', admin: 'Administrasi',
};
export const SOURCES = ['belmawa', 'university', 'other'] as const;
export const SOURCE_LABEL: Record<string, string> = { belmawa: 'Belmawa', university: 'Perguruan Tinggi', other: 'Instansi lain' };

export interface BudgetItem { category: string; name: string; qty: number; unitPrice: number; source: string; isSocialAds: boolean }
export interface Txn { kind: 'income' | 'expense' | string; category: string; amount: number; source: string }
export interface ConfigRow { key: string; label: string; kind: string; value: number; category: string | null }
export interface Check { key: string; label: string; ok: boolean; actual: number; limit: number; unit: 'rp' | 'pct'; message: string }

export const lineTotal = (i: Pick<BudgetItem, 'qty' | 'unitPrice'>) => i.qty * i.unitPrice;
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 10000) / 100 : 0);

export function summarizeBudget(items: BudgetItem[]) {
  const byCategory: Record<string, number> = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  const bySource: Record<string, number> = Object.fromEntries(SOURCES.map((s) => [s, 0]));
  let total = 0, socialAds = 0;
  for (const i of items) {
    const t = lineTotal(i);
    total += t;
    byCategory[i.category] = (byCategory[i.category] ?? 0) + t;
    bySource[i.source] = (bySource[i.source] ?? 0) + t;
    if (i.isSocialAds) socialAds += t;
  }
  const operational = total - (byCategory.admin ?? 0);
  const categoryPct = Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, pct(v, total)]));
  return { total, byCategory, bySource, socialAds, operational, operationalPct: pct(operational, total), categoryPct };
}

export function summarizeTransactions(txns: Txn[], budgetTotal: number) {
  let income = 0, expense = 0;
  const expenseByCategory: Record<string, number> = {};
  for (const t of txns) {
    if (t.kind === 'income') income += t.amount;
    else { expense += t.amount; expenseByCategory[t.category] = (expenseByCategory[t.category] ?? 0) + t.amount; }
  }
  return { income, expense, balance: income - expense, remainingBudget: budgetTotal - expense, spentPct: pct(expense, budgetTotal), expenseByCategory };
}

export function runChecks(items: BudgetItem[], cfg: ConfigRow[]): Check[] {
  const s = summarizeBudget(items);
  const get = (k: string) => cfg.find((c) => c.key === k);
  const out: Check[] = [];
  const add = (key: string, actual: number, unit: 'rp' | 'pct', test: (lim: number) => boolean, msg: (lim: number) => string) => {
    const c = get(key); if (!c) return;
    const ok = test(c.value);
    out.push({ key, label: c.label, ok, actual, limit: c.value, unit, message: ok ? 'OK' : msg(c.value) });
  };
  add('belmawa_min', s.bySource.belmawa, 'rp', (l) => s.bySource.belmawa >= l, (l) => `Belmawa funding is below the minimum ${l}`);
  add('belmawa_max', s.bySource.belmawa, 'rp', (l) => s.bySource.belmawa <= l, (l) => `Belmawa funding exceeds the maximum ${l}`);
  add('university_required', s.bySource.university, 'rp', () => s.bySource.university > 0, () => 'University matching funds are mandatory but none are planned');
  add('university_max', s.bySource.university, 'rp', (l) => s.bySource.university <= l, (l) => `University funds exceed ${l}`);
  add('other_max', s.bySource.other, 'rp', (l) => s.bySource.other <= l, (l) => `Other funding exceeds ${l}`);
  add('operational_min_pct', s.operationalPct, 'pct', (l) => s.total === 0 || s.operationalPct >= l, (l) => `Operational spending is below ${l}%`);
  add('admin_max_pct', s.categoryPct.admin, 'pct', (l) => s.categoryPct.admin <= l, (l) => `Administration exceeds ${l}%`);
  for (const [key, cat] of [['materials_max_pct', 'materials'], ['rental_max_pct', 'rental_services'], ['transport_max_pct', 'transport'], ['other_exp_max_pct', 'other']] as const) {
    add(key, s.categoryPct[cat], 'pct', (l) => s.categoryPct[cat] <= l, (l) => `${CATEGORY_LABEL[cat]} exceeds ${l}%`);
  }
  add('social_ads_max', s.socialAds, 'rp', (l) => s.socialAds <= l, (l) => `Social media ads exceed ${l}`);
  const single = get('single_item_max');
  if (single) {
    const over = items.filter((i) => (i.category === 'materials' || i.category === 'rental_services') && i.unitPrice > single.value);
    out.push({ key: 'single_item_max', label: single.label, ok: over.length === 0, actual: over.length ? Math.max(...over.map((i) => i.unitPrice)) : 0, limit: single.value, unit: 'rp',
      message: over.length ? `Over the per-item limit: ${over.map((i) => i.name).join(', ')}` : 'OK' });
  }
  return out;
}

export const DEFAULT_BUDGET_CONFIG: Omit<ConfigRow, 'category'>[] & { note?: string }[] = [
  { key: 'belmawa_min', label: 'Dana Belmawa minimum', kind: 'min_amount', value: 6_000_000 },
  { key: 'belmawa_max', label: 'Dana Belmawa maksimum', kind: 'max_amount', value: 8_000_000 },
  { key: 'university_required', label: 'Dana Perguruan Tinggi wajib ada', kind: 'min_amount', value: 1 },
  { key: 'university_max', label: 'Dana Perguruan Tinggi maksimum', kind: 'max_amount', value: 2_000_000 },
  { key: 'other_max', label: 'Dana instansi lain maksimum', kind: 'max_amount', value: 1_000_000 },
  { key: 'operational_min_pct', label: 'Belanja operasional minimum', kind: 'min_pct', value: 80 },
  { key: 'admin_max_pct', label: 'Administrasi maksimum', kind: 'max_pct', value: 20 },
  { key: 'materials_max_pct', label: 'Bahan maksimum', kind: 'max_pct', value: 60 },
  { key: 'rental_max_pct', label: 'Sewa & jasa maksimum', kind: 'max_pct', value: 15 },
  { key: 'transport_max_pct', label: 'Transportasi lokal maksimum', kind: 'max_pct', value: 30 },
  { key: 'other_exp_max_pct', label: 'Lain-lain maksimum', kind: 'max_pct', value: 15 },
  { key: 'social_ads_max', label: 'Iklan media sosial maksimum', kind: 'max_amount', value: 500_000 },
  { key: 'single_item_max', label: 'Pembelian satuan alat/bahan maksimum', kind: 'max_amount', value: 1_000_000 },
];
