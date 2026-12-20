/**
 * Deterministic document ingestion for the PKM-PI Knowledge Base.
 * Produces pages (with the page number printed on the page when there is one), headings, rules
 * (requirements, limits, disqualifications, evaluation weights, dates) and review issues.
 * Nothing here uses an LLM: every rule is a sentence copied from the document with its page.
 */
import type { FileKind } from '@/lib/files';

export interface Page { page: number; printed: string | null; text: string; kind: 'text' | 'table' }
export interface Heading { title: string; page: number; printed: string | null }
export interface Rule { id: string; text: string; page: number; printed: string | null; section: string; kind: string }
export interface Issue { page: number | null; issue: string }
export interface Chunk { page: number; printed: string | null; section: string; kind: 'text' | 'table'; text: string }
export interface Ingested { pages: Page[]; headings: Heading[]; rules: Rule[]; chunks: Chunk[]; issues: Issue[]; blocking: boolean }

const MONTHS = 'Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember|January|February|March|May|June|July|August|October|December';
const DATE_RE = new RegExp(`\\b\\d{1,2}\\s+(${MONTHS})\\s+\\d{4}\\b`, 'i');
const RULE_RE = /\b(wajib|harus|maksimum|maksimal|minimal|minimum|tidak (?:boleh|diperkenankan|diperbolehkan)|dilarang|TIDAK LOLOS|paling lambat|batas waktu|dibatasi|must|shall|maximum|minimum|not allowed)\b/i;

// ---------------- page extraction per file type ----------------
export interface ImageJob { page: number; label: string; source: 'pdf-page' | 'image' | 'embedded'; bytes?: Uint8Array; pdfPage?: number }

