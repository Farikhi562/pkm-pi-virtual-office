/**
 * Excel engine: read, analyse, build and verify workbooks with deterministic code (exceljs).
 * Formulas are written together with their computed result, and verifyWorkbook() re-opens the file and
 * re-evaluates every formula it understands, so a report can say "formulas checked" truthfully.
 * Limits: .xls (legacy) is not read; native Excel charts are not generated (exceljs cannot) — data bars are used instead.
 */

export type Cell = string | number | boolean | null;
export interface SheetData { name: string; headerRow: number; headers: string[]; rows: Cell[][]; formulas: number; rowCount: number; truncated: boolean }
export interface WorkbookData { sheets: SheetData[] }

const MAX_ROWS = 5000;

async function exceljs() { return (await import('exceljs')).default; }

function plain(v: any): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('result' in v) return plain(v.result);
    if ('richText' in v) return v.richText.map((r: any) => r.text).join('');
    if ('text' in v) return String(v.text);
    if ('error' in v) return `#${v.error}`;
  }
  return String(v);
}

export function parseCsv(text: string): Cell[][] {
  const first = text.split('\n')[0] ?? '';
  const delim = (first.match(/;/g) ?? []).length > (first.match(/,/g) ?? []).length ? ';' : first.includes('\t') ? '\t' : ',';
  const rows: Cell[][] = []; let row: Cell[] = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; continue; }
    if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c ?? '').trim() !== '')).map((r) => r.map(coerce));
}
function coerce(c: Cell): Cell {
  if (typeof c !== 'string') return c;
  const t = c.trim(); if (t === '') return null;
  const n = toNumber(t);
  return n !== null && /^[-+(]?\s*(Rp\.?\s*)?[\d.,]+\)?%?$/i.test(t) ? n : t;
}
/** Indonesian and international number formats: "Rp 1.500.000", "1,500,000.50", "12,5". */
export function toNumber(v: Cell): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.trim().replace(/^Rp\.?\s*/i, '').replace(/\s/g, '');
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-'); s = s.replace(/[()\-+]/g, '');
  const pct = s.endsWith('%'); if (pct) s = s.slice(0, -1);
  if (!/^[\d.,]+$/.test(s)) return null;
  const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
  if (lastDot > -1 && lastComma > -1) s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (lastComma > -1) s = /,\d{3}$/.test(s) && (s.match(/,/g) ?? []).length >= 1 && s.length > 4 ? s.replace(/,/g, '') : s.replace(',', '.');
  else if ((s.match(/\./g) ?? []).length > 1 || /^\d{1,3}\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s); if (!Number.isFinite(n)) return null;
  return (neg ? -n : n) / (pct ? 100 : 1);
}

export async function readWorkbook(kind: 'xlsx' | 'csv', buf: Uint8Array): Promise<WorkbookData> {
  if (kind === 'csv') {
    const rows = parseCsv(new TextDecoder().decode(buf));
    return { sheets: [{ name: 'CSV', headerRow: 1, headers: (rows[0] ?? []).map((h, i) => String(h ?? `Column ${i + 1}`)), rows: rows.slice(1, MAX_ROWS + 1), formulas: 0, rowCount: Math.max(0, rows.length - 1), truncated: rows.length - 1 > MAX_ROWS }] };
  }
  const Excel = await exceljs();
  const wb = new Excel.Workbook();
  await wb.xlsx.load(Buffer.from(buf) as any);
  const sheets: SheetData[] = [];
  wb.eachSheet((ws) => {
    const grid: Cell[][] = []; let formulas = 0;
    ws.eachRow({ includeEmpty: true }, (row, r) => {
      if (r > MAX_ROWS + 50) return;
      const vals: Cell[] = [];
      for (let c = 1; c <= Math.min(ws.columnCount || row.cellCount, 60); c++) {
        const cell = row.getCell(c);
        if (cell.formula || (cell.value && typeof cell.value === 'object' && 'formula' in (cell.value as any))) formulas++;
        vals.push(plain(cell.value));
      }
      grid[r - 1] = vals;
    });
    const filled = (r?: Cell[]) => (r ?? []).filter((c) => c !== null && String(c).trim() !== '').length;
    let h = grid.findIndex((r) => filled(r) >= 2);
    if (h < 0) h = 0;
    const width = Math.max(0, ...grid.map((r) => (r ?? []).reduce<number>((m, c, i) => (c !== null && String(c).trim() !== '' ? i + 1 : m), 0)));
    const headers = Array.from({ length: width }, (_, i) => String(grid[h]?.[i] ?? `Column ${i + 1}`).trim() || `Column ${i + 1}`);
    const body = grid.slice(h + 1).filter((r) => filled(r) > 0).map((r) => Array.from({ length: width }, (_, i) => r?.[i] ?? null));
    sheets.push({ name: ws.name, headerRow: h + 1, headers, rows: body.slice(0, MAX_ROWS), formulas, rowCount: body.length, truncated: body.length > MAX_ROWS });
  });
  return { sheets };
}

