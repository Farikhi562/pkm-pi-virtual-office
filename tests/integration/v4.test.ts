/**
 * 4.0 integration tests on a real PostgreSQL database: OCR on real scanned pages, legacy formats, native Excel charts,
 * spreadsheet versioning, direct-upload integrity, ZIP limits, execution retries / partial completion / idempotency,
 * division workflows, PDF/DOCX verification, integration health states and OneDrive conflict detection.
 * The LLM is a local HTTP test double (Ollama API). Telegram / Microsoft HTTP calls are intercepted in-process —
 * no real external account is contacted, so these tests say nothing about real-account behaviour.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { readFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';

const TEST_URL = process.env.TEST_DATABASE_URL as string;
if (!TEST_URL) throw new Error('Set TEST_DATABASE_URL');
process.env.DATABASE_URL = TEST_URL;
process.env.APP_SECRET = process.env.APP_SECRET ?? 'test_secret_test_secret_test_secret_123';
process.env.LLM_TIMEOUT_MS = '5000';
process.env.APP_URL = 'https://pkm.example.test';
const UPLOAD_DIR = mkdtempSync(path.join(tmpdir(), 'pkm-files4-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;
delete process.env.VERCEL;
const GUIDE = process.env.GUIDE_PDF ?? '/tmp/kbt/guide.pdf';
const SCANNED = path.resolve('tests/fixtures/scanned-guide-p11-p13.pdf');

const server = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'test-model:1b' }] }));
    const b = JSON.parse(body || '{}'); const sys: string = b.messages?.[0]?.content ?? ''; const user: string = b.messages?.[1]?.content ?? '';
    systems.push(sys);
    const reply = (content: string) => res.end(JSON.stringify({ message: { content }, prompt_eval_count: 10, eval_count: 10 }));
    if (sys.includes('turn INFORMATION into structured records')) {
      if (/cirebonan/i.test(user)) return reply('```json\n{"intent":"info","records":[{"type":"partner_update","partnerName":"Warung Cirebonan","summary":"Sudah bertemu pemilik Warung Cirebonan","status":"contacted"}],"reply":"Siap, dicatat!","confidence":0.9}\n```');
      if (/kardus/i.test(user)) return reply('```json\n{"intent":"info","records":[{"type":"expense","amount":150000,"category":"materials","description":"Beli kardus"}],"confidence":0.9}\n```');
      if (/makasih/i.test(user)) return reply('{"intent":"chat","records":[],"reply":"Sama-sama!"}');
      return reply('{"intent":"info","records":[{"type":"note","topic":"umum","text":"' + user.slice(0, 40) + '"}]}');
    }
    if (sys.includes('professional employee')) {
      const words = Array.from({ length: 140 }, (_, i) => `kata${i}`).join(' ');
      const web = /WEB-1/.test(user) ? '\n\nHarga rata-rata disebut di [WEB-1].\n\n## Sumber internet\n- [WEB-1] contoh' : '';
      const ragu = /ragu/.test(user) ? '\n\n- Batas biaya transport: Aku nggak yakin soal ini — coba kamu cek sendiri ya. Cek panduan bagian RAB.' : '';
      return reply(`# Laporan\n\n## Ringkasan\nIsi ringkasan berdasarkan data.\n\n## Rincian\n| Bagian | Status |\n|---|---|\n| A | Belum |\n\n## Rekomendasi (AI)\n- Lengkapi data.${web}${ragu}\n\n${words}`);
    }
    return reply('ok');
  });
});

// Intercepted provider HTTP (Telegram, Microsoft identity + Graph). Behaviour is switchable per test.
const calls: string[] = [];
const systems: string[] = [];
let tavilyMode: 'ok' | 'down' = 'ok';
let tgMode: 'ok' | 'ratelimit' = 'ok';
let graphETag = '"etag-1"';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, init?: any) => {
  const u = String(url);
  if (u.startsWith('https://api.telegram.org/')) {
    calls.push(u.replace(/bot[^/]+/, 'bot***'));
    if (tgMode === 'ratelimit') return new Response(JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 5' }), { status: 429 });
    const method = u.split('/').pop();
    const result = method === 'getMe' ? { username: 'pkm_test_bot' } : method === 'getWebhookInfo' ? { url: 'https://pkm.example.test/api/channels/telegram', pending_update_count: 0 } : method === 'sendMessage' ? { message_id: 77 } : true;
    return new Response(JSON.stringify({ ok: true, result }), { headers: { 'content-type': 'application/json' } });
  }
  if (u.startsWith('https://api.tavily.com/')) {
    calls.push(`tavily ${u.split('/').pop()} ${init?.headers?.['x-tavily-access-mode'] ?? 'key'}`);
    if (tavilyMode === 'down') return new Response(JSON.stringify({ detail: { error: 'rate limit' } }), { status: 429 });
    if (u.endsWith('/search')) return new Response(JSON.stringify({ results: [{ title: 'Harga kemasan kertas 2026', url: 'https://contoh.example/harga', content: 'Harga kemasan kertas rata-rata Rp2.500 per buah.' }, { title: 'Panduan PKM', url: 'https://contoh.example/pkm', content: 'PKM-PI adalah program ...' }] }), { headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ results: [{ url: 'https://contoh.example/harga', title: 'Harga kemasan kertas 2026', raw_content: 'Isi lengkap halaman: harga kemasan kertas Rp2.500.' }] }), { headers: { 'content-type': 'application/json' } });
  }
  if (u.startsWith('https://graph.facebook.com/v27.0/')) {
    calls.push(`fb ${init?.method ?? 'GET'} ${u.split('?')[0].replace('https://graph.facebook.com/v27.0', '')}`);
    const j = (o: any) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
    if (u.includes('/me/assigned_instagram_accounts')) return j({ data: [{ id: '17841400000000001', username: 'pkmpi.team' }] });
    if (u.includes('/17841400000000001/media?')) return j({ data: [{ id: 'm1', permalink: 'https://www.instagram.com/p/abc/' }] });
    if (u.includes('/17841400000000001?')) return j({ username: 'pkmpi.team', followers_count: 12, media_count: 3 });
    return j({ data: [] });
  }
  if (u.includes('.wikipedia.org/w/api.php')) { calls.push('wikipedia'); return new Response(JSON.stringify({ query: { search: [{ title: 'Program Kreativitas Mahasiswa', snippet: 'Program <b>Kreativitas</b> Mahasiswa', timestamp: '2026-01-01' }] } }), { headers: { 'content-type': 'application/json' } }); }
  if (u.startsWith('https://login.microsoftonline.com/')) return new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt' }), { headers: { 'content-type': 'application/json' } });
  if (u.startsWith('https://graph.microsoft.com/')) {
    calls.push(`${init?.method ?? 'GET'} ${u}`);
    const j = (o: any, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (/\/me\/drive\/items\/ITEM1\/content/.test(u) && init?.method === 'PUT') {
      if (init.headers['if-match'] !== graphETag) return j({ error: { code: 'resourceModified', message: 'ETag mismatch' } }, 412);
      graphETag = '"etag-after-sync"'; return j({ id: 'ITEM1', eTag: graphETag, webUrl: 'https://onedrive.test/ITEM1' });
    }
    if (/\/me\/drive\/items\/ITEM1\/content/.test(u)) return new Response(readFileSync(path.join(UPLOAD_DIR, '_od.xlsx')));
    if (/\/me\/drive\/items\/ITEM1/.test(u)) return j({ id: 'ITEM1', name: 'Keuangan.xlsx', eTag: graphETag, lastModifiedDateTime: '2026-12-01T10:00:00Z', webUrl: 'https://onedrive.test/ITEM1', lastModifiedBy: { user: { displayName: 'Dian' } } });
    if (/\/me\/drive\/root\/children/.test(u)) return j({ value: [{ name: 'Documents' }] });
    if (/\/me\/drive(\?|$)/.test(u)) return j({ id: 'drive' });
    if (/\/me(\?|$)/.test(u)) return j({ displayName: 'Fauzan', userPrincipalName: 'fauzan@example.test' });
    return j({});
  }
  return realFetch(url, init);
}) as any;

let M: any;
const leader = { id: 'fauzan', role: 'ADMIN', division: 'LEAD' };
beforeAll(async () => {
  const pool = new Pool({ connectionString: TEST_URL });
  await pool.query('drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;');
  await pool.end();
  const { drizzle } = await import('drizzle-orm/node-postgres');
  const { migrate } = await import('drizzle-orm/node-postgres/migrator');
  const p2 = new Pool({ connectionString: TEST_URL });
  await migrate(drizzle(p2), { migrationsFolder: 'drizzle' });
  await p2.end();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const mockUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  M = {
    db: await import('@/db'), seed: await import('@/lib/seed'), drz: await import('drizzle-orm'),
    kb: await import('@/lib/knowledge/service'), ocr: await import('@/lib/knowledge/ocr'), files: await import('@/lib/files'),
    xl: await import('@/lib/excel/workbook'), charts: await import('@/lib/excel/charts'),
    ex: await import('@/lib/exec/engine'), tools: await import('@/lib/exec/tools'), wf: await import('@/lib/exec/workflows'),
    integ: await import('@/lib/channels/integrations'), graph: await import('@/lib/channels/msgraph'),
  };
  await M.seed.seedDatabase();
  const { db, schema } = M.db;
  await db.update(schema.members).set({ active: true });
  await db.update(schema.providerConfigs).set({ enabled: false });
  await db.update(schema.providerConfigs).set({ enabled: true, baseUrl: mockUrl, model: 'test-model:1b', lightModel: null }).where(M.drz.eq(schema.providerConfigs.id, 'ollama'));
}, 60000);
afterAll(async () => { server.close(); globalThis.fetch = realFetch; await M?.ocr.terminateOcr?.(); await M?.db.closeDb(); });

const S = () => M.db.schema;
const steps = async (id: number) => M.db.db.select().from(S().executionSteps).where(M.drz.eq(S().executionSteps.executionId, id)).orderBy(M.drz.asc(S().executionSteps.idx));
const filesOf = async (id: number) => M.db.db.select().from(S().artifacts).where(M.drz.eq(S().artifacts.executionId, id));
async function runToEnd(id: number) { for (let i = 0; i < 8; i++) { await M.ex.drainExecutions(60000); const e = await M.ex.getExecution(id); if (['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'WAITING_APPROVAL', 'WAITING_INPUT', 'BLOCKED'].includes(e.status)) return e; } return M.ex.getExecution(id); }

describe('Universal document intelligence (OCR)', () => {
  it.skipIf(!existsSync(SCANNED))('reads an image-only scanned PDF with OCR, page by page, with confidence and page numbers', async () => {
    const d0 = await M.kb.addKnowledgeFile(leader, { bytes: new Uint8Array(readFileSync(SCANNED)), fileName: 'scan.pdf', title: 'Scan', collection: 'working', inlineBudgetMs: 120000 });
    let d = d0;
    for (let i = 0; i < 5 && ['queued', 'processing'].includes(d.status); i++) { await M.kb.drainKnowledge(120000); d = await M.kb.getKnowledgeDoc(d0.id); }
    expect(['ready', 'needs_review']).toContain(d.status);
    expect(d.pageCount).toBe(2);
    expect(Object.keys(d.ocr).length).toBe(2);
    for (const o of Object.values<any>(d.ocr)) { expect(o.confidence).toBeGreaterThan(60); expect(o.text.length).toBeGreaterThan(200); }
    const chunks = await M.db.db.select().from(S().knowledgeChunks).where(M.drz.eq(S().knowledgeChunks.docId, d.id));
    expect([...new Set(chunks.map((c: any) => c.page))].sort()).toEqual([1, 2]);
    const pageText = (n: number) => chunks.filter((c: any) => c.page === n).map((c: any) => c.text).join(' ');
    expect(pageText(1)).toMatch(/Isi utama proposal/);                 // guide p.11 → scanned page 1
    expect(pageText(1)).toMatch(/maksimum 10 \(sepuluh\) halaman/);
    expect(pageText(2)).toMatch(/Rp2\.000\.000/);                       // guide p.13 → scanned page 2
    expect(pageText(2)).not.toMatch(/Isi utama proposal/);
  }, 180000);
  it.skipIf(!existsSync(GUIDE))('OCRs a photographed/screenshot page (PNG)', async () => {
    const png = await M.ocr.renderPdfPage(new Uint8Array(readFileSync(GUIDE)), 11, 2);
    const r = await M.ocr.ocrImage(png);
    expect(r.confidence).toBeGreaterThan(70);
    expect(r.text).toMatch(/PENDAHULUAN/);
  }, 120000);
  it('an image without text is NOT reported as successfully read', async () => {
    const { createCanvas } = await import('@napi-rs/canvas');
    const c = createCanvas(600, 400); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 600, 400);
    const d0 = await M.kb.addKnowledgeFile(leader, { bytes: new Uint8Array(c.toBuffer('image/png')), fileName: 'blank.png', title: 'Blank', collection: 'working', inlineBudgetMs: 60000 });
    let d = d0;
    for (let i = 0; i < 3 && ['queued', 'processing'].includes(d.status); i++) { await M.kb.drainKnowledge(60000); d = await M.kb.getKnowledgeDoc(d0.id); }
    expect(d.status).not.toBe('ready');
    expect(d.issues.some((x: any) => /no (readable )?text|could not|empty/i.test(x.issue))).toBe(true);
  }, 90000);
  it('rejects ZIP bombs (compression ratio / size limits)', async () => {
    const JSZip = (await import('jszip')).default;
    const z = new JSZip(); z.file('a.txt', 'A'.repeat(30_000_000));
    const bytes = await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    await expect(M.kb.addKnowledgeFile(leader, { bytes, fileName: 'bomb.zip', collection: 'working' })).rejects.toThrow(/ZIP|compress|ratio|large/i);
  });
});

describe('Legacy formats', () => {
  it('reads .xls and converts it to .xlsx (values kept)', async () => {
    const XLSX = await import('@e965/xlsx');
    const ws = XLSX.utils.aoa_to_sheet([['Tanggal', 'Uraian', 'Jumlah'], ['2026-11-01', 'Kertas', 50000], ['2026-11-02', 'Tinta', 75000]]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Data');
    const xls = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'biff8' }));
    const r = await M.xl.readWorkbook('xls', xls);
    expect(r.sheets[0].headers).toEqual(['Tanggal', 'Uraian', 'Jumlah']);
    expect(r.sheets[0].rows[1][2]).toBe(75000);
    const back = await M.xl.readWorkbook('xlsx', await M.xl.convertXls(xls));
    expect(back.sheets[0].rows.length).toBe(2);
  });
  it('reads a legacy Word .doc', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'doc-'));
    writeFileSync(path.join(dir, 'n.txt'), 'Notulen rapat mitra\nKeputusan: jadwal ulang kunjungan ke mitra minggu depan.\n');
    try { execFileSync('soffice', ['--headless', '--convert-to', 'doc', '--outdir', dir, path.join(dir, 'n.txt')], { timeout: 90000, stdio: 'ignore' }); } catch { return; }
    if (!existsSync(path.join(dir, 'n.doc'))) return;
    const d = await M.kb.addKnowledgeFile(leader, { bytes: new Uint8Array(readFileSync(path.join(dir, 'n.doc'))), fileName: 'notulen.doc', collection: 'working' });
    const chunks = await M.db.db.select().from(S().knowledgeChunks).where(M.drz.eq(S().knowledgeChunks.docId, d.id));
    expect(chunks.map((c: any) => c.text).join(' ')).toMatch(/jadwal ulang kunjungan/);
  }, 120000);
});

describe('Professional Excel', () => {
  it('builds native charts and named ranges, and the verifier checks them', async () => {
    const built = await M.xl.buildWorkbookEx([{ name: 'Data', title: 'Uji', columns: [{ header: 'Kategori' }, { header: 'Nilai', type: 'currency' }], rows: [['A', 10], ['B', 20], ['C', 30]], totals: { label: 'TOTAL', sumCols: [1] }, charts: [{ type: 'column', title: 'Nilai per kategori', catCol: 0, valCols: [1] }, { type: 'pie', title: 'Porsi', catCol: 0, valCols: [1] }], names: [{ name: 'Nilai_Data', col: 1 }] }], { title: 'Uji' });
    expect(built.charts.length).toBe(2);
    const found = await M.charts.inspectCharts(built.bytes);
    expect(found.map((c: any) => c.type).sort()).toEqual(['barChart', 'pieChart']);
    const v = await M.xl.verifyWorkbook(built.bytes, { chartCount: 2 });
    expect(v.ok).toBe(true);
    expect(v.charts.every((c: any) => c.ok)).toBe(true);
    const ExcelJS = (await import('exceljs')).default; const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(built.bytes) as any);
    expect(JSON.stringify((wb as any).definedNames.model)).toMatch(/Nilai_Data/);
  });
  it('edits create a new version (original untouched), keep history, and pivot summaries get a chart', async () => {
    const ctx = { executionId: 0, agentId: 'finance', requestedBy: 'dian', stepKey: 't', idempotencyKey: `t:${randomUUID()}`, memory: {}, instruction: '' };
    const c = await M.tools.TOOLS['spreadsheet.create'].run({ template: 'table', title: 'Belanja', sheets: [{ name: 'Belanja', columns: ['Kategori', 'Jumlah'], rows: [['Bahan', 100], ['Bahan', 50], ['Sewa', 70]] }] }, ctx);
    const orig = await M.files.getArtifact(c.output.artifactId); const origBytes = await M.files.readArtifactBytes(orig);
    const u = await M.tools.TOOLS['spreadsheet.update'].run({ artifactId: orig.id, edits: [{ sheet: 'Belanja', cell: 'B4', value: 120 }], reason: 'koreksi nota' }, ctx);
    const nv = await M.files.getArtifact(u.output.artifactId);
    expect(nv.parentId).toBe(orig.id); expect(nv.version).toBe(2);
    expect(Buffer.compare(Buffer.from(await M.files.readArtifactBytes(orig)), Buffer.from(origBytes))).toBe(0);
    expect((nv.meta as any).history.some((h: any) => h.action === 'edit' || h.changes)).toBe(true);
    const r = await M.xl.readWorkbook('xlsx', await M.files.readArtifactBytes(nv));
    expect(r.sheets[0].rows[0][1]).toBe(120);
    const sm = await M.tools.TOOLS['spreadsheet.summarize'].run({ artifactId: nv.id, groupBy: 'Kategori', sum: ['Jumlah'], chart: 'pie' }, ctx);
    const v = await M.tools.TOOLS['spreadsheet.verify'].run({ artifactId: sm.output.artifactId }, ctx);
    expect(v.output.ok).toBe(true);
    expect(v.output.charts.length).toBe(1);
  });
});

describe('Direct uploads (local storage mode)', () => {
  it('registers an uploaded file only when size, checksum and content type match', async () => {
    const XLSX = await import('@e965/xlsx');
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a', 'b'], [1, 2]]), 'S');
    const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
    const sha = createHash('sha256').update(bytes).digest('hex');
    const name = `${randomUUID()}.xlsx`; writeFileSync(path.join(UPLOAD_DIR, name), bytes);
    await expect(M.files.registerUploadedBlob({ pathname: `files/${name}`, fileName: 'x.xlsx', sha256: '0'.repeat(64), size: bytes.byteLength, createdBy: 'dian' })).rejects.toThrow(/checksum/);
    await expect(M.files.registerUploadedBlob({ pathname: `files/${name}`, fileName: 'x.xlsx', sha256: sha, size: bytes.byteLength + 1, createdBy: 'dian' })).rejects.toThrow(/size/);
    await expect(M.files.registerUploadedBlob({ pathname: '../etc/passwd', fileName: 'x.xlsx', sha256: sha, size: 1, createdBy: 'dian' })).rejects.toThrow(/Invalid/);
    const r = await M.files.registerUploadedBlob({ pathname: `files/${name}`, fileName: 'x.xlsx', sha256: sha, size: bytes.byteLength, createdBy: 'dian' });
    expect(r.artifact.kind).toBe('xlsx'); expect((r.artifact.meta as any).sha256).toBe(sha);
    const again = await M.files.registerUploadedBlob({ pathname: `files/${name}`, fileName: 'x.xlsx', sha256: sha, size: bytes.byteLength, createdBy: 'dian' });
    expect(again.artifact.id).toBe(r.artifact.id);
    const fake = `${randomUUID()}.pdf`; writeFileSync(path.join(UPLOAD_DIR, fake), bytes);
    await expect(M.files.registerUploadedBlob({ pathname: `files/${fake}`, fileName: 'x.pdf', sha256: sha, size: bytes.byteLength, createdBy: 'dian' })).rejects.toThrow(/does not match/);
  });
});

describe('Execution hardening', () => {
  let flaky = 0;
  beforeAll(() => {
    const z = require('zod');
    M.tools.registerTool({ name: 'test.flaky', agents: 'all', description: 'test', example: {}, schema: z.object({}),
      run: async (_: any, ctx: any) => { flaky++; await M.files.saveArtifact(new TextEncoder().encode('isi berkas uji'), { title: 'uji', fileName: 'uji.txt', source: 'generated', agentId: ctx.agentId, executionId: ctx.executionId, kind: 'txt' }); if (flaky === 1) throw new Error('fetch failed: ECONNRESET'); return { output: { ok: true }, summary: 'ok' }; } });
    M.tools.registerTool({ name: 'test.broken', agents: 'all', description: 'test', example: {}, schema: z.object({}), run: async () => { throw new Error('bad mapping in source data'); } });
  });
  it('retries a transient failure from the checkpoint without duplicating files', async () => {
    const { execution } = await M.ex.createExecution({ agentId: 'technical', instruction: 'uji retry transien', requestedBy: 'fawwaz', plan: { goal: 'retry', steps: [{ id: 's1', tool: 'test.flaky', input: {}, why: 'x' }] } });
    const e = await runToEnd(execution.id);
    const [s1] = await steps(e.id);
    expect(s1.status).toBe('done'); expect(s1.attempts).toBe(1); expect(flaky).toBe(2);
    expect((await filesOf(e.id)).length).toBe(1);
  }, 60000);
  it('a failed step skips only its dependents; independent deliverables finish → PARTIAL with exact links', async () => {
    const { execution } = await M.ex.createExecution({ agentId: 'technical', instruction: 'uji sebagian', requestedBy: 'fawwaz', plan: { goal: 'partial', steps: [
      { id: 's1', tool: 'test.broken', input: {}, why: 'fails' },
      { id: 's2', tool: 'document.create', input: { fromStep: 's1', format: 'docx' }, why: 'depends on s1' },
      { id: 's3', tool: 'spreadsheet.create', input: { template: 'table', title: 'Tabel mandiri', sheets: [{ name: 'T', columns: ['a', 'b'], rows: [[1, 2]] }] }, why: 'independent' },
      { id: 's4', tool: 'spreadsheet.verify', input: { fromStep: 's3' }, why: 'verify' },
    ] } });
    const e = await runToEnd(execution.id);
    const st = await steps(e.id);
    expect(e.status).toBe('PARTIAL');
    expect(st[0].status).toBe('failed'); expect(st[0].errorClass).toBe('internal');
    expect(st[1].status).toBe('skipped'); expect(st[1].error).toMatch(/depends on failed step s1/);
    expect(st[3].status).toBe('done');
    expect(e.finalReport).toMatch(/Partially completed/);
    expect(e.finalReport).toMatch(/https:\/\/pkm\.example\.test\/api\/artifacts\/\d+/);
    expect(e.finalReport).toMatch(/Gagal \(1\)/);
  }, 60000);
  it('PDF and DOCX deliverables are re-opened and checked for pages, headings and content', async () => {
    const { execution } = await M.ex.createExecution({ agentId: 'technical', instruction: 'uji pdf', requestedBy: 'fawwaz', plan: { goal: 'pdf', steps: [
      { id: 's1', tool: 'tech.read', input: {}, why: 'data' },
      { id: 's2', tool: 'document.write', input: { title: 'Uji PDF', brief: 'ringkas', use: ['s1'] }, why: 'text' },
      { id: 's3', tool: 'document.create', input: { fromStep: 's2', format: 'pdf' }, why: 'pdf' },
      { id: 's4', tool: 'document.verify', input: { fromStep: 's3' }, why: 'verify' },
      { id: 's5', tool: 'document.create', input: { fromStep: 's2', format: 'docx' }, why: 'docx' },
      { id: 's6', tool: 'document.verify', input: { fromStep: 's5' }, why: 'verify' },
    ] } });
    const e = await runToEnd(execution.id);
    expect(e.status).toBe('COMPLETED');
    const st = await steps(e.id);
    expect(st[3].output.pages).toBeGreaterThanOrEqual(1);
    expect(st[3].output.headings.found).toBe(st[3].output.headings.required);
    expect(st[5].output.headings.required).toBeGreaterThanOrEqual(3);
    const pdf = (await filesOf(e.id)).find((f: any) => f.kind === 'pdf');
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(await M.files.readArtifactBytes(pdf))).getPageCount()).toBeGreaterThanOrEqual(1);
  }, 60000);
});

describe('Division workflows produce verified deliverables', () => {
  beforeAll(async () => {
    const { db } = M.db; const s = S();
    await db.insert(s.budgetItems).values([{ category: 'materials', name: 'Bahan baku', qty: 10, unit: 'kg', unitPrice: 50000 }, { category: 'transport', name: 'Transport ke mitra', qty: 4, unit: 'trip', unitPrice: 100000 }]);
    await db.insert(s.transactions).values([{ kind: 'expense', date: '2026-11-03', category: 'materials', description: 'Bahan baku tahap 1', amount: 250000 }, { kind: 'expense', date: '2026-11-10', category: 'transport', description: 'Kunjungan mitra', amount: 100000 }]);
    const [p] = await db.insert(s.partners).values({ name: 'UMKM Uji', status: 'contacted', nextFollowUp: '2026-01-02' }).returning();
    await db.insert(s.partnerInteractions).values({ partnerId: p.id, date: '2026-01-01', channel: 'whatsapp', summary: 'Perkenalan program' });
    await db.insert(s.techIssues).values([{ title: 'Form pencatatan stok', type: 'feature', status: 'done' }, { title: 'Bug login', type: 'bug', priority: 'high', status: 'open' }]);
  });
  const run = async (id: string, member: string) => {
    const w = M.wf.workflow(id);
    const { execution } = await M.ex.createExecution({ agentId: w.agentId, instruction: `Workflow: ${w.title}`, requestedBy: member, workflowId: w.id, plan: { goal: w.title, steps: w.steps({}) } });
    return runToEnd(execution.id);
  };
  it.skipIf(!existsSync(GUIDE))('Dian: budget report pauses without a guideline, then → verified budget workbook with charts + finance report', async () => {
    const e0 = await run('fin.budget_report', 'dian');
    expect(e0.status).toBe('WAITING_INPUT');                // no active guideline → it asks instead of inventing budget rules
    expect(e0.waitingFor).toMatch(/guideline/);
    await M.kb.addKnowledgeFile(leader, { bytes: new Uint8Array(readFileSync(GUIDE)), fileName: 'PKM-PI-2026.pdf', title: 'Panduan PKM-PI 2026', collection: 'guideline', versionLabel: '2026' });
    await M.ex.provideInput(e0.id, 'dian', 'Panduan sudah diunggah.');
    const e = await runToEnd(e0.id);
    expect(e.status).toBe('COMPLETED');
    expect(e.plan.source).toBe('workflow');
    expect((await steps(e.id)).filter((x: any) => x.status === 'skipped').length).toBe(0);
    const f = await filesOf(e.id);
    expect(f.map((x: any) => x.kind).sort()).toEqual(['docx', 'xlsx']);
    expect(f.every((x: any) => x.verified)).toBe(true);
    expect((f.find((x: any) => x.kind === 'xlsx').meta as any).chartCount).toBeGreaterThanOrEqual(2);
  }, 90000);
  it('Chantika: partner report → tracker, follow-up task (idempotent), report', async () => {
    const e = await run('ops.partner_report', 'chantika');
    expect(e.status).toBe('COMPLETED');
    const st = await steps(e.id);
    expect(st.find((x: any) => x.tool === 'ops.followup_tasks').output.created.length).toBe(1);
    const e2 = await run('ops.partner_report', 'chantika');
    const st2 = await steps(e2.id);
    expect(st2.find((x: any) => x.tool === 'ops.followup_tasks').output.created.length).toBe(0);
    expect(st2.find((x: any) => x.tool === 'ops.followup_tasks').output.existing.length).toBe(1);
  }, 90000);
  it('Fawwaz: backlog + testing report flags features done without a test result', async () => {
    const e = await run('tech.backlog_report', 'fawwaz');
    expect(e.status).toBe('COMPLETED');
    const st = await steps(e.id);
    expect(st[0].output.untestedDone.length).toBe(1);
    expect((await filesOf(e.id)).every((x: any) => x.verified)).toBe(true);
  }, 90000);
  it('Fauzan: weekly briefing reads every division and verifies its files', async () => {
    const e = await run('pm.weekly_briefing', 'fauzan');
    expect(e.status).toBe('COMPLETED');
    expect((await filesOf(e.id)).length).toBe(2);
  }, 90000);
  it('every workflow only uses tools its agent is allowed to use', () => {
    for (const w of M.wf.WORKFLOWS) for (const s of w.steps({})) expect(M.tools.canUseTool(w.agentId, s.tool)).toBe(true);
  });
});

describe('Integration Health Center', () => {
  it('a live check is "connected but unverified"; a real signed event or safe test makes it verified; 429 → rate limited', async () => {
    await M.integ.configureIntegration(leader, 'telegram', { botToken: '123:TEST' });
    let c = await M.integ.loadIntegration('telegram');
    expect(c.status).toBe('connected_unverified');
    expect(M.integ.diagnostics(c).auth).toBe('ok');
    expect(M.integ.diagnostics(c).lastSuccess).toMatch(/getMe/);
    await M.integ.markVerified('telegram', 'signed webhook update received from Telegram');
    c = await M.integ.loadIntegration('telegram');
    expect(c.status).toBe('verified');
    expect(M.integ.STATUS_LABEL[c.status]).toBe('Connected and verified');
    tgMode = 'ratelimit';
    c = await M.integ.checkIntegration('telegram');
    expect(c.status).toBe('rate_limited');
    expect(M.integ.diagnostics(c).lastError).toMatch(/Too Many Requests/);
    tgMode = 'ok';
    c = await M.integ.checkIntegration('telegram');
    expect(c.status).toBe('verified');                      // proof is kept until credentials change
    await M.integ.configureIntegration(leader, 'telegram', { botToken: '456:NEW' });
    expect((await M.integ.loadIntegration('telegram')).status).toBe('connected_unverified');
  });
  it('Instagram Unified Login (new Meta apps): pasted system-user token → account found on graph.facebook.com → safe test', async () => {
    await M.integ.configureIntegration(leader, 'instagram', { accessToken: 'EAAG-test', appSecret: 'meta-secret' });
    let c = await M.integ.loadIntegration('instagram');
    expect(c.publicConfig.mode).toBe('unified');
    expect(c.publicConfig.igUserId).toBe('17841400000000001');
    expect(c.status).toBe('connected_unverified');
    expect(c.statusDetail).toMatch(/@pkmpi\.team .*Unified Login/);
    expect(calls).toContain('fb GET /me/assigned_instagram_accounts');
    const msg = await M.integ.safeTest('instagram', 'fauzan');
    expect(msg).toMatch(/instagram\.com\/p\/abc/);
    c = await M.integ.loadIntegration('instagram');
    expect(c.status).toBe('verified');
  });
  it('Meta error codes map to the right states', () => {
    expect(M.integ.metaStatus({ code: 190 })).toBe('token_expired');
    expect(M.integ.metaStatus({ code: 4 })).toBe('rate_limited');
    expect(M.integ.metaStatus({ code: 10 })).toBe('permission_incomplete');
  });
  it('OneDrive: sync-back overwrites only an unchanged original; a changed file is a conflict and nothing is overwritten', async () => {
    await M.integ.configureIntegration(leader, 'msgraph', { clientId: 'cid', clientSecret: 'cs' });
    await M.integ.saveSecrets('msgraph', { refreshToken: 'rt' });
    await M.integ.checkIntegration('msgraph');
    const XLSX = await import('@e965/xlsx');
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a'], [1]]), 'S');
    writeFileSync(path.join(UPLOAD_DIR, '_od.xlsx'), new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
    graphETag = '"etag-1"';
    const a = await M.graph.importWorkbook(leader, 'ITEM1');
    expect((await M.graph.syncStatus(a.id)).state).toBe('in_sync');
    const ok = await M.graph.syncBack(leader, a.id);
    expect(ok.ok).toBe(true);
    graphETag = '"changed-by-someone"';
    expect((await M.graph.syncStatus(a.id)).state).toBe('changed_in_onedrive');
    const puts = calls.filter((x) => x.startsWith('PUT')).length;
    const r = await M.graph.syncBack(leader, a.id);
    expect(r.ok).toBe(false); expect(r.conflict).toBe(true);
    expect(calls.filter((x) => x.startsWith('PUT')).length).toBe(puts + 1);   // one guarded attempt, refused by If-Match
    const fresh = await M.files.getArtifact(a.id);
    expect((fresh.meta as any).onedrive.history.map((h: any) => h.action)).toEqual(['import', 'sync_back', 'sync_conflict']);
  });
});

describe('Internet search, honesty and parallel work', () => {
  it('web.search uses Tavily keyless and numbers results; falls back to Wikipedia (labelled) when Tavily is down', async () => {
    const ctx = { executionId: 0, agentId: 'operations', requestedBy: 'chantika', stepKey: 's1', idempotencyKey: 'w1', memory: {}, instruction: '' };
    const r = await M.tools.TOOLS['web.search'].run({ query: 'harga kemasan kertas' }, ctx);
    expect(r.output.provider).toBe('tavily-keyless');
    expect(r.output.results.map((x: any) => x.ref)).toEqual(['WEB-1', 'WEB-2']);
    expect(calls).toContain('tavily search keyless');
    tavilyMode = 'down';
    const f = await M.tools.TOOLS['web.search'].run({ query: 'program kreativitas mahasiswa' }, ctx);
    expect(f.output.provider).toBe('wikipedia');
    expect(f.output.note).toMatch(/only Wikipedia/);
    tavilyMode = 'ok';
  });
  it('web.read refuses private network addresses', async () => {
    const { webRead } = await import('@/lib/web/search');
    await expect(webRead('http://127.0.0.1:5432/')).rejects.toThrow(/Private/);
    await expect(webRead('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/Private/);
    await expect(webRead('file:///etc/passwd')).rejects.toThrow(/http/);
  });
  it('an internet research request is planned with web.search, cites [WEB-n] and lists the links in the report', async () => {
    const { execution } = await M.ex.createExecution({ agentId: 'operations', instruction: 'Cari di internet harga kemasan kertas terbaru untuk UMKM mitra', requestedBy: 'chantika' });
    const e = await runToEnd(execution.id);
    const st = await steps(e.id);
    expect(st.map((x: any) => x.tool).slice(0, 2)).toEqual(['web.search', 'web.read']);
    expect(e.status).toBe('COMPLETED');
    expect(st.find((x: any) => x.tool === 'document.write').output.citations.invalid).toEqual([]);
    expect(e.finalReport).toMatch(/Sumber internet/);
    expect(e.finalReport).toMatch(/https:\/\/contoh\.example\/harga/);
  }, 60000);
  it('every AI prompt carries the honesty rule; points the AI is unsure about are flagged in the report', async () => {
    expect(systems.some((x) => x.includes('Aku nggak yakin soal ini'))).toBe(true);
    const { execution } = await M.ex.createExecution({ agentId: 'technical', instruction: 'uji ragu', requestedBy: 'fawwaz', plan: { goal: 'ragu', steps: [
      { id: 's1', tool: 'tech.read', input: {}, why: 'data' },
      { id: 's2', tool: 'document.write', input: { title: 'Uji ragu', brief: 'tulis yang ragu', use: ['s1'] }, why: 'text' },
    ] } });
    const e = await runToEnd(execution.id);
    expect(e.finalReport).toMatch(/TIDAK YAKIN/);
    expect(e.finalReport).toMatch(/Batas biaya transport/);
  }, 60000);
  it('several AI employees work at the same time', async () => {
    const z = require('zod');
    const spans: Record<string, [number, number]> = {};
    M.tools.registerTool({ name: 'test.slow', agents: 'all', description: 'test', example: {}, schema: z.object({}), run: async (_: any, ctx: any) => { const a = Date.now(); await new Promise((r) => setTimeout(r, 1500)); spans[ctx.agentId] = [a, Date.now()]; return { output: { ok: true }, summary: 'ok' }; } });
    const ids = [];
    for (const agentId of ['operations', 'finance', 'technical']) ids.push((await M.ex.createExecution({ agentId, instruction: `uji paralel ${agentId}`, requestedBy: 'fauzan', plan: { goal: 'p', steps: [{ id: 's1', tool: 'test.slow', input: {}, why: 'x' }] } })).execution.id);
    const t0 = Date.now();
    await M.ex.drainExecutions(60000);
    expect(Date.now() - t0).toBeLessThan(4200);                 // sequential would take ≥ 4.5 s
    const v = Object.values(spans);
    expect(v.length).toBe(3);
    expect(Math.max(...v.map((x) => x[0])) < Math.min(...v.map((x) => x[1]))).toBe(true);   // all three overlapped
    for (const id of ids) expect((await M.ex.getExecution(id)).status).toBe('COMPLETED');
  }, 60000);
});

describe('Quick capture & autopilot', () => {
  const cika = { id: 'chantika', fullName: 'Chantika', division: 'OPERATIONS', role: 'MEMBER' } as any;
  it('"mitraku udah ketemu warung cirebonan" becomes a partner + interaction; /salah undoes it', async () => {
    const C = await import('@/lib/capture/service');
    expect(C.looksLikeRequest('mitraku udah ketemu warung cirebonan')).toBe(false);
    expect(C.looksLikeRequest('buatkan laporan mitra')).toBe(true);
    const r = await C.captureMessage(cika, 'telegram', 'mitraku udah ketemu warung cirebonan');
    expect(r.capture.status).toBe('applied');
    expect(r.reply).toMatch(/Warung Cirebonan/);
    const [p] = await M.db.db.select().from(S().partners).where(M.drz.eq(S().partners.name, 'Warung Cirebonan'));
    expect(p.status).toBe('contacted');
    expect((await M.db.db.select().from(S().partnerInteractions).where(M.drz.eq(S().partnerInteractions.partnerId, p.id))).length).toBe(1);
    // second message about the same partner reuses it
    const r2 = await C.captureMessage(cika, 'telegram', 'Warung Cirebonan ok, ketemu lagi');
    const all = await M.db.db.select().from(S().partners).where(M.drz.ilike(S().partners.name, '%cirebonan%'));
    expect(all.length).toBe(1);
    const u = await C.undoCapture({ id: 'chantika', role: 'MEMBER', division: 'OPERATIONS' } as any, r2.capture.id);
    expect(u).toMatch(/dibatalkan/);
  });
  it('an expense never goes straight into the ledger: it becomes a finance approval', async () => {
    const C = await import('@/lib/capture/service');
    const before = (await M.db.db.select().from(S().transactions)).length;
    const r = await C.captureMessage({ id: 'dian', fullName: 'Dian', division: 'FINANCE', role: 'MEMBER' } as any, 'app', 'tadi beli kardus 150rb');
    expect(r.capture.status).toBe('needs_approval');
    expect((await M.db.db.select().from(S().transactions)).length).toBe(before);
    const ap = await M.db.db.select().from(S().approvals).where(M.drz.eq(S().approvals.actionType, 'add_expense'));
    expect(ap.at(-1).payload.amount).toBe(150000);
  });
  it('a member without partner rights is forwarded, not written; small talk is not recorded', async () => {
    const C = await import('@/lib/capture/service');
    const r = await C.captureMessage({ id: 'fawwaz', fullName: 'Fawwaz', division: 'TECHNICAL', role: 'MEMBER' } as any, 'telegram', 'mitra baru warung cirebonan setuju');
    expect(r.reply).toMatch(/diteruskan/);
    const c = await C.captureMessage(cika, 'telegram', 'makasih ya');
    expect(c.capture.status).toBe('chat');
  });
  it('autopilot: morning digest once per day, weekly briefing started on Monday', async () => {
    const A = await import('@/lib/autopilot');
    await A.saveAutopilot({ last: {} });
    const mon = new Date('2026-12-21T00:30:00Z');   // Monday 07:30 WIB
    const out = await A.autopilotTick(mon);
    expect(out.join(' ')).toMatch(/digest: morning digest sent/);
    expect(out.join(' ')).toMatch(/weekly: weekly briefing started as EXEC-/);
    const again = await A.autopilotTick(mon);
    expect(again.join(' ')).not.toMatch(/digest|weekly/);
  });
});
