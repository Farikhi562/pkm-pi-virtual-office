import { requireMember } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { financeSnapshot } from '@/lib/services/domains';
import { CATEGORIES, CATEGORY_LABEL, SOURCE_LABEL, SOURCES } from '@/lib/finance/calc';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Card, Empty, Field, PageHeader, Progress, Stat } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { addBudgetItemAction, addTransactionAction, deleteBudgetItemAction, deleteTransactionAction, updateBudgetConfigAction } from '../actions';
import { fmtDate, rupiah, todayISO } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function FinancePage() {
  const me = await requireMember();
  const f = await financeSnapshot();
  const w = can(me, 'finance.write');
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Keuangan" subtitle="RAB, realisasi pengeluaran, dan aturan anggaran. Semua total dan pengecekan aturan dihitung oleh aplikasi, bukan AI." />
      <PageIntro module="finance" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="RAB total" value={rupiah(f.budget.total)} hint={`${f.items.length} items`} />
        <Stat label="Expenses" value={rupiah(f.ledger.expense)} hint={<Progress value={f.ledger.spentPct} />} />
        <Stat label="Remaining budget" value={rupiah(f.ledger.remainingBudget)} />
        <Stat label="Income received" value={rupiah(f.ledger.income)} hint={`balance ${rupiah(f.ledger.balance)}`} />
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card title="Budget rule checks">
          {f.items.length === 0 && <p className="mb-2 text-xs text-white/45">Add RAB items to evaluate the rules.</p>}
          <table className="tbl"><thead><tr><th></th><th>Rule</th><th>Actual</th><th>Limit</th></tr></thead>
            <tbody>{f.checks.map((c) => <tr key={c.key}><td>{c.ok ? '✅' : '⚠️'}</td><td>{c.label}{!c.ok && <div className="text-xs text-amber-300">{c.message}</div>}</td><td>{c.unit === 'pct' ? `${c.actual}%` : rupiah(c.actual)}</td><td className="text-white/60">{c.unit === 'pct' ? `${c.limit}%` : c.key === 'university_required' ? 'required' : rupiah(c.limit)}</td></tr>)}</tbody></table>
        </Card>
        <Card title="By category">
          <table className="tbl"><thead><tr><th>Category</th><th>Budget</th><th>%</th><th>Spent</th></tr></thead>
            <tbody>{CATEGORIES.map((c) => <tr key={c}><td>{CATEGORY_LABEL[c]}</td><td>{rupiah(f.budget.byCategory[c])}</td><td>{f.budget.categoryPct[c]}%</td><td>{rupiah(f.ledger.expenseByCategory[c] ?? 0)}</td></tr>)}</tbody></table>
          <div className="mt-3 text-xs text-white/55">{SOURCES.map((s) => `${SOURCE_LABEL[s]}: ${rupiah(f.budget.bySource[s])}`).join(' · ')} · Operational {f.budget.operationalPct}% · Social ads {rupiah(f.budget.socialAds)}</div>
        </Card>
        <Card title="RAB (rencana anggaran)" className="scroll-mt-24 xl:col-span-2">
          <div id="rab" className="scroll-mt-24" />
          {f.items.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Category</th><th>Item</th><th>Qty</th><th>Unit price</th><th>Total</th><th>Source</th><th></th></tr></thead>
            <tbody>{f.items.map((i) => <tr key={i.id}><td>{CATEGORY_LABEL[i.category]}</td><td>{i.name}{i.isSocialAds && <span className="ml-1 text-xs text-violet-300">(ads)</span>}</td><td>{i.qty} {i.unit}</td><td>{rupiah(i.unitPrice)}</td><td>{rupiah(i.qty * i.unitPrice)}</td><td>{SOURCE_LABEL[i.source]}</td>
              <td>{w && <ActionForm action={deleteBudgetItemAction} confirm={`Hapus item RAB "${i.name}"?`}><input type="hidden" name="id" value={i.id} /><button className="text-xs text-rose-300">hapus</button></ActionForm>}</td></tr>)}</tbody></table></div> : <Empty title="Belum ada item RAB" action={w ? <a href="#rab" className="btn text-xs">Isi formulir di bawah</a> : undefined}>{w ? 'Tambahkan item anggaran lewat formulir di bawah tabel ini.' : 'Item RAB belum diisi. Minta anggota Keuangan atau ketua tim menambahkannya.'}</Empty>}
          {w && <ActionForm action={addBudgetItemAction} className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-7">
            <select className="input" name="category">{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select>
            <input className="input md:col-span-2" name="name" placeholder="Item name" required />
            <input className="input" name="qty" type="number" min={1} defaultValue={1} required />
            <input className="input" name="unitPrice" type="number" min={0} placeholder="Unit price (Rp)" required />
            <select className="input" name="source">{SOURCES.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}</select>
            <div className="flex items-center gap-2"><label className="text-xs text-white/60"><input type="checkbox" name="isSocialAds" /> ads</label><Submit>Add</Submit></div>
          </ActionForm>}
        </Card>
        <Card title="Pemasukan & pengeluaran" className="scroll-mt-24 xl:col-span-2">
          <div id="transaksi" className="scroll-mt-24" />
          {f.txns.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Description</th><th>Amount</th><th>Evidence</th><th></th></tr></thead>
            <tbody>{f.txns.map((t) => <tr key={t.id}><td>{fmtDate(t.date)}</td><td>{t.kind}</td><td>{CATEGORY_LABEL[t.category] ?? t.category}</td><td>{t.description}</td><td className={t.kind === 'income' ? 'text-emerald-300' : ''}>{rupiah(t.amount)}</td>
              <td>{t.evidencePath ? <a className="text-sky-300" href={`/api/files/${t.evidencePath}`} target="_blank">view</a> : '—'}</td>
              <td>{w && <ActionForm action={deleteTransactionAction} confirm="Hapus catatan keuangan ini? Tindakan ini tidak dapat dibatalkan."><input type="hidden" name="id" value={t.id} /><button className="text-xs text-rose-300">hapus</button></ActionForm>}</td></tr>)}</tbody></table></div> : <Empty title="Belum ada transaksi" action={w ? <a href="#transaksi" className="btn text-xs">Catat transaksi di bawah</a> : undefined}>{w ? 'Catat pemasukan atau pengeluaran lewat formulir di bawah tabel ini.' : 'Belum ada transaksi yang dicatat. Minta anggota Keuangan atau ketua tim mencatatnya.'}</Empty>}
          {w && <ActionForm action={addTransactionAction} className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-8">
            <select className="input" name="kind"><option value="expense">Expense</option><option value="income">Income</option></select>
            <input className="input" type="date" name="date" defaultValue={todayISO()} required />
            <select className="input" name="category">{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}<option value="funding">Funding (income)</option></select>
            <input className="input md:col-span-2" name="description" placeholder="Description" required />
            <input className="input" name="amount" type="number" min={1} placeholder="Amount (Rp)" required />
            <select className="input" name="source">{SOURCES.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}</select>
            <input className="input text-xs" type="file" name="evidence" accept="application/pdf,image/png,image/jpeg,image/webp" />
            <Submit className="md:col-span-8">Record transaction</Submit>
          </ActionForm>}
        </Card>
        <Card title="Pengaturan aturan anggaran" className="xl:col-span-2">
          <p className="mb-3 text-xs text-white/50">Seeded from the PKM 2026 guide. Verify against the guide for your program year before relying on them.</p>
          <ActionForm action={updateBudgetConfigAction} className="grid grid-cols-1 gap-2 md:grid-cols-3" resetOnSuccess={false}>
            {f.cfg.sort((a, b) => a.key.localeCompare(b.key)).map((c) => <Field key={c.key} label={`${c.label} (${c.kind.endsWith('pct') ? '%' : 'Rp'})`}><input className="input" name={`cfg_${c.key}`} defaultValue={c.value} disabled={!w} /></Field>)}
            {w && <Submit className="md:col-span-3">Save rules</Submit>}
          </ActionForm>
        </Card>
      </div>
    </div>
  );
}