// ---------------- analysis ----------------
export interface ColumnStats { header: string; type: 'number' | 'date' | 'text' | 'mixed' | 'empty'; filled: number; missing: number; nonNumeric?: number; sum?: number; min?: number; max?: number; mean?: number; outliers?: { row: number; value: number }[] }
export interface SheetAnalysis { sheet: string; rows: number; columns: ColumnStats[]; duplicateRows: { row: number; duplicateOf: number }[]; warnings: string[] }

const isDate = (v: Cell) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$|^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(v);
export function analyzeSheet(s: SheetData): SheetAnalysis {
  const warnings: string[] = [];
  const columns: ColumnStats[] = s.headers.map((header, ci) => {
    const vals = s.rows.map((r) => r[ci]);
    const present = vals.filter((v) => v !== null && String(v).trim() !== '');
    const nums = present.map(toNumber); const numCount = nums.filter((n) => n !== null).length;
    const dateCount = present.filter(isDate).length;
    const type: ColumnStats['type'] = !present.length ? 'empty' : numCount / present.length >= 0.8 ? 'number' : dateCount / present.length >= 0.8 ? 'date' : numCount > 0 && numCount < present.length * 0.8 && numCount > present.length * 0.2 ? 'mixed' : 'text';
    const st: ColumnStats = { header, type, filled: present.length, missing: vals.length - present.length };
    if (type === 'number' || type === 'mixed') {
      const ns = nums.filter((n): n is number => n !== null);
      st.nonNumeric = present.length - ns.length;
      st.sum = round(ns.reduce((a, b) => a + b, 0)); st.min = Math.min(...ns); st.max = Math.max(...ns); st.mean = round(st.sum / Math.max(1, ns.length));
      const sorted = [...ns].sort((a, b) => a - b); const q = (p: number) => sorted[Math.floor((sorted.length - 1) * p)];
      const iqr = q(0.75) - q(0.25);
      if (sorted.length >= 8 && iqr > 0) {
        const lo = q(0.25) - 3 * iqr, hi = q(0.75) + 3 * iqr;
        st.outliers = vals.map((v, i) => ({ row: i + s.headerRow + 1, value: toNumber(v) })).filter((x): x is { row: number; value: number } => x.value !== null && (x.value < lo || x.value > hi)).slice(0, 20);
      }
      if (st.nonNumeric) warnings.push(`Column "${header}" has ${st.nonNumeric} non-numeric value(s) among numbers.`);
    }
    if (st.missing && type !== 'empty' && st.missing / Math.max(1, vals.length) > 0.05) warnings.push(`Column "${header}" is missing ${st.missing} value(s).`);
    return st;
  });
  const seen = new Map<string, number>(); const duplicateRows: SheetAnalysis['duplicateRows'] = [];
  s.rows.forEach((r, i) => { const k = JSON.stringify(r); const prev = seen.get(k); if (prev !== undefined) duplicateRows.push({ row: i + s.headerRow + 1, duplicateOf: prev + s.headerRow + 1 }); else seen.set(k, i); });
  if (duplicateRows.length) warnings.push(`${duplicateRows.length} duplicate row(s).`);
  if (s.truncated) warnings.push(`Only the first ${MAX_ROWS} rows were analysed.`);
  return { sheet: s.name, rows: s.rowCount, columns, duplicateRows: duplicateRows.slice(0, 50), warnings };
}
const round = (n: number) => Math.round(n * 100) / 100;