/** Text-layer pages + the list of pages/images that need OCR (scanned pages, photos, images inside documents). */
export async function extractPages(kind: FileKind, buf: Uint8Array): Promise<{ pages: Page[]; issues: Issue[]; ocrJobs: ImageJob[] }> {
  const issues: Issue[] = [];
  const ocrJobs: ImageJob[] = [];
  switch (kind) {
    case 'pdf': {
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(buf));
      const { text } = await extractText(pdf, { mergePages: false });
      const pages: Page[] = [];
      for (let i = 0; i < (text as string[]).length; i++) {
        const t = (text as string[])[i];
        const lines = t.replace(/\r/g, '').split('\n');
        const first = lines[0]?.trim() ?? '';
        const printed = /^([0-9]{1,4}|[ivxlcdm]{1,6})$/i.test(first) ? first : null;
        let body = (printed ? lines.slice(1) : lines).join('\n').trim();
        let pkind: Page['kind'] = 'text';
        // Pages that look like tables are rebuilt from text positions so columns stay separated by " | ".
        if (/\bTabel\s+\d+\./.test(body) || /Kriteria\s+Bobot/.test(body) || /Jenis Pengeluaran/.test(body)) {
          const laid = await layoutPdfPage(pdf, i + 1).catch(() => null);
          if (laid && laid.split('\n').some((l) => l.includes(' | '))) { body = laid.replace(/^\s*(\d{1,4}|[ivxlcdm]{1,6})\s*\n/i, ''); pkind = 'table'; }
        }
        // No usable text layer → scanned/photographed page: OCR it.
        if (body.replace(/\s/g, '').length < 40) ocrJobs.push({ page: i + 1, label: `page ${i + 1}`, source: 'pdf-page', pdfPage: i + 1 });
        pages.push({ page: i + 1, printed, text: body, kind: pkind });
      }
      return { pages, issues, ocrJobs };
    }
    case 'png': case 'jpg': case 'webp':
      ocrJobs.push({ page: 1, label: 'image', source: 'image', bytes: buf });
      return { pages: [{ page: 1, printed: null, text: '', kind: 'text' }], issues, ocrJobs };
    case 'docx': {
      const mammoth = await import('mammoth');
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(buf) });
      const JSZip = (await import('jszip')).default;
      const zip = await JSZip.loadAsync(buf);
      const xml = (await zip.file('word/document.xml')?.async('string')) ?? '';
      const tables = (xml.match(/<w:tbl>/g) ?? []).length;
      if (tables) issues.push({ page: null, issue: `${tables} table(s) were extracted as plain text; column layout may be lost — compare with the original file.` });
      issues.push({ page: null, issue: 'Word files have no fixed pages: citations use "part" numbers of about 3,000 characters.' });
      const pages = splitParts(value);
      await embeddedImages(zip, /^word\/media\//, pages.length, ocrJobs);
      return { pages, issues, ocrJobs };
    }
    case 'pptx': {
      const JSZip = (await import('jszip')).default;
      const zip = await JSZip.loadAsync(buf);
      const slides = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort((a, b) => num(a) - num(b));
      const pages: Page[] = [];
      for (const f of slides) {
        const xml = await zip.file(f)!.async('string');
        const paras = xml.split('</a:p>').map((p) => [...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decodeXml(m[1])).join('')).filter(Boolean);
        pages.push({ page: num(f), printed: String(num(f)), text: paras.join('\n'), kind: 'text' });
      }
      await embeddedImages(zip, /^ppt\/media\//, pages.length, ocrJobs);
      return { pages, issues, ocrJobs };
    }
    case 'xlsx': case 'csv': case 'xls': {
      const { readWorkbook } = await import('@/lib/excel/workbook');
      const wb = await readWorkbook(kind, buf);
      if (kind === 'xls') issues.push({ page: null, issue: 'Legacy .xls read with a converter: values are kept, formatting is not. Check numbers against the original.' });
      return { pages: wb.sheets.map((s, i) => ({ page: i + 1, printed: s.name, kind: 'table' as const, text: [s.headers.join(' | '), ...s.rows.map((r) => r.map((c) => c ?? '').join(' | '))].join('\n') })), issues, ocrJobs };
    }
    case 'doc': {
      const WordExtractor = (await import('word-extractor')).default;
      const d = await new WordExtractor().extract(Buffer.from(buf));
      const text = [d.getBody(), d.getFootnotes?.(), d.getEndnotes?.()].filter(Boolean).join('\n\n');
      issues.push({ page: null, issue: 'Legacy .doc read as plain text (formatting, tables and images are not preserved). Citations use "part" numbers.' });
      if (text.replace(/\s/g, '').length < 40) issues.push({ page: null, issue: 'The .doc file contained almost no readable text.' });
      return { pages: splitParts(text), issues, ocrJobs };
    }
    case 'txt': case 'md': case 'json':
      return { pages: splitParts(new TextDecoder().decode(buf)), issues, ocrJobs };
    default:
      return { pages: [], issues: [{ page: null, issue: `Unsupported file type ${kind}.` }], ocrJobs };
  }
}
/** Images embedded in Word/PowerPoint files (diagrams, photographed documents) become extra OCR pages. */
async function embeddedImages(zip: any, re: RegExp, after: number, jobs: ImageJob[]) {
  const files = Object.keys(zip.files).filter((f) => re.test(f) && /\.(png|jpe?g|webp)$/i.test(f)).slice(0, 8);
  let n = after;
  for (const f of files) {
    const bytes: Uint8Array = await zip.file(f).async('uint8array');
    if (bytes.byteLength < 15_000) continue;   // logos and icons
    jobs.push({ page: ++n, label: `embedded image ${f.split('/').pop()}`, source: 'embedded', bytes });
  }
}

/** Rebuilds a PDF page from positioned text items: rows by y, cells separated by large x gaps. */
async function layoutPdfPage(pdf: any, n: number) {
  const page = await pdf.getPage(n);
  const content = await page.getTextContent();
  const items = (content.items as any[]).filter((it) => it.str?.trim()).map((it) => ({ s: it.str.trim(), x: it.transform[4], y: it.transform[5], w: it.width }));
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; cells: typeof items }[] = [];
  for (const it of items) { const r = rows.find((row) => Math.abs(row.y - it.y) < 3); if (r) r.cells.push(it); else rows.push({ y: it.y, cells: [it] }); }
  return rows.map((r) => {
    const c = r.cells.sort((a, b) => a.x - b.x); let line = c[0].s;
    for (let i = 1; i < c.length; i++) line += (c[i].x - (c[i - 1].x + c[i - 1].w) > 14 ? ' | ' : ' ') + c[i].s;
    return line;
  }).join('\n');
}

const num = (f: string) => Number(/(\d+)\.xml$/.exec(f)?.[1] ?? 0);
const decodeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function splitParts(text: string): Page[] {
  const parts: Page[] = []; let cur = ''; let n = 0;
  for (const para of text.replace(/\r/g, '').split(/\n{2,}/)) {
    if ((cur + '\n\n' + para).length > 3000 && cur) { parts.push({ page: ++n, printed: `part ${n}`, text: cur.trim(), kind: 'text' }); cur = ''; }
    cur += (cur ? '\n\n' : '') + para;
  }
  if (cur.trim()) parts.push({ page: ++n, printed: `part ${n}`, text: cur.trim(), kind: 'text' });
  return parts;
}

