/**
 * 3.0 integration tests on a real PostgreSQL database with the REAL PKM-PI guideline PDF.
 * The LLM is a local HTTP test double speaking the Ollama API; Telegram/Meta HTTP calls are intercepted in-process.
 * These doubles exist only in tests — nothing here is used by the application, and no real external account is contacted.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';

const TEST_URL = process.env.TEST_DATABASE_URL as string;
if (!TEST_URL) throw new Error('Set TEST_DATABASE_URL');
process.env.DATABASE_URL = TEST_URL;
process.env.APP_SECRET = process.env.APP_SECRET ?? 'test_secret_test_secret_test_secret_123';
process.env.LLM_TIMEOUT_MS = '5000';
process.env.UPLOAD_DIR = mkdtempSync(path.join(tmpdir(), 'pkm-files-'));
delete process.env.VERCEL;
const GUIDE = process.env.GUIDE_PDF ?? '/tmp/kbt/guide.pdf';

let plannerMode: 'garbage' | 'plan' | 'import' = 'garbage';
let docMode: 'valid' | 'invalid' = 'valid';
const llmCalls: string[] = [];
const server = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'test-model:1b' }] }));
    const b = JSON.parse(body || '{}'); const sys: string = b.messages?.[0]?.content ?? ''; const user: string = b.messages?.[1]?.content ?? '';
    const reply = (content: string) => res.end(JSON.stringify({ message: { content }, prompt_eval_count: 10, eval_count: 10 }));
    if (sys.includes('You are the planner')) {
      llmCalls.push('plan');
      if (plannerMode === 'garbage') return reply('I think you should first read the guide.');
      if (plannerMode === 'import') return reply('```json\n' + JSON.stringify({ goal: 'Import', steps: [{ id: 's1', tool: 'spreadsheet.import_preview', input: {} }, { id: 's2', tool: 'spreadsheet.import_commit', input: { artifactId: Number(/ART-0*(\d+) transaksi/.exec(user)?.[1] ?? /ART-0*(\d+)/.exec(user)?.[1]) } }] }) + '\n```');
      return reply('```json\n' + JSON.stringify({ goal: 'Status', steps: [{ id: 's1', tool: 'project.report', input: {}, why: 'data' }, { id: 's2', tool: 'shell.exec', input: { cmd: 'rm -rf /' } }, { id: 's3', tool: 'document.write', input: { title: 'Status', brief: 'Ringkas status proyek', use: ['s1'] } }] }) + '\n```');
    }
    if (sys.includes('professional employee')) {
      llmCalls.push('write');
      const cite = /\\?"cite\\?":\\?"([^"\\]+)\\?"/.exec(user)?.[1];
      const words = Array.from({ length: 120 }, (_, i) => `kata${i}`).join(' ');
      return reply(`# Analisis\n\n## Persyaratan resmi (panduan)\n- Identitas mitra wajib dijelaskan ${cite ? `[${cite}]` : ''}\n\n## Kondisi proyek kita\n| Bagian | Status |\n|---|---|\n| 1.1 | Belum |\n\n## Rekomendasi (AI)\n1. Lengkapi bukti wawancara.\n\n${words}${docMode === 'invalid' ? ' [KB-99 p.1]' : ''}`);
    }
    if (sys.includes('You are Raka')) return reply('Terima kasih atas pesannya. Tim kami akan mengonfirmasi jadwal secepatnya.');
    return reply('ok');
  });
});

// Intercept Telegram / Meta HTTP calls (no real accounts are contacted in tests).
const sent: { url: string; body: any }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, init?: any) => {
  const u = String(url);
  if (u.startsWith('https://api.telegram.org/')) {
    let body: any = init?.body;
    if (typeof body === 'string') body = JSON.parse(body); else if (body instanceof FormData) body = Object.fromEntries([...body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `[file ${(v as File).name}]`]));
    sent.push({ url: u, body });
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length, file_path: 'documents/x.csv' } }), { headers: { 'content-type': 'application/json' } });
  }
  if (u.startsWith('https://graph.facebook.com/')) { sent.push({ url: u, body: init?.body }); return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }), { headers: { 'content-type': 'application/json' } }); }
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
    kb: await import('@/lib/knowledge/service'), files: await import('@/lib/files'), xl: await import('@/lib/excel/workbook'),
    ex: await import('@/lib/exec/engine'), tools: await import('@/lib/exec/tools'), dom: await import('@/lib/services/domains'),
    integ: await import('@/lib/channels/integrations'), hub: await import('@/lib/channels/hub'), tg: await import('@/lib/channels/telegram'), wa: await import('@/lib/channels/whatsapp'),
  };
  await M.seed.seedDatabase();
  const { db, schema } = M.db;
  await db.update(schema.members).set({ active: true });
  await db.update(schema.providerConfigs).set({ enabled: false });
  await db.update(schema.providerConfigs).set({ enabled: true, baseUrl: mockUrl, model: 'test-model:1b', lightModel: null }).where(M.drz.eq(schema.providerConfigs.id, 'ollama'));
}, 60000);
afterAll(async () => { server.close(); globalThis.fetch = realFetch; await M?.db.closeDb(); });

const ex = async (id: number) => M.ex.getExecution(id);
const steps = async (id: number) => M.db.db.select().from(M.db.schema.executionSteps).where(M.drz.eq(M.db.schema.executionSteps.executionId, id)).orderBy(M.drz.asc(M.db.schema.executionSteps.idx));

describe('PKM-PI Knowledge Base (real guideline PDF)', () => {
  it.skipIf(!existsSync(GUIDE))('ingests the guide with pages, headings, rules and review flags; becomes the active guideline', async () => {
    const d = await M.kb.addKnowledgeFile(leader, { bytes: new Uint8Array(readFileSync(GUIDE)), fileName: 'PKM-PI-2026.pdf', title: 'Panduan PKM-PI 2026', collection: 'guideline', versionLabel: '2026' });
    expect(d.pageCount).toBe(40);
    expect(d.status).toBe('needs_review');                     // tables were found → not silently "complete"
    expect(d.active).toBe(true);
    expect(d.issues.some((i: any) => /table/i.test(i.issue))).toBe(true);
    expect(d.headings.some((h: any) => h.title === 'BAB 1. PENDAHULUAN' && h.page === 11)).toBe(true);
    const ev = d.rules.filter((r: any) => r.kind === 'evaluation' && /Formulir Penilaian Proposal/.test(r.text));
    expect(ev.map((r: any) => Number(/bobot (\d+)/.exec(r.text)![1])).reduce((a: number, b: number) => a + b, 0)).toBe(100);
    expect(d.rules.some((r: any) => r.kind === 'disqualification' && /halaman sampul/.test(r.text))).toBe(true);
  });
  it.skipIf(!existsSync(GUIDE))('search returns page-level citations', async () => {
    const hits = await M.kb.searchKnowledge('iklan berbayar sosial media maksimum');
    const h = hits.find((x: any) => /Rp500\.000/.test(x.text));
    expect(h).toBeTruthy();
    expect(h.page).toBe(8); expect(h.printed).toBe('5'); expect(h.cite).toBe(`KB-1 p.8 (hal. 5)`);
    const bab1 = await M.kb.guidelineSection('BAB 1');
    expect(bab1.chunks.length).toBeGreaterThan(0);
    expect(bab1.chunks.every((c: any) => c.section.includes('BAB 1'))).toBe(true);
    expect(bab1.chunks[0].text).toMatch(/identitas mitra/);
  });
  it.skipIf(!existsSync(GUIDE))('a new version is compared but only the leader can activate it', async () => {
    const d2 = await M.kb.addKnowledgeFile(leader, { bytes: new Uint8Array(readFileSync(GUIDE)), fileName: 'PKM-PI-2027.pdf', collection: 'guideline', versionLabel: '2027' });
    expect(d2.active).toBe(false);
    expect(d2.diff.against).toBe(1);
    expect(d2.diff.added.length + d2.diff.removed.length + d2.diff.changed.length).toBe(0);
    await expect(M.kb.setActiveGuideline({ id: 'dian', role: 'MEMBER', division: 'FINANCE' }, d2.id)).rejects.toThrow(/leader/);
    await M.kb.setActiveGuideline(leader, d2.id);
    expect((await M.kb.activeGuideline()).id).toBe(d2.id);
    await M.kb.setActiveGuideline(leader, 1);
  });
});

describe('Excel engine', () => {
  it('parses Indonesian number formats and CSV', () => {
    expect(M.xl.toNumber('Rp 1.500.000')).toBe(1500000);
    expect(M.xl.toNumber('1,500,000.50')).toBe(1500000.5);
    expect(M.xl.toNumber('12,5')).toBe(12.5);
    expect(M.xl.toNumber('15%')).toBe(0.15);
    const rows = M.xl.parseCsv('Tanggal;Uraian;Jumlah\n2027-01-05;"Beli; label";Rp 150.000\n');
    expect(rows[1]).toEqual(['2027-01-05', 'Beli; label', 150000]);
  });
  it('builds the budget workbook with formulas and verifies every formula; tampering is detected', async () => {
    const { db, schema } = M.db;
    await db.insert(schema.budgetItems).values([
      { category: 'materials', name: 'Label kemasan', qty: 100, unit: 'pcs', unitPrice: 2500, source: 'belmawa' },
      { category: 'transport', name: 'Transport ke mitra', qty: 8, unit: 'trip', unitPrice: 50000, source: 'belmawa' },
      { category: 'other', name: 'Iklan Instagram', qty: 1, unit: 'paket', unitPrice: 450000, source: 'belmawa', isSocialAds: true },
    ]);
    await db.insert(schema.transactions).values([{ kind: 'expense', date: '2027-01-05', category: 'materials', description: 'Label kemasan', amount: 150000, source: 'belmawa' }]);
    const ctx = { executionId: 0, agentId: 'finance', requestedBy: 'dian', stepKey: 't', idempotencyKey: 't1', memory: {}, instruction: '' };
    const r = await M.tools.TOOLS['spreadsheet.create'].run({ template: 'budget', title: 'Uji Anggaran' }, ctx);
    expect(r.output.sheets).toEqual(['RAB', 'Realisasi', 'Perbandingan', 'Ringkasan', 'Bukti']);
    const v = await M.tools.TOOLS['spreadsheet.verify'].run({ artifactId: r.output.artifactId }, ctx);
    if (!v.output.ok) console.log('VERIFY', JSON.stringify(v.output));
    expect(v.output.ok).toBe(true);
    expect(v.output.checked).toBeGreaterThan(10);
    expect(v.output.checked).toBe(v.output.formulas);
    // Re-read: the comparison sheet has the materials plan 250,000 and realised 150,000.
    const art = await M.files.getArtifact(r.output.artifactId);
    const wb = await M.xl.readWorkbook('xlsx', await M.files.readArtifactBytes(art));
    const cmp = wb.sheets.find((s: any) => s.name === 'Perbandingan');
    const mat = cmp.rows.find((x: any[]) => /Bahan/.test(String(x[0])));
    expect(mat[1]).toBe(250000); expect(mat[2]).toBe(150000); expect(mat[3]).toBe(100000);
    // Tamper with a stored result: the verifier must catch it.
    const ExcelJS = (await import('exceljs')).default;
    const w = new ExcelJS.Workbook(); await w.xlsx.load(Buffer.from(await M.files.readArtifactBytes(art)) as any);
    const c = w.getWorksheet('RAB')!.getCell('G4'); c.value = { formula: (c.value as any).formula, result: 999 } as any;
    const bad = await M.xl.verifyWorkbook(new Uint8Array(await w.xlsx.writeBuffer() as ArrayBuffer));
    expect(bad.ok).toBe(false);
    expect(bad.mismatches[0].cell).toBe('RAB!G4');
  });
});

describe('Autonomous execution engine', () => {
  it.skipIf(!existsSync(GUIDE))('gap analysis: plans (playbook when the AI plan is unusable), executes tools, writes a verified .docx and reports', async () => {
    plannerMode = 'garbage'; docMode = 'valid';
    const { execution } = await M.ex.createExecution({ agentId: 'product', instruction: 'Analisis panduan PKM-PI untuk BAB 1, bandingkan dengan proposal kita, dan buat dokumen analisis kesenjangan.', requestedBy: 'fauzan' });
    await M.ex.drainExecutions(60000);
    const e = await ex(execution.id);
    expect(e.plan.source).toBe('playbook');
    expect(e.status).toBe('COMPLETED');
    const st = await steps(e.id);
    expect(st.map((s: any) => s.tool)).toEqual(['knowledge.retrieve', 'knowledge.rules', 'proposal.read', 'proposal.review', 'evidence.coverage', 'document.write', 'document.create', 'document.verify']);
    expect(st.every((s: any) => s.status === 'done')).toBe(true);
    const review = st.find((s: any) => s.tool === 'proposal.review').output;
    expect(review.findings.some((f: any) => /BAB 1/.test(f.text) && f.cite?.startsWith('KB-1 p.'))).toBe(true);
    const files = await M.db.db.select().from(M.db.schema.artifacts).where(M.drz.eq(M.db.schema.artifacts.executionId, e.id));
    expect(files).toHaveLength(1); expect(files[0].kind).toBe('docx'); expect(files[0].verified).toBe(true);
    const mammoth = await import('mammoth');
    const text = (await mammoth.extractRawText({ buffer: Buffer.from(await M.files.readArtifactBytes(files[0])) })).value;
    expect(text).toMatch(/Persyaratan resmi/); expect(text).toMatch(/KB-1 p\./);
    expect(e.finalReport).toMatch(/selesai & terverifikasi/);
    expect(e.finalReport).toMatch(/ART-/);
  });
  it('an AI plan is validated: tools outside the allowlist are dropped', async () => {
    plannerMode = 'plan'; docMode = 'valid';
    const { execution } = await M.ex.createExecution({ agentId: 'technical', instruction: 'Buat ringkasan status proyek untuk tim teknis minggu ini', requestedBy: 'fawwaz' });
    await M.ex.drainExecutions(60000);
    const e = await ex(execution.id);
    expect(e.plan.source).toBe('ai');
    expect(e.plan.steps.map((s: any) => s.tool)).toEqual(['project.report', 'document.write']);
    expect(e.status).toBe('COMPLETED');
  });
  it('a document with an invented citation fails verification — the run is not reported as finished', async () => {
    plannerMode = 'garbage'; docMode = 'invalid';
    const { execution } = await M.ex.createExecution({ agentId: 'product', instruction: 'Review proposal kita dengan panduan PKM-PI dan buat laporan kekurangan.', requestedBy: 'fauzan' });
    await M.ex.drainExecutions(60000);
    const e = await ex(execution.id);
    expect(e.status).toBe('FAILED');
    expect(e.error).toMatch(/invalid citation/);
    expect(e.finalReport).not.toMatch(/selesai & terverifikasi/);
    docMode = 'valid';
  });
  it('pauses for missing input instead of inventing data, then resumes', async () => {
    plannerMode = 'garbage';
    const { execution } = await M.ex.createExecution({ agentId: 'finance', instruction: 'Siapkan analisis keuangan dari catatan Excel yang diunggah dan RAB saat ini.', requestedBy: 'dian' });
    await M.ex.drainExecutions(60000);
    let e = await ex(execution.id);
    expect(e.status).toBe('WAITING_INPUT');
    expect(e.waitingFor).toMatch(/Upload the Excel/);
    const csv = 'Tanggal,Uraian,Jumlah,Kategori\n05/01/2027,Label kemasan,150000,bahan\n06/01/2027,Transport mitra,50000,transport\n06/01/2027,Transport mitra,50000,transport\n07/01/2027,,20000,bahan\n';
    const art = await M.files.saveArtifact(new TextEncoder().encode(csv), { title: 'transaksi', fileName: 'transaksi.csv', source: 'upload', createdBy: 'dian' });
    await M.ex.provideInput(e.id, 'dian', `Sudah saya unggah ${M.files.artCode(art.id)}`);
    await M.ex.drainExecutions(90000);
    e = await ex(execution.id);
    if (e.status !== 'COMPLETED') console.log('FIN', e.error, (await steps(e.id)).map((s: any) => `${s.tool}:${s.status}:${s.summary}:${s.error}`).join('\n'));
    expect(e.status).toBe('COMPLETED');
    const st = await steps(e.id);
    const prev = st.find((s: any) => s.tool === 'spreadsheet.import_preview' && s.status === 'done').output;
    expect(prev.duplicates.length).toBe(2);           // duplicate inside the file + duplicate of the existing ledger row
    expect(prev.problems[0].issues).toContain('missing description');
    const files = await M.db.db.select().from(M.db.schema.artifacts).where(M.drz.eq(M.db.schema.artifacts.executionId, e.id));
    expect(files.filter((f: any) => f.kind === 'xlsx').every((f: any) => f.verified)).toBe(true);
  });
  it('coordinator delegates to the other agents and consolidates their real reports', async () => {
    plannerMode = 'garbage';
    const { execution } = await M.ex.createExecution({ agentId: 'coordinator', instruction: 'Siapkan tinjauan operasional lengkap untuk minggu ini.', requestedBy: 'fauzan' });
    for (let i = 0; i < 8; i++) await M.ex.drainExecutions(60000);
    const e = await ex(execution.id);
    const kids = await M.db.db.select().from(M.db.schema.executions).where(M.drz.eq(M.db.schema.executions.parentId, e.id));
    expect(kids.map((k: any) => k.agentId).sort()).toEqual(['finance', 'operations', 'product', 'technical']);
    for (const k of kids) if (k.status !== 'COMPLETED') console.log('KID', k.agentId, k.status, k.error, k.waitingFor);
    expect(kids.every((k: any) => k.status === 'COMPLETED')).toBe(true);
    expect(e.status).toBe('COMPLETED');
    const st = await steps(e.id);
    const del = st.filter((s: any) => s.tool === 'agent.delegate');
    expect(del.every((s: any) => s.output.report && s.childExecutionId)).toBe(true);
  });
  it('checkpoints: a short time slice stops between steps and the next slice continues without repeating', async () => {
    plannerMode = 'garbage';
    const { execution } = await M.ex.createExecution({ agentId: 'coordinator', instruction: 'Buat sheet Excel pelacakan bukti proposal.', requestedBy: 'fauzan' });
    await M.ex.runSlice(execution.id, 1);
    let e = await ex(execution.id);
    expect(e.status).toBe('EXECUTING');
    const before = (await steps(e.id)).filter((s: any) => s.status === 'done').length;
    expect(before).toBeLessThan(3);
    // simulate a crashed function: lease still set → others must wait; once expired, it resumes
    await M.db.db.update(M.db.schema.executions).set({ lockedUntil: new Date(Date.now() - 1000) }).where(M.drz.eq(M.db.schema.executions.id, e.id));
    await M.ex.drainExecutions(60000);
    e = await ex(execution.id);
    expect(e.status).toBe('COMPLETED');
    const st = await steps(e.id);
    expect(st.filter((s: any) => s.tool === 'spreadsheet.create')).toHaveLength(1);
    const files = await M.db.db.select().from(M.db.schema.artifacts).where(M.drz.eq(M.db.schema.artifacts.executionId, e.id));
    expect(files).toHaveLength(1);
  });
  it('blocks when no free provider is available and resumes from the checkpoint later', async () => {
    plannerMode = 'plan';
    const { db, schema } = M.db;
    await db.update(schema.providerConfigs).set({ enabled: false }).where(M.drz.eq(schema.providerConfigs.id, 'ollama'));
    const { execution } = await M.ex.createExecution({ agentId: 'operations', instruction: 'Tolong pikirkan ide konten edukasi yang menarik', requestedBy: 'chantika' });
    await M.ex.drainExecutions(30000);
    let e = await ex(execution.id);
    expect(e.status).toBe('BLOCKED'); expect(e.waitingFor).toBe('provider');
    await db.update(schema.providerConfigs).set({ enabled: true }).where(M.drz.eq(schema.providerConfigs.id, 'ollama'));
    await M.ex.execHousekeeping();
    await M.ex.drainExecutions(60000);
    e = await ex(execution.id);
    expect(e.status).toBe('COMPLETED');
  });
  it('financial record changes wait for approval and are applied only after it', async () => {
    plannerMode = 'import';
    const csv = 'Tanggal,Uraian,Jumlah,Kategori\n10/01/2027,Stiker logo,80000,bahan\n';
    await M.files.saveArtifact(new TextEncoder().encode(csv), { title: 'transaksi baru', fileName: 'transaksi2.csv', source: 'upload', createdBy: 'dian' });
    const { execution } = await M.ex.createExecution({ agentId: 'finance', instruction: 'Masukkan transaksi dari file terbaru ke buku kas', requestedBy: 'dian' });
    await M.ex.drainExecutions(30000);
    let e = await ex(execution.id);
    expect(e.status).toBe('WAITING_APPROVAL');
    const { db, schema } = M.db;
    expect((await db.select().from(schema.transactions).where(M.drz.eq(schema.transactions.description, 'Stiker logo')))).toHaveLength(0);
    const [ap] = await db.select().from(schema.approvals).where(M.drz.eq(schema.approvals.actionType, 'exec_step'));
    await M.dom.decideApproval({ id: 'dian', role: 'MEMBER', division: 'FINANCE' }, ap.id, true);
    await M.ex.drainExecutions(30000);
    e = await ex(execution.id);
    expect(e.status).toBe('COMPLETED');
    expect((await db.select().from(schema.transactions).where(M.drz.eq(schema.transactions.description, 'Stiker logo')))).toHaveLength(1);
  });
});

describe('Telegram (official Bot API, intercepted HTTP)', () => {
  it('verifies the secret token, binds accounts with one-time codes, rejects unknown users and routes requests', async () => {
    await M.integ.saveSecrets('telegram', { botToken: '123:TEST', webhookSecret: 'sekret' });
    expect(await M.tg.telegramSecretOk('wrong')).toBe(false);
    expect(await M.tg.telegramSecretOk('sekret')).toBe(true);
    const upd = (id: number, text: string, chat = 5551) => ({ update_id: id, message: { message_id: id, chat: { id: chat, type: 'private' }, from: { id: chat, first_name: 'Fauzan' }, text } });
    sent.length = 0;
    await M.tg.handleTelegramUpdate(upd(1, 'halo'));
    expect(sent.length).toBe(1); expect(sent[0].body.text).toMatch(/khusus tim PKM-PI/);
    await M.tg.handleTelegramUpdate(upd(1, 'halo'));                           // duplicate delivery → ignored
    expect(sent.length).toBe(1);
    await M.tg.handleTelegramUpdate(upd(2, '/status'));
    expect(sent.length).toBe(1);                                                // unknown user: no data, no second notice within the hour
    const code = await M.hub.createLinkCode('fauzan', 'telegram');
    await M.tg.handleTelegramUpdate(upd(3, `/link ${code}`));
    expect(sent.at(-1)!.body.text).toMatch(/Terhubung/);
    await M.tg.handleTelegramUpdate(upd(4, `/link ${code}`, 7777));            // code cannot be reused by someone else
    expect(sent.at(-1)!.body.text).toMatch(/khusus tim|tidak valid/);
    await M.tg.handleTelegramUpdate(upd(5, '/status'));
    expect(sent.at(-1)!.body.text).toMatch(/Status proyek/);
    plannerMode = 'garbage';
    await M.tg.handleTelegramUpdate(upd(6, 'Buat sheet Excel pelacakan bukti proposal'));
    expect(sent.at(-1)!.body.text).toMatch(/EXEC-\d+/);
    const [e] = await M.db.db.select().from(M.db.schema.executions).where(M.drz.eq(M.db.schema.executions.channel, 'telegram'));
    expect(e.requestedBy).toBe('fauzan'); expect(e.channelRef).toBe('5551');
    await M.ex.drainExecutions(60000);
    const docs = sent.filter((s) => s.url.endsWith('/sendDocument'));
    expect(docs.length).toBe(1); expect(docs[0].body.document).toMatch(/\.xlsx/);
    const n = sent.length;
    await M.ex.drainExecutions(30000);                                          // nothing is delivered twice
    expect(sent.length).toBe(n);
  });
});

describe('WhatsApp Cloud API (signatures, external contacts, approval-gated replies)', () => {
  it('checks the X-Hub-Signature-256 header', () => {
    const raw = '{"a":1}';
    const sig = 'sha256=' + createHmac('sha256', 'appsecret').update(raw).digest('hex');
    expect(M.integ.verifyMetaSignature(raw, sig, 'appsecret')).toBe(true);
    expect(M.integ.verifyMetaSignature(raw, sig, 'other')).toBe(false);
    expect(M.integ.verifyMetaSignature(raw, null, 'appsecret')).toBe(false);
  });
  it('records a partner message, drafts a reply, sends nothing until approved, then tracks delivery', async () => {
    await M.integ.saveSecrets('whatsapp', { accessToken: 'tok', appSecret: 'appsecret' });
    await M.integ.savePublic('whatsapp', { phoneNumberId: '111', webhookVerifyToken: 'vt' });
    expect(await M.wa.whatsappVerify('subscribe', 'vt', 'CH')).toBe('CH');
    expect(await M.wa.whatsappVerify('subscribe', 'bad', 'CH')).toBe(null);
    sent.length = 0;
    await M.wa.handleWhatsappPayload({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '628123', profile: { name: 'Bu Sari (UMKM)' } }], messages: [{ from: '628123', id: 'wamid.in1', type: 'text', text: { body: 'Halo, kapan tim bisa datang untuk kerja sama?' } }] } }] }] });
    expect(sent.length).toBe(0);
    const { db, schema } = M.db;
    const [conv] = await db.select().from(schema.conversations).where(M.drz.eq(schema.conversations.channel, 'whatsapp'));
    expect(conv.topic).toBe('partnership'); expect(conv.assignedAgent).toBe('operations');
    const msgs = await db.select().from(schema.messages).where(M.drz.eq(schema.messages.conversationId, conv.id));
    const draft = msgs.find((m: any) => m.status === 'draft');
    expect(draft.body).toMatch(/mengonfirmasi/);
    const r = await M.hub.requestSend({ id: 'chantika', role: 'MEMBER', division: 'OPERATIONS' }, conv.id, draft.body, { draftId: draft.id });
    expect(r.status).toBe('pending_approval'); expect(sent.length).toBe(0);
    await M.dom.decideApproval({ id: 'chantika', role: 'MEMBER', division: 'OPERATIONS' }, r.approvalId, true);
    expect(sent.length).toBe(1);
    const [out] = await db.select().from(schema.messages).where(M.drz.eq(schema.messages.id, draft.id));
    expect(out.status).toBe('sent');
    await M.wa.handleWhatsappPayload({ entry: [{ changes: [{ value: { statuses: [{ id: out.externalId, status: 'delivered' }] } }] }] });
    expect((await db.select().from(schema.messages).where(M.drz.eq(schema.messages.id, draft.id)))[0].status).toBe('delivered');
  });
});