// ---------------- building ----------------
export type ColType = 'text' | 'number' | 'currency' | 'percent' | 'date';
export interface ColSpec { header: string; width?: number; type?: ColType }
/** A cell may be a value or a formula. Formula cells carry the value computed by the app ("result"). */
export type OutCell = Cell | { f: string; result: number | string };
export interface SheetSpec {
  name: string; title?: string; note?: string; columns: ColSpec[]; rows: OutCell[][];
  totals?: { label: string; sumCols: number[] }; dataBarCol?: number; highlight?: { col: number; above: number; color?: string }; validation?: { col: number; list: string[] };
}

const FMT: Record<ColType, string | undefined> = { text: undefined, number: '#,##0.##', currency: '"Rp" #,##0', percent: '0.0%', date: 'yyyy-mm-dd' };
export const colLetter = (n: number) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

/** Builds an .xlsx file. Returns the bytes and where the data rows of each sheet start (for cross-sheet formulas). */
export async function buildWorkbook(specs: SheetSpec[], meta: { creator?: string; title?: string } = {}): Promise<Uint8Array> {
  const Excel = await exceljs();
  const wb = new Excel.Workbook();
  wb.creator = meta.creator ?? 'PKM-PI Virtual Office'; wb.created = new Date(); wb.title = meta.title ?? '';
  wb.calcProperties.fullCalcOnLoad = true;   // Excel recalculates on open; cached results are still stored for other readers
  for (const s of specs) {
    const ws = wb.addWorksheet(s.name.slice(0, 31), { views: [{ state: 'frozen', ySplit: s.title ? 3 : 1 }] });
    let r = 1;
    if (s.title) {
      ws.getCell(1, 1).value = s.title; ws.getCell(1, 1).font = { bold: true, size: 14 };
      if (s.note) { ws.getCell(2, 1).value = s.note; ws.getCell(2, 1).font = { italic: true, color: { argb: 'FF6B7280' } }; }
      r = 3;
    }
    const headerRow = r;
    s.columns.forEach((c, i) => {
      const cell = ws.getCell(r, i + 1); cell.value = c.header;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } };
      cell.alignment = { vertical: 'middle', wrapText: true }; cell.border = { bottom: { style: 'thin' } };
      ws.getColumn(i + 1).width = c.width ?? Math.min(48, Math.max(10, c.header.length + 4));
      const f = FMT[c.type ?? 'text']; if (f) ws.getColumn(i + 1).numFmt = f;
    });
    for (const row of s.rows) {
      r++;
      row.forEach((v, i) => {
        const cell = ws.getCell(r, i + 1);
        if (v && typeof v === 'object' && 'f' in v) cell.value = { formula: v.f, result: v.result } as any;
        else cell.value = v as any;
      });
    }
    const first = headerRow + 1, last = r;
    if (s.totals && s.rows.length) {
      r++;
      ws.getCell(r, 1).value = s.totals.label; ws.getCell(r, 1).font = { bold: true };
      for (const c of s.totals.sumCols) {
        const L = colLetter(c + 1);
        const sum = s.rows.reduce((acc, row) => acc + (cellNumber(row[c]) ?? 0), 0);
        const cell = ws.getCell(r, c + 1); cell.value = { formula: `SUM(${L}${first}:${L}${last})`, result: sum } as any; cell.font = { bold: true };
        cell.border = { top: { style: 'thin' } };
      }
    }
    if (s.rows.length) ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: last, column: s.columns.length } };
    if (s.dataBarCol !== undefined && s.rows.length) {
      const L = colLetter(s.dataBarCol + 1);
      ws.addConditionalFormatting({ ref: `${L}${first}:${L}${last}`, rules: [{ type: 'dataBar', priority: 1, cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF5B8DEF' } } as any] });
    }
    if (s.highlight && s.rows.length) {
      const L = colLetter(s.highlight.col + 1);
      ws.addConditionalFormatting({ ref: `${L}${first}:${L}${last}`, rules: [{ type: 'cellIs', operator: 'greaterThan', priority: 2, formulae: [String(s.highlight.above)], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: s.highlight.color ?? 'FFFECACA' } }, font: { color: { argb: 'FF991B1B' }, bold: true } } } as any] });
    }
    if (s.validation && s.rows.length) {
      const L = colLetter(s.validation.col + 1);
      for (let rr = first; rr <= last; rr++) ws.getCell(`${L}${rr}`).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${s.validation.list.join(',')}"`] };
    }
  }
  return new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer);
}
const cellNumber = (v: OutCell): number | null => (v && typeof v === 'object' && 'f' in v ? (typeof v.result === 'number' ? v.result : null) : toNumber(v as Cell));