// ---------------- structure ----------------
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Table-of-contents titles ("Title ........ 12") help recognise headings in the body. */
function tocTitles(pages: Page[]): Set<string> {
  const out = new Set<string>();
  for (const p of pages.slice(0, 6)) for (const line of p.text.split('\n')) {
    const m = /^(.{3,90}?)\s*\.{4,}\s*[0-9ivxlcdm]+\s*$/i.exec(line.trim());
    if (m) out.add(norm(m[1]));
  }
  return out;
}
const HEADING_RE = [/^BAB\s+\d+\.?\s+\S/i, /^Lampiran\s+\d+\.\s+\S/, /^[A-H]\.\s+[A-Z][^.]{2,80}$/, /^\d+\.\d+\s+[A-Z][^.]{2,60}$/, /^(DAFTAR PUSTAKA|LAMPIRAN|DAFTAR ISI|RINGKASAN)$/];
function isTocPage(p: Page) { return p.text.split('\n').filter((l) => /\.{4,}\s*[0-9ivxlcdm]+\s*$/i.test(l.trim())).length >= 5; }

export function analyse(pages: Page[]): Omit<Ingested, 'issues' | 'blocking'> & { issues: Issue[] } {
  const toc = tocTitles(pages);
  const headings: Heading[] = []; const rules: Rule[] = []; const chunks: Chunk[] = []; const issues: Issue[] = [];
  let top = ''; let mid = ''; let sub = ''; let sub2 = '';
  const section = () => [top, mid, sub, sub2].filter(Boolean).join(' › ');
  const GENERIC = /^(DAFTAR ISI|DAFTAR TABEL|DAFTAR GAMBAR|DAFTAR LAMPIRAN|DAFTAR PUSTAKA|LAMPIRAN|RINGKASAN)$/;
  let inForms = false;
  let ruleN = 0;
  const seen = new Set<string>();
  for (const p of pages) {
    if (p.text.replace(/\s/g, '').length < 30) { issues.push({ page: p.page, issue: 'Page has little or no extractable text (it may be a scan or image) — check it manually.' }); continue; }
    if (isTocPage(p)) { chunks.push({ page: p.page, printed: p.printed, section: 'Daftar isi', kind: 'text', text: p.text.slice(0, 3000) }); continue; }
    if (/\bTabel\s+\d+\./.test(p.text) || /Kriteria\s+Bobot/.test(p.text) || /Jenis Pengeluaran/.test(p.text)) {
      issues.push({ page: p.page, issue: p.kind === 'table' ? 'Table rebuilt from text positions (cells separated by " | "); merged or multi-line cells may still be split — compare with the original.' : 'Page contains a table that was extracted as text; columns may be merged — compare with the original before relying on exact cell values.' });
    }
    // Logical lines: join wrapped lines, keep list items separate.
    const lines = p.text.split('\n').map((l) => l.trim()).filter(Boolean);
    const items: { text: string; section: string }[] = [];
    let buf = ''; let bufSection = section();
    const flush = () => { if (buf.trim()) items.push({ text: buf.trim(), section: bufSection }); buf = ''; bufSection = section(); };
    for (const line of lines) {
      const n = norm(line);
      const isHeading = (toc.has(n) && line.length < 90) || HEADING_RE.some((r) => r.test(line));
      if (isHeading) {
        flush();
        if (/^Tabel\s+\d+\./.test(line)) { headings.push({ title: line, page: p.page, printed: p.printed }); buf = line; bufSection = section(); continue; }   // captions don't change the hierarchy
        if (GENERIC.test(line) && line === lines[0]) { top = line; mid = ''; sub = ''; sub2 = ''; if (line === 'LAMPIRAN' && p.page > pages.length / 2) inForms = true; }
        else if (inForms && /^Lampiran\s+\d+/.test(line)) { mid = line; sub = ''; sub2 = ''; }
        else if (inForms && /^[A-H]\.\s/.test(line)) { sub = line; sub2 = ''; }
        else if (/^\d+\.\d+\s/.test(line)) sub2 = line;
        else if (/^BAB\s/i.test(line) || /^Lampiran\s+\d+/.test(line) || GENERIC.test(line)) { sub = line; sub2 = ''; }
        else if (/^[A-H]\.\s/.test(line)) { mid = line; sub = ''; sub2 = ''; }
        else { top = line; mid = ''; sub = ''; sub2 = ''; }
        headings.push({ title: line, page: p.page, printed: p.printed });
        bufSection = section();
        continue;
      }
      if (/^(\d+|[a-z])[.)]\s/.test(line) || /^[-•]\s/.test(line)) flush();
      buf += (buf ? ' ' : '') + line;
      if (p.kind === 'table' || (/[.:;]$/.test(line) && buf.length > 400)) flush();
    }
    flush();
    // Chunks for search (≈900 chars, each tagged with its section).
    let cur = ''; let curSec = items[0]?.section ?? section();
    for (const it of items) {
      if ((cur.length + it.text.length > 900 && cur) || it.section !== curSec) { if (cur) chunks.push({ page: p.page, printed: p.printed, section: curSec, kind: p.kind, text: cur }); cur = ''; curSec = it.section; }
      cur += (cur ? '\n' : '') + it.text;
    }
    if (cur) chunks.push({ page: p.page, printed: p.printed, section: curSec, kind: p.kind, text: cur });
    // Rules: sentences that state an obligation, limit, prohibition or date.
    for (const it of items) {
      for (const sentence of it.text.split(/(?<=[.;])\s+(?=[A-Z0-9])/)) {
        const s = sentence.trim();
        if (s.length < 20 || s.length > 700) continue;
        if (/Rujukan|Daftar Pustaka|DAFTAR PUSTAKA/i.test(it.section)) continue;          // citation examples, not rules
        if (inForms && !/TIDAK LOLOS/.test(s) && !/Lampiran 4/.test(it.section)) continue;  // blank forms at the end
        if (/\b\d{1,2}\s+\d{1,2}\b/.test(s) && !/Rp|%/.test(s)) continue;               // table-row residue
        const hasMoney = /Rp\s?[\d.]+/.test(s); const hasPct = /\d+\s?%/.test(s); const hasDate = DATE_RE.test(s);
        if (!RULE_RE.test(s) && !hasMoney && !hasPct && !hasDate) continue;
        const key = norm(s); if (seen.has(key)) continue; seen.add(key);
        rules.push({ id: `R${++ruleN}`, text: s, page: p.page, printed: p.printed, section: it.section, kind: ruleKind(s, it.section) });
      }
    }
    // Evaluation forms: "Kriteria … Bobot" tables become weighted criteria.
    const flat = p.text.replace(/[ \t]*\|[ \t]*/g, ' ');
    if (/Kriteria\s+Bobot/.test(flat)) {
      const after = flat.split(/Kriteria\s+Bobot[^\n]*\n/)[1] ?? '';
      let acc: string[] = [];
      for (const raw of after.split('\n')) {
        const line = raw.replace(/\s*\|\s*/g, ' ').trim(); if (!line) continue;
        if (/^Total\s+100/.test(line)) break;
        const m = /^(.*?)\s*(\d{1,2})$/.exec(line);
        if (m && Number(m[2]) <= 40 && (m[1] || acc.length)) {
          const name = [...acc, /^\d+$/.test(m[1].trim()) ? '' : m[1]].join(' ').replace(/^\d+\s+/, '').replace(/(^|\s)\d{1,2}\s+(?=[A-Z])/g, ' ').replace(/\s+/g, ' ').trim();
          if (name.length > 3) rules.push({ id: `R${++ruleN}`, text: `${(sub || mid || top).replace(/^Lampiran \d+\.\s*/, "")}: ${name} — bobot ${m[2]}`, page: p.page, printed: p.printed, section: section(), kind: 'evaluation' });
          acc = [];
        } else if (!/^\d+$/.test(line)) acc.push(line.replace(/:$/, ''));
      }
    }
  }
  return { pages, headings, rules, chunks, issues };
}

