/**
 * 5.0 integration tests (real PostgreSQL, real canvas rendering, real ffmpeg encoding / probing):
 * AI image service (Cloudflare Workers AI) with encrypted credentials, daily cap and automatic fallback to the canvas template,
 * brand images + carousel + Reels, media verification (image opens / right size / not blank; video probed and decoded),
 * fact guard on AI-written text, drafts with media in Social Media, the weekly Instagram workflow, and Instagram publishing
 * of Reels / carousels that only happens after an approval.
 * The LLM is a local HTTP test double; Cloudflare and Meta (graph.facebook.com) HTTP calls are intercepted in-process —
 * no real account is contacted, so these tests say nothing about real Cloudflare / Instagram behaviour.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import { createCanvas } from '@napi-rs/canvas';

const TEST_URL = process.env.TEST_DATABASE_URL as string;
if (!TEST_URL) throw new Error('Set TEST_DATABASE_URL');
process.env.DATABASE_URL = TEST_URL;
process.env.APP_SECRET = process.env.APP_SECRET ?? 'test_secret_test_secret_test_secret_123';
process.env.LLM_TIMEOUT_MS = '5000';
process.env.APP_URL = 'https://pkm.example.test';
process.env.IG_VIDEO_POLL_MS = '20'; process.env.IG_IMAGE_POLL_MS = '20';
process.env.UPLOAD_DIR = mkdtempSync(path.join(tmpdir(), 'pkm-files5-'));
delete process.env.VERCEL; delete process.env.CLOUDFLARE_API_TOKEN; delete process.env.CLOUDFLARE_ACCOUNT_ID;

const ACCOUNT = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const TOKEN = 'cf-secret-token-ABC123XYZ';
let composeMode: 'ok' | 'unsupported' = 'ok';
let documentMode: 'final' | 'manual' = 'final';
const systems: string[] = [];
const server = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'test-model:1b' }] }));
    const b = JSON.parse(body || '{}'); const sys: string = b.messages?.[0]?.content ?? '';
    systems.push(sys);
    const reply = (content: string) => res.end(JSON.stringify({ message: { content }, prompt_eval_count: 10, eval_count: 10 }));
    if (sys.includes('social-media employee')) {
      const bad = composeMode === 'unsupported';
      return reply(JSON.stringify({
        title: 'Update mingguan tim',
        caption: `Halo semua! Ini cerita kerja tim minggu ini.${bad ? '\nTim kami lolos PIMNAS 2031 dengan 9999 mitra!' : ''}\nTerima kasih sudah mengikuti.\n#PKMPI #MahasiswaBerkarya`,
        headline: 'Kabar minggu ini dari tim',
        points: ['Kerja bareng mitra terus berjalan', 'Draf proposal terus dirapikan', ...(bad ? ['Target 9999 mitra tercapai'] : [])],
        slides: [{ heading: 'Halo dari tim PKM-PI', body: 'Cerita singkat minggu ini' }, { heading: 'Kami bekerja dengan mitra', body: 'Komunikasi terus berjalan' }, { heading: 'Draf terus dirapikan' }, { heading: 'Ikuti terus perjalanan kami', body: 'Pantau akun kami' }],
        imagePrompt: 'deep blue gradient with soft overlapping circles',
      }));
    }
    if (sys.includes('professional employee of a PKM-PI student team')) {
      if (documentMode === 'manual') return reply('Salin teks ini ke Word lalu simpan sebagai file DOCX sendiri.');
      return reply('# Laporan\n\n## Kondisi\n\nInformasi yang belum tersedia dinyatakan secara terbuka.');
    }
    return reply('ok');
  });
});

// ---- intercepted HTTP: Cloudflare Workers AI + Meta Graph (Unified Login)
type FbCall = { method: string; path: string; params: Record<string, string> };
const fb: FbCall[] = []; const cf: { auth: string; body: any }[] = [];
let cfMode: 'ok' | 'ratelimit' | 'down' = 'ok';
const polls: Record<string, number> = {}; let seq = 0;
const realFetch = globalThis.fetch;
const jpegB64 = () => { const c = createCanvas(1024, 1024); const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 1024, 1024); g.addColorStop(0, '#123a8a'); g.addColorStop(1, '#6a2fb5'); x.fillStyle = g; x.fillRect(0, 0, 1024, 1024); x.fillStyle = '#ffffff33'; x.beginPath(); x.arc(700, 300, 260, 0, 7); x.fill(); return c.toBuffer('image/jpeg', 80).toString('base64'); };
globalThis.fetch = (async (url: any, init?: any) => {
  const u = String(url);
  const j = (o: any, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (u.startsWith('https://api.cloudflare.com/client/v4/accounts/')) {
    cf.push({ auth: String(init?.headers?.authorization ?? ''), body: JSON.parse(init?.body ?? '{}') });
    if (cfMode === 'down') throw new TypeError('fetch failed');
    if (cfMode === 'ratelimit') return j({ success: false, errors: [{ code: 4006, message: 'you have used up your daily free allocation of neurons' }] }, 429);
    return j({ success: true, errors: [], result: { image: jpegB64() } });
  }
  if (u.startsWith('https://graph.facebook.com/v27.0/')) {
    const rest = u.replace('https://graph.facebook.com/v27.0', ''); const [pth, qs = ''] = rest.split('?');
    const method = init?.method ?? 'GET';
    const params = Object.fromEntries(new URLSearchParams(method === 'POST' ? (init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? '')) : qs));
    if (!pth.includes('/me/assigned_instagram_accounts')) fb.push({ method, path: pth, params: { ...params, access_token: '***' } });
    if (pth.includes('/me/assigned_instagram_accounts')) return j({ data: [{ id: '17841400000000001', username: 'pkmpi.team' }] });
    if (method === 'POST' && pth.endsWith('/17841400000000001/media_publish')) return j({ id: `media-${++seq}` });
    if (method === 'POST' && pth.endsWith('/17841400000000001/media')) {
      const kind = params.media_type === 'REELS' ? 'reel' : params.media_type === 'CAROUSEL' ? 'car' : params.is_carousel_item ? 'kid' : 'img';
      return j({ id: `${kind}-${++seq}` });
    }
    const st = /^\/((?:reel|car|kid|img)-\d+)$/.exec(pth);
    if (st && method === 'GET') { polls[st[1]] = (polls[st[1]] ?? 0) + 1; return j({ status_code: st[1].startsWith('reel') && polls[st[1]] < 2 ? 'IN_PROGRESS' : 'FINISHED' }); }
    if (/^\/media-\d+$/.test(pth)) return j({ permalink: `https://www.instagram.com/p/${pth.slice(1)}/`, timestamp: '2026-12-20T10:00:00+0000' });
    if (pth.endsWith('/17841400000000001/media') ) return j({ data: [] });
    if (pth.includes('/17841400000000001')) return j({ username: 'pkmpi.team', followers_count: 12, media_count: 3 });
    return j({ data: [] });
  }
  return realFetch(url, init);
}) as any;

let M: any;
const leader = { id: 'fauzan', role: 'ADMIN', division: 'LEAD' };
const cika = { id: 'chantika', role: 'MEMBER', division: 'OPERATIONS' };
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
    db: await import('@/db'), seed: await import('@/lib/seed'), drz: await import('drizzle-orm'), files: await import('@/lib/files'),
    ex: await import('@/lib/exec/engine'), tools: await import('@/lib/exec/tools'), mt: await import('@/lib/exec/mediaTools'), wf: await import('@/lib/exec/workflows'),
    ig: await import('@/lib/channels/instagram'), integ: await import('@/lib/channels/integrations'), dom: await import('@/lib/services/domains'),
    gen: await import('@/lib/media/imagegen'), render: await import('@/lib/media/render'), video: await import('@/lib/media/video'),
    route: await import('@/app/api/media/[token]/route'), crypto: await import('@/lib/crypto'),
  };
  await M.seed.seedDatabase();
  const { db, schema } = M.db;
  await db.update(schema.members).set({ active: true });
  await db.update(schema.providerConfigs).set({ enabled: false });
  await db.update(schema.providerConfigs).set({ enabled: true, baseUrl: mockUrl, model: 'test-model:1b', lightModel: null }).where(M.drz.eq(schema.providerConfigs.id, 'ollama'));
}, 90000);
afterAll(async () => { server.close(); globalThis.fetch = realFetch; await M?.db.closeDb(); });

const S = () => M.db.schema;
const tool = (n: string) => M.tools.TOOLS[n];
const ctx = (memory: Record<string, any> = {}, instruction = 'Buat konten Instagram mingguan') => ({ executionId: 9001, agentId: 'operations', requestedBy: 'member:chantika', stepKey: 's', idempotencyKey: 'exec:9001:s', memory, instruction });
const art = async (id: number) => (await M.db.db.select().from(S().artifacts).where(M.drz.eq(S().artifacts.id, id)))[0];
async function runToEnd(id: number) { for (let i = 0; i < 8; i++) { await M.ex.drainExecutions(120000); const e = await M.ex.getExecution(id); if (['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'WAITING_APPROVAL', 'WAITING_INPUT', 'BLOCKED'].includes(e.status)) return e; } return M.ex.getExecution(id); }
const compose = async () => (await tool('social.compose').run({ brief: 'Update mingguan', use: ['s1'], slides: 4 }, ctx({ s1: { partners: 'mitra A, mitra B', meetings: 'rapat mingguan', note: 'Draf proposal sedang dirapikan' } }))).output;

describe('AI image service settings (Cloudflare Workers AI, free plan)', () => {
  it('is not configured at first, so agents use the canvas template', async () => {
    const st = await M.gen.imageGenStatus();
    expect(st.configured).toBe(false);
    const r = await tool('media.image').run({ title: 'Kabar tim', points: ['Satu', 'Dua'], mode: 'auto' }, ctx());
    expect(r.output.usedAi).toBe(false); expect(r.output.fallbackReason).toMatch(/not configured/i);
    expect(cf.length).toBe(0);
  });
  it('rejects a malformed Account ID and stores the token encrypted (never plain, never in the status)', async () => {
    await expect(M.gen.saveImageGenSettings({ accountId: 'not-hex' })).rejects.toThrow(/32 hexadecimal/);
    await M.gen.saveImageGenSettings({ accountId: ACCOUNT, apiToken: TOKEN, enabled: true, dailyLimit: 3 });
    const [row] = await M.db.db.select().from(S().appSettings).where(M.drz.eq(S().appSettings.key, 'imagegen'));
    expect(JSON.stringify(row.value)).not.toContain(TOKEN);
    expect(M.crypto.decryptSecret((row.value as any).apiTokenEnc)).toBe(TOKEN);
    const st = await M.gen.imageGenStatus();
    expect(st.configured).toBe(true); expect(JSON.stringify(st)).not.toContain(TOKEN); expect(st.limit).toBe(3);
  });
});

describe('media.image — AI background with safe prompt, fallback, verification', () => {
  it('uses the official REST call with the bearer token, forces an abstract/no-people prompt, marks the file AI-generated and verifies it', async () => {
    cf.length = 0;
    const r = await tool('media.image').run({ title: 'Kabar minggu ini', points: ['Kerja bareng mitra', 'Draf dirapikan'], mode: 'auto', imagePrompt: 'portrait of a famous celebrity with Disney logo', size: '1080x1350' }, ctx());
    expect(r.output.usedAi).toBe(true);
    expect(cf.length).toBe(1); expect(cf[0].auth).toBe(`Bearer ${TOKEN}`);
    expect(cf[0].body.prompt).toMatch(/no people, no faces/); expect(cf[0].body.prompt).toMatch(/no logos/);
    expect(cf[0].body.prompt.length).toBeLessThanOrEqual(2048);
    const a = await art(r.output.artifactId);
    expect(a.kind).toBe('jpg'); expect((a.meta as any).aiGenerated).toBe(true); expect((a.meta as any).aiParts).toBe('text+background');
    expect(M.render.readJpegComment(await M.files.readArtifactBytes(a))).toMatch(/AI-generated/);
    const v = await tool('media.verify').run({ artifactId: a.id }, ctx());
    expect(v.output.ok).toBe(true); expect(v.output.items[0].width).toBe(1080); expect(v.output.items[0].height).toBe(1350);
    expect((await art(a.id)).verified).toBe(true);
    expect((await M.gen.imageGenStatus()).used).toBe(1);
  });
  it('falls back to the template when Cloudflare is rate-limited or down (auto), but "ai" mode reports the failure honestly', async () => {
    cfMode = 'ratelimit';
    const a1 = await tool('media.image').run({ title: 'Fallback satu', points: ['A', 'B'] }, ctx());
    expect(a1.output.usedAi).toBe(false); expect(a1.output.fallbackReason).toMatch(/allowance reached|rate-limited/);
    await expect(tool('media.image').run({ title: 'Wajib AI', mode: 'ai', imagePrompt: 'abstract blue' }, ctx())).rejects.toThrow(/Cloudflare/);
    cfMode = 'down';
    const a2 = await tool('media.image').run({ title: 'Fallback dua', points: ['A', 'B'] }, ctx());
    expect(a2.output.usedAi).toBe(false); expect(a2.output.fallbackReason).toMatch(/network|timeout/);
    expect((await M.db.db.select().from(S().appSettings).where(M.drz.eq(S().appSettings.key, 'imagegen')))[0].value.lastError).toBeTruthy();
    cfMode = 'ok';
    // the failed attempts are not counted as used images
    expect((await M.gen.imageGenStatus()).used).toBe(1);
    expect((await M.render.verifyJpeg(await M.files.readArtifactBytes(await art(a1.output.artifactId)))).ok).toBe(true);
  });
  it('stops at the local daily cap (never reaches the free allowance limit) and then uses the template', async () => {
    cf.length = 0;
    await tool('media.image').run({ title: 'Cap 2', points: ['x', 'y'], imagePrompt: 'abstract' }, ctx());
    await tool('media.image').run({ title: 'Cap 3', points: ['x', 'y'], imagePrompt: 'abstract' }, ctx());
    expect((await M.gen.imageGenStatus()).used).toBe(3);
    const r = await tool('media.image').run({ title: 'Cap 4', points: ['x', 'y'], imagePrompt: 'abstract' }, ctx());
    expect(r.output.usedAi).toBe(false); expect(r.output.fallbackReason).toMatch(/daily limit/i);
    expect(cf.length).toBe(2);
    await M.gen.saveImageGenSettings({ dailyLimit: 50 });
  });
  it('verification catches a blank image and a wrong size', async () => {
    const c = createCanvas(1080, 1350); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1080, 1350);
    const blank = await M.files.saveArtifact(c.toBuffer('image/jpeg', 80), { title: 'blank', fileName: 'blank.jpg', source: 'generated', kind: 'jpg', meta: { aiGenerated: false } });
    const v1 = await M.mt.verifyMediaArtifact(blank.id); expect(v1.v.ok).toBe(false); expect(v1.v.problems.join()).toMatch(/blank/);
    const c2 = createCanvas(800, 800); const y = c2.getContext('2d'); y.fillStyle = '#123'; y.fillRect(0, 0, 400, 800); y.fillStyle = '#eee'; y.fillRect(400, 0, 400, 800);
    const odd = await M.files.saveArtifact(c2.toBuffer('image/jpeg', 80), { title: 'odd', fileName: 'odd.jpg', source: 'generated', kind: 'jpg' });
    const v2 = await M.mt.verifyMediaArtifact(odd.id); expect(v2.v.ok).toBe(false); expect(v2.v.problems.join()).toMatch(/unexpected size 800x800/);
  });
});

describe('social.compose — fact guard', () => {
  it('removes years, numbers and institutions that are not in the project data', async () => {
    composeMode = 'unsupported';
    const out = (await tool('social.compose').run({ brief: 'Update mingguan', use: ['s1'], slides: 4 }, ctx({ s1: { note: 'Draf proposal sedang dirapikan' } }))).output;
    composeMode = 'ok';
    expect(out.caption).not.toMatch(/PIMNAS|2031|9999/);
    expect(out.points.join(' ')).not.toMatch(/9999/);
    expect(out.removedUnsupported.length).toBeGreaterThanOrEqual(2);
    expect(out.caption).toMatch(/#PKMPI/);
  });
  it('keeps a number that really is in the sources', () => {
    const r = M.mt.scrubUnsupported(['Sudah 12 mitra', 'Sudah 13 mitra', 'Dibuka Menteri'], 'jumlah mitra: 12');
    expect(r.kept).toEqual(['Sudah 12 mitra']); expect(r.dropped.length).toBe(2);
  });
});

describe('typed Instagram workflow contracts', () => {
  it('creates a poster from project data without requiring the caller to provide a caption', async () => {
    const c = await compose();
    const image = (await tool('media.image').run({ fromStep: 'compose', mode: 'template' }, ctx({ compose: c }))).output;
    expect(c.caption).toBeTruthy();
    expect(image.type).toBe('media.image');
    const verified = await tool('media.verify').run({ fromStep: 'image' }, ctx({ image }));
    expect(verified.output.ok).toBe(true);
  });

  it('saves an Instagram image draft with the compose caption and verified image artifact', async () => {
    const c = await compose();
    const image = (await tool('media.image').run({ fromStep: 'compose', mode: 'template' }, ctx({ compose: c }))).output;
    await tool('media.verify').run({ fromStep: 'image' }, ctx({ image }));
    const draft = await tool('social.draft').run({ fromStep: 'compose', mediaFromStep: 'image', format: 'post' }, ctx({ compose: c, image }));
    const [row] = await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, draft.output.contentId));
    expect(row.caption).toBe(c.caption);
    expect(row.mediaArtifactId).toBe(image.artifactId);
    expect(row.status).toBe('draft');
    expect(row.publishedUrl).toBeNull();
  });

  it('preserves the verified Instagram video draft path', async () => {
    const c = await compose();
    const video = (await tool('media.video').run({ fromStep: 'compose', durationSec: 5 }, ctx({ compose: c }))).output;
    await tool('media.verify').run({ fromStep: 'video' }, ctx({ video }));
    const draft = await tool('social.draft').run({ fromStep: 'compose', mediaFromStep: 'video', format: 'reel' }, ctx({ compose: c, video }));
    const [row] = await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, draft.output.contentId));
    expect(row.caption).toBe(c.caption);
    expect(row.mediaArtifactId).toBe(video.artifactId);
    expect(row.format).toBe('reel');
    expect(row.status).toBe('draft');
  }, 60000);

  it('repairs stale references by output type after project.report and team.notes are inserted before compose', () => {
    const plan = M.ex.validateSteps('operations', [
      { id: 'report', tool: 'project.report', input: {}, why: '' },
      { id: 'notes', tool: 'team.notes', input: { days: 14 }, why: '' },
      { id: 'compose', tool: 'social.compose', input: { brief: 'Instagram mingguan', use: ['report', 'notes'] }, why: '' },
      { id: 'image', tool: 'media.image', input: { fromStep: 'notes', mode: 'template' }, why: '' },
      { id: 'verify', tool: 'media.verify', input: { fromStep: 'image' }, why: '' },
      { id: 'draft', tool: 'social.draft', input: { fromStep: 'notes', mediaFromStep: 'notes', format: 'post' }, why: '' },
    ]);
    expect(plan.map((step: any) => step.tool)).toEqual(['project.report', 'team.notes', 'social.compose', 'media.image', 'media.verify', 'social.draft']);
    expect(plan[3].input.fromStep).toBe('compose');
    expect(plan[5].input).toMatchObject({ fromStep: 'compose', mediaFromStep: 'image' });
  });

  it('uses the canvas fallback when the image provider fails inside the compose → image workflow', async () => {
    cfMode = 'down';
    try {
      const c = await compose();
      const image = (await tool('media.image').run({ fromStep: 'compose', mode: 'auto' }, ctx({ compose: c }))).output;
      expect(image.type).toBe('media.image');
      expect(image.usedAi).toBe(false);
      expect(image.fallbackReason).toMatch(/network|timeout/i);
      expect((await tool('media.verify').run({ fromStep: 'image' }, ctx({ image }))).output.ok).toBe(true);
    } finally { cfMode = 'ok'; }
  });

  it('rejects social drafts when compose caption or media artifact output is missing', async () => {
    const c = await compose();
    await expect(tool('social.draft').run({ fromStep: 'compose' }, ctx({ compose: { ...c, caption: undefined } }))).rejects.toThrow(/social.compose result with title\/caption/);
    await expect(tool('social.draft').run({ fromStep: 'compose', mediaFromStep: 'image', format: 'post' }, ctx({ compose: c, image: { type: 'media.image' } }))).rejects.toThrow(/no media artifact/);
  });
});

describe('document final content and DOCX verification', () => {
  it('document.write rejects model output that tells the reader to create a Word file manually', async () => {
    documentMode = 'manual';
    try {
      systems.length = 0;
      await expect(tool('document.write').run({ title: 'Laporan', brief: 'Tulis laporan final', use: ['source'] }, ctx({ source: { project: 'Perkembangan tercatat' } }))).rejects.toThrow(/final document content/);
      expect(systems[0]).toMatch(/Do not tell the reader to copy text into Word/);
    } finally { documentMode = 'final'; }
  });

  it('creates a physical DOCX, verifies its extracted content, and rejects instructions to make Word manually', async () => {
    const markdown = `## Kondisi Proyek\n\nTim mencatat perkembangan pekerjaan berdasarkan sumber yang tersedia. Informasi yang belum tersedia dinyatakan secara terbuka dan tidak digunakan untuk menyimpulkan bahwa kegiatan lapangan tidak dilakukan. Laporan ini membedakan kegiatan pengembangan aplikasi dari kegiatan program PKM-PI bersama mitra. Catatan yang tersedia menjadi dasar untuk menjelaskan capaian, hambatan, risiko, tindak lanjut, dan tanggung jawab setiap anggota tim. Angka, tanggal, dan nama hanya digunakan ketika tercantum pada sumber yang diperiksa. Setiap rekomendasi ditulis sebagai usulan dan bukan sebagai fakta yang sudah terjadi.\n\n## Tindak Lanjut\n\nTim meninjau kembali catatan, melengkapi informasi yang belum tersedia, dan memeriksa hasil pekerjaan sebelum mengambil keputusan berikutnya.`;
    const created = await tool('document.create').run({ fromStep: 'write', format: 'docx' }, ctx({ write: { title: 'Laporan Progres', markdown, provider: 'test', model: 'test-model' } }));
    const artifact = await art(created.output.artifactId);
    const bytes = await M.files.readArtifactBytes(artifact);
    expect(bytes[0]).toBe(0x50); expect(bytes[1]).toBe(0x4b);
    const verified = await tool('document.verify').run({ fromStep: 'created' }, ctx({ created: created.output }));
    expect(verified.output.ok).toBe(true);
    expect(verified.output.headings.found).toBeGreaterThanOrEqual(2);

    const bad = { title: 'Laporan Progres', markdown: `${markdown}\n\nSalin teks ini ke Word lalu simpan file DOCX sendiri.`, provider: 'test', model: 'test-model' };
    await expect(tool('document.create').run({ fromStep: 'write', format: 'docx' }, ctx({ write: bad }))).rejects.toThrow(/manually/);
  }, 60000);
});

describe('media.carousel and media.video', () => {
  it('makes a verified carousel (2+ JPEGs) sharing one background', async () => {
    cf.length = 0;
    const c = await compose();
    const r = await tool('media.carousel').run({ fromStep: 's3' }, ctx({ s3: c }));
    expect(r.output.artifactIds.length).toBe(4); expect(cf.length).toBe(1);
    const v = await tool('media.verify').run({ fromStep: 's4' }, ctx({ s4: r.output }));
    expect(v.output.ok).toBe(true); expect(v.output.items.length).toBe(4);
  });
  it('makes a Reel: H.264 1080x1920, 5–30 s, decodable, small enough for a serverless response, AI-generated tag', async () => {
    const c = await compose();
    const r = await tool('media.video').run({ fromStep: 's3', durationSec: 12 }, ctx({ s3: c }));
    const a = await art(r.output.artifactId);
    expect(a.kind).toBe('mp4'); expect(a.size).toBeLessThanOrEqual(M.video.videoMaxBytes() + 300_000);
    const p = await M.video.probeVideo(await M.files.readArtifactBytes(a));
    expect(p).toMatchObject({ ok: true, codec: 'h264', width: 1080, height: 1920, pixFmt: 'yuv420p', hasAudio: true, decodeOk: true });
    expect(p.durationSec).toBeGreaterThan(11.5); expect(p.durationSec).toBeLessThan(12.5);
    expect(p.comment).toMatch(/AI-generated/);
    const v = await tool('media.verify').run({ artifactId: a.id }, ctx());
    expect(v.output.ok).toBe(true); expect((await art(a.id)).verified).toBe(true);
  }, 60000);
  it('verification fails for a truncated / corrupted video', async () => {
    const c = await compose();
    const r = await tool('media.video').run({ fromStep: 's3', durationSec: 8 }, ctx({ s3: c }));
    const bytes = await M.files.readArtifactBytes(await art(r.output.artifactId));
    const bad = await M.files.saveArtifact(bytes.subarray(0, Math.floor(bytes.length * 0.4)), { title: 'cut', fileName: 'cut.mp4', source: 'generated', kind: 'mp4', meta: { aiGenerated: true } });
    const v = await M.mt.verifyMediaArtifact(bad.id);
    expect(v.v.ok).toBe(false);
    expect((await art(bad.id)).verified).toBe(false);
  }, 60000);
  it('rejects a duration outside 5–30 s at the schema level', () => {
    expect(tool('media.video').schema.safeParse({ fromStep: 's3', durationSec: 45 }).success).toBe(false);
    expect(tool('media.video').schema.safeParse({ fromStep: 's3', durationSec: 3 }).success).toBe(false);
  });
});

describe('social.draft with media', () => {
  it('attaches only verified media of the right type and shows up as a draft (never published)', async () => {
    const c = await compose();
    const img = (await tool('media.image').run({ fromStep: 's3', mode: 'template' }, ctx({ s3: c }))).output;
    await expect(tool('social.draft').run({ fromStep: 's3', mediaFromStep: 's4', format: 'post' }, ctx({ s3: c, s4: img }))).rejects.toThrow(/not verified/);
    await tool('media.verify').run({ fromStep: 's4' }, ctx({ s4: img }));
    await expect(tool('social.draft').run({ fromStep: 's3', mediaFromStep: 's4', format: 'reel' }, ctx({ s3: c, s4: img }))).rejects.toThrow(/MP4/);
    const d = await tool('social.draft').run({ fromStep: 's3', mediaFromStep: 's4', format: 'post' }, ctx({ s3: c, s4: img }));
    const [row] = await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, d.output.contentId));
    expect(row.status).toBe('draft'); expect(row.format).toBe('post'); expect(row.mediaArtifactId).toBe(img.artifactId); expect(row.publishedUrl).toBeNull();
    // a date nobody gave is dropped; the caption-only draft still works as before
    const plain = await tool('social.draft').run({ title: 'Hanya caption', caption: 'Halo dari tim #PKMPI', scheduledAt: '2031-01-01' }, ctx());
    const [p2] = await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, plain.output.contentId));
    expect(p2.scheduledAt).toBeNull(); expect(p2.mediaArtifactId).toBeNull();
    expect(tool('social.draft').schema.safeParse({}).success).toBe(false);
  });
});

describe('Chantika · workflow "Konten Instagram mingguan"', () => {
  it('→ caption from project data + image + Reel, both verified, two drafts, nothing published', async () => {
    const w = M.wf.workflow('ops.weekly_instagram');
    expect(w.member).toBe('chantika');
    const before = fb.length;
    const { execution } = await M.ex.createExecution({ agentId: w.agentId, instruction: `Workflow: ${w.title}`, requestedBy: 'chantika', workflowId: w.id, plan: { goal: w.title, steps: w.steps({}) } });
    const e = await runToEnd(execution.id);
    expect(e.status).toBe('COMPLETED');
    const files = await M.db.db.select().from(S().artifacts).where(M.drz.eq(S().artifacts.executionId, e.id));
    expect(files.map((f: any) => f.kind).sort()).toEqual(['jpg', 'mp4']);
    expect(files.every((f: any) => f.verified)).toBe(true);
    expect(files.every((f: any) => (f.meta as any).aiGenerated)).toBe(true);
    const drafts = (await M.db.db.select().from(S().socialContents)).filter((c: any) => String(c.createdBy).startsWith(`agent:operations:exec:${e.id}:`));
    expect(drafts.map((d: any) => d.format).sort()).toEqual(['post', 'reel']);
    expect(drafts.every((d: any) => d.status === 'draft' && !d.publishedUrl && d.mediaArtifactId)).toBe(true);
    expect(fb.slice(before).filter((c) => c.path.includes('media')).length).toBe(0);   // nothing was sent to Instagram
    expect(e.finalReport ?? e.report ?? JSON.stringify(e)).toMatch(/terverifikasi/);
  }, 180000);
});

describe('Instagram publishing (Reels / carousel) only after approval', () => {
  it('connects (mocked), then Reel: request → approval → publish with REELS + signed video URL → permalink read back', async () => {
    await M.integ.configureIntegration(leader, 'instagram', { accessToken: 'EAAG-test', appSecret: 'meta-secret' });
    const integ = await M.integ.loadIntegration('instagram');
    if (!integ.publicConfig.capabilities?.publish) await M.integ.savePublic('instagram', { capabilities: { publish: true, messages: true, insights: true } });
    const c = await compose();
    const vid = (await tool('media.video').run({ fromStep: 's3', durationSec: 8 }, ctx({ s3: c }))).output;
    await tool('media.verify').run({ fromStep: 's4' }, ctx({ s4: vid }));
    const d = await tool('social.draft').run({ fromStep: 's3', titleSuffix: ' (Reel uji)', mediaFromStep: 's4', format: 'reel' }, ctx({ s3: c, s4: vid }));
    fb.length = 0;
    const ap = await M.ig.requestPublish(cika, d.output.contentId);
    expect(fb.length).toBe(0);                                  // asking only creates an approval — nothing reaches Instagram
    expect(ap.summary).toMatch(/Reel/);
    const [pending] = await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, d.output.contentId));
    expect(pending.status).toBe('review'); expect(pending.publishedUrl).toBeNull();
    await M.dom.decideApproval(cika, ap.id, true);
    const create = fb.find((x) => x.method === 'POST' && x.path.endsWith('/media'))!;
    expect(create.params.media_type).toBe('REELS'); expect(create.params.share_to_feed).toBe('true');
    expect(create.params.video_url).toMatch(/^https:\/\/pkm\.example\.test\/api\/media\//);
    expect(M.ig.verifyMediaToken(create.params.video_url.split('/api/media/')[1])).toBe(vid.artifactId);
    expect(fb.filter((x) => x.path.startsWith('/reel-')).length).toBeGreaterThanOrEqual(2);   // waited for FINISHED
    expect(fb.findIndex((x) => x.path.endsWith('/media_publish'))).toBeGreaterThan(fb.findIndex((x) => x.path.startsWith('/reel-')));
    const [row] = await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, d.output.contentId));
    expect(row.status).toBe('published'); expect(row.publishedUrl).toMatch(/^https:\/\/www\.instagram\.com\/p\/media-\d+\/$/);
  }, 90000);
  it('the signed media URL serves the MP4 with a content length, and rejects a bad token', async () => {
    const c = await compose();
    const vid = (await tool('media.video').run({ fromStep: 's3', durationSec: 5 }, ctx({ s3: c }))).output;
    const token = M.ig.signedMediaUrl(vid.artifactId, 60).split('/api/media/')[1];
    const ok = await M.route.GET(new Request('https://x'), { params: Promise.resolve({ token }) });
    expect(ok.status).toBe(200); expect(ok.headers.get('content-type')).toBe('video/mp4');
    expect(Number(ok.headers.get('content-length'))).toBe((await ok.arrayBuffer()).byteLength);
    const bad = await M.route.GET(new Request('https://x'), { params: Promise.resolve({ token: token.replace(/.$/, 'x') }) });
    expect(bad.status).toBe(403);
  }, 60000);
  it('Carousel: children are created as carousel items, then one CAROUSEL container, then publish — after approval only', async () => {
    const c = await compose();
    const car = (await tool('media.carousel').run({ fromStep: 's3', mode: 'template' }, ctx({ s3: c }))).output;
    await tool('media.verify').run({ fromStep: 's4' }, ctx({ s4: car }));
    const d = await tool('social.draft').run({ fromStep: 's3', titleSuffix: ' (Carousel uji)', mediaFromStep: 's4' }, ctx({ s3: c, s4: car }));
    const [row0] = await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, d.output.contentId));
    expect(row0.format).toBe('carousel'); expect(row0.mediaArtifactIds).toEqual(car.artifactIds);
    fb.length = 0;
    const ap = await M.ig.requestPublish(cika, d.output.contentId); expect(fb.length).toBe(0);
    await M.dom.decideApproval(cika, ap.id, true);
    const posts = fb.filter((x) => x.method === 'POST' && x.path.endsWith('/media'));
    expect(posts.filter((x) => x.params.is_carousel_item === 'true').length).toBe(4);
    const parent = posts.find((x) => x.params.media_type === 'CAROUSEL')!;
    expect(parent.params.children.split(',').length).toBe(4);
    const [row] = await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, d.output.contentId));
    expect(row.status).toBe('published'); expect(row.publishedUrl).toBeTruthy();
  }, 90000);
  it('a rejected approval publishes nothing; AI media that was never verified cannot even be requested', async () => {
    const c = await compose();
    const img = (await tool('media.image').run({ fromStep: 's3', mode: 'template' }, ctx({ s3: c }))).output;
    await tool('media.verify').run({ fromStep: 's4' }, ctx({ s4: img }));
    const d = await tool('social.draft').run({ fromStep: 's3', titleSuffix: ' (ditolak)', mediaFromStep: 's4' }, ctx({ s3: c, s4: img }));
    fb.length = 0;
    const ap = await M.ig.requestPublish(cika, d.output.contentId);
    await M.dom.decideApproval(cika, ap.id, false);
    expect(fb.filter((x) => x.path.includes('media')).length).toBe(0);
    expect((await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, d.output.contentId)))[0].status).toBe('draft');
    await M.db.db.update(S().artifacts).set({ verified: false }).where(M.drz.eq(S().artifacts.id, img.artifactId));
    await expect(M.ig.requestPublish(cika, d.output.contentId)).rejects.toThrow(/has not passed verification/);
  }, 60000);
});

describe('migration 0005 is additive', () => {
  it('adds only the carousel column and keeps older rows intact', async () => {
    const pool = new Pool({ connectionString: TEST_URL });
    const col = await pool.query("select data_type from information_schema.columns where table_name='social_contents' and column_name='mediaArtifactIds'");
    await pool.end();
    expect(col.rows[0].data_type).toBe('jsonb');
    expect(require('node:fs').readFileSync('drizzle/0005_v5_media.sql', 'utf8').trim()).toMatch(/^ALTER TABLE "social_contents" ADD COLUMN "mediaArtifactIds" jsonb;?$/);
  });
});