// ---------------- verification ----------------
export interface Verification { ok: boolean; sheets: string[]; formulas: number; checked: number; mismatches: { cell: string; formula: string; stored: any; computed: any }[]; unsupported: number; notes: string[] }

/** Re-opens the workbook and recomputes every formula built from SUM, SUMIF, IF, IFERROR, + - * / and cell references. */
export async function verifyWorkbook(buf: Uint8Array, expect: { sheets?: string[] } = {}): Promise<Verification> {
  const Excel = await exceljs();
  const wb = new Excel.Workbook();
  await wb.xlsx.load(Buffer.from(buf) as any);
  const names: string[] = []; wb.eachSheet((ws) => names.push(ws.name));
  const res: Verification = { ok: true, sheets: names, formulas: 0, checked: 0, mismatches: [], unsupported: 0, notes: [] };
  for (const s of expect.sheets ?? []) if (!names.includes(s)) { res.ok = false; res.notes.push(`Missing sheet "${s}".`); }
  const value = (sheet: string, ref: string, depth = 0): number | string | null => {
    const ws = wb.getWorksheet(sheet); if (!ws) throw new Error(`no sheet ${sheet}`);
    const c = ws.getCell(ref); const v: any = c.value;
    if (v && typeof v === 'object' && 'formula' in v) return depth > 20 ? (v.result ?? null) : evaluate(sheet, v.formula, depth + 1);
    const p = plain(v); return typeof p === 'boolean' ? (p ? 1 : 0) : p;
  };
  const evaluate = (sheet: string, f: string, depth: number) => new FormulaEval(f, sheet, value, depth).run();
  wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => {
    const v: any = cell.value;
    if (!(v && typeof v === 'object' && 'formula' in v)) return;
    res.formulas++;
    try {
      const computed = evaluate(ws.name, v.formula, 0);
      res.checked++;
      const stored = v.result ?? (computed === 0 ? 0 : v.result);   // the xlsx writer omits cached zero results
      const same = typeof computed === 'number' && typeof stored === 'number' ? Math.abs(computed - stored) < 0.01 : String(computed ?? '') === String(stored ?? '');
      if (!same) { res.ok = false; res.mismatches.push({ cell: `${ws.name}!${cell.address}`, formula: v.formula, stored, computed }); }
    } catch { res.unsupported++; }
  })));
  if (res.unsupported) res.notes.push(`${res.unsupported} formula(s) use functions the verifier does not evaluate; they were not checked.`);
  return res;
}