function ruleKind(s: string, sec: string) {
  if (/TIDAK LOLOS/i.test(s)) return 'disqualification';
  if (DATE_RE.test(s)) return 'deadline';
  if (/Rp\s?[\d.]|\d\s?%|biaya|anggaran|RAB|honorarium|dana pendamping|dana kegiatan|pengeluaran/i.test(s) && !/luaran|tagar|unggahan wajib/i.test(s)) return 'budget';
  if (/luaran|sosial media|unggahan|tagar|akun|logbook|laporan/i.test(s)) return 'output';
  if (/huruf|spasi|margin|Times New Roman|A4|halaman|penomoran|font/i.test(s)) return 'format';
  if (/mahasiswa aktif|peserta|anggota|ketua|gelar|PDDIKTI|angkatan|tim pengusul terdiri/i.test(s)) return 'eligibility';
  if (/luaran|sosial media|unggahan|akun|logbook|laporan/i.test(s)) return 'output';
  if (/BAB|Lampiran/i.test(sec)) return 'content';
  return 'requirement';
}

export type OcrMap = Record<string, { text: string; confidence: number; ms: number }>;
export const OCR_REVIEW_BELOW = 75;

/** Combines the text layer with OCR results (by page) and analyses the document. */
export function combine(ex: { pages: Page[]; issues: Issue[]; ocrJobs: ImageJob[] }, ocr: OcrMap): Ingested {
  const pages = [...ex.pages];
  const issues = [...ex.issues];
  for (const j of ex.ocrJobs) {
    const r = ocr[String(j.page)];
    if (!r) { issues.push({ page: j.page, issue: `OCR not done for ${j.label}.` }); continue; }
    const text = j.source === 'embedded' ? `[Teks dari gambar: ${j.label}]\n${r.text}` : r.text;
    const existing = pages.find((p) => p.page === j.page);
    if (existing) existing.text = text; else pages.push({ page: j.page, printed: null, text, kind: 'text' });
    if (!r.text.replace(/\s/g, '')) issues.push({ page: j.page, issue: `OCR found no text on ${j.label} — check the original.` });
    else if (r.confidence < OCR_REVIEW_BELOW) issues.push({ page: j.page, issue: `Machine-read (OCR) ${j.label} with low confidence ${r.confidence}% — verify against the original before relying on it.` });
    else issues.push({ page: j.page, issue: `Machine-read (OCR) ${j.label}, confidence ${r.confidence}%.` });
  }
  pages.sort((a, b) => a.page - b.page);
  const a = analyse(pages);
  const all = [...issues, ...a.issues.filter((i) => !(i.issue.startsWith('Page has little') && ocr[String(i.page)]?.text))];
  const unreadable = !pages.some((p) => p.text.trim()) || all.some((i) => i.issue.startsWith('Page has little') || i.issue.startsWith('OCR found no text') || i.issue.startsWith('OCR not done'));
  const weak = all.some((i) => /low confidence/.test(i.issue));
  const tables = all.some((i) => i.issue.includes('table'));
  return { ...a, issues: all, blocking: unreadable || weak || tables };
}