class FormulaEval {
  private i = 0; private t: string;
  constructor(f: string, private sheet: string, private get: (sheet: string, ref: string, depth: number) => any, private depth: number) { this.t = f.replace(/^=/, ''); }
  run(): any { const v = this.expr(); if (this.i < this.t.length) throw new Error('trailing'); return v; }
  private ws() { while (this.t[this.i] === ' ') this.i++; }
  private peek(s: string) { this.ws(); return this.t.startsWith(s, this.i); }
  private eat(s: string) { if (!this.peek(s)) throw new Error('expected ' + s); this.i += s.length; }
  private expr(): any { // comparison
    const a = this.sum();
    for (const op of ['<=', '>=', '<>', '=', '<', '>']) if (this.peek(op)) { this.i += op.length; const b = this.sum(); const x = num(a), y = num(b); return op === '=' ? +(a == b) : op === '<>' ? +(a != b) : op === '<' ? +(x < y) : op === '>' ? +(x > y) : op === '<=' ? +(x <= y) : +(x >= y); }
    return a;
  }
  private sum(): any { let a = this.term(); for (;;) { if (this.peek('+')) { this.i++; a = num(a) + num(this.term()); } else if (this.peek('-')) { this.i++; a = num(a) - num(this.term()); } else return a; } }
  private term(): any { let a = this.unary(); for (;;) { if (this.peek('*')) { this.i++; a = num(a) * num(this.unary()); } else if (this.peek('/')) { this.i++; const b = num(this.unary()); if (b === 0) throw new DivZero(); a = num(a) / b; } else return a; } }
  private unary(): any { if (this.peek('-')) { this.i++; return -num(this.unary()); } return this.atom(); }
  private atom(): any {
    this.ws();
    if (this.peek('(')) { this.i++; const v = this.expr(); this.eat(')'); return v; }
    if (this.peek('"')) { this.i++; const j = this.t.indexOf('"', this.i); const s = this.t.slice(this.i, j); this.i = j + 1; return s; }
    const m = /^([0-9]+(?:\.[0-9]+)?)/.exec(this.t.slice(this.i)); if (m) { this.i += m[1].length; return Number(m[1]); }
    const fn = /^([A-Z]+)\(/.exec(this.t.slice(this.i));
    if (fn) { this.i += fn[1].length + 1; return this.call(fn[1]); }
    const ref = this.ref(); if (!ref) throw new Error('bad token');
    if (ref.range) throw new Error('range outside function');
    return this.get(ref.sheet, ref.from, this.depth) ?? 0;
  }
  private ref(): { sheet: string; from: string; to?: string; range: boolean } | null {
    this.ws();
    const m = /^(?:'([^']+)'!|([A-Za-z0-9_]+)!)?\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?/.exec(this.t.slice(this.i));
    if (!m) return null; this.i += m[0].length;
    return { sheet: m[1] ?? m[2] ?? this.sheet, from: `${m[3]}${m[4]}`, to: m[5] ? `${m[5]}${m[6]}` : undefined, range: !!m[5] };
  }
  private rangeVals(): any[] {
    const r = this.ref(); if (!r) throw new Error('range expected');
    if (!r.to) return [this.get(r.sheet, r.from, this.depth)];
    const [c1, r1] = split(r.from), [c2, r2] = split(r.to); const out: any[] = [];
    for (let rr = r1; rr <= r2; rr++) for (let cc = c1; cc <= c2; cc++) out.push(this.get(r.sheet, `${colLetter(cc)}${rr}`, this.depth));
    return out;
  }
  private call(name: string): any {
    if (name === 'SUM') { let s = 0; do { this.ws(); const save = this.i; const r = this.ref(); if (r) { this.i = save; s += this.rangeVals().reduce((a, v) => a + (typeof v === 'number' ? v : 0), 0); } else s += num(this.expr()); } while (this.peek(',') && ++this.i); this.eat(')'); return s; }
    if (name === 'SUMIF') { const crit = this.rangeVals(); this.eat(','); const c = this.expr(); this.eat(','); const vals = this.rangeVals(); this.eat(')'); return crit.reduce((a, k, idx) => a + (String(k) === String(c) && typeof vals[idx] === 'number' ? vals[idx] : 0), 0); }
    if (name === 'IF') { const c = this.expr(); this.eat(','); const a = this.expr(); this.eat(','); const b = this.expr(); this.eat(')'); return num(c) ? a : b; }
    if (name === 'IFERROR') { const save = this.i; try { const v = this.expr(); this.eat(','); this.skipArg(); this.eat(')'); return v; } catch (e) { if (!(e instanceof DivZero)) throw e; this.i = save; this.skipArg(); this.eat(','); const b = this.expr(); this.eat(')'); return b; } }
    if (name === 'ROUND') { const v = num(this.expr()); this.eat(','); const d = num(this.expr()); this.eat(')'); const p = 10 ** d; return Math.round(v * p) / p; }
    throw new Error('unsupported ' + name);
  }
  private skipArg() { let depth = 0; while (this.i < this.t.length) { const c = this.t[this.i]; if (c === '"') { this.i = this.t.indexOf('"', this.i + 1) + 1; continue; } if (c === '(') depth++; if (c === ')') { if (!depth) return; depth--; } if (c === ',' && !depth) return; this.i++; } }
}
class DivZero extends Error {}
const num = (v: any) => (typeof v === 'number' ? v : toNumber(v) ?? 0);
const split = (ref: string): [number, number] => { const m = /^([A-Z]+)(\d+)$/.exec(ref)!; let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return [c, Number(m[2])]; };