/** Synchronous convenience for callers that already have OCR results (tests, small files). */
export async function ingest(kind: FileKind, buf: Uint8Array, ocr: OcrMap = {}): Promise<Ingested> {
  return combine(await extractPages(kind, buf), ocr);
}

/** Rule-level comparison between two versions of a guideline. */
export function diffRules(oldRules: Rule[], newRules: Rule[]) {
  const tok = (s: string) => new Set(norm(s).split(' ').filter((w) => w.length > 2));
  const jac = (a: Set<string>, b: Set<string>) => { let i = 0; a.forEach((x) => { if (b.has(x)) i++; }); return i / Math.max(1, a.size + b.size - i); };
  const oldN = new Map(oldRules.map((r) => [norm(r.text), r])); const newN = new Map(newRules.map((r) => [norm(r.text), r]));
  const added: Rule[] = []; const removed: Rule[] = []; const changed: { from: Rule; to: Rule }[] = [];
  const usedOld = new Set<string>();
  for (const [k, r] of newN) {
    if (oldN.has(k)) { usedOld.add(k); continue; }
    const t = tok(r.text); let best: [string, Rule, number] | null = null;
    for (const [ok, o] of oldN) { if (usedOld.has(ok) || newN.has(ok)) continue; const j = jac(t, tok(o.text)); if (j > 0.55 && (!best || j > best[2])) best = [ok, o, j]; }
    if (best) { usedOld.add(best[0]); changed.push({ from: best[1], to: r }); } else added.push(r);
  }
  for (const [k, r] of oldN) if (!usedOld.has(k) && !newN.has(k)) removed.push(r);
  return { added, removed, changed, unchanged: newRules.length - added.length - changed.length };
}

export function toSearchQuery(q: string) {
  const STOP = new Set(['yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'dengan', 'pada', 'ini', 'itu', 'atau', 'dalam', 'the', 'of', 'and', 'apa', 'bagaimana', 'berapa', 'adalah', 'kita', 'kami', 'saja']);
  const terms = [...new Set(q.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)))].slice(0, 12);
  return terms.map((t) => `${t}:*`).join(' | ');
}
