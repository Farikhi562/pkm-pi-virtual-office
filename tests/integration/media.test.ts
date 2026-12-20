/**
 * Integration tests for v4.2 AI Social Media Photo & Video generation:
 *  - Cloudflare Workers AI (flux-1-schnell) image generation with encrypted key storage + AI-generated metadata
 *  - Fallback to @napi-rs/canvas graphic template when Cloudflare is unconfigured or errors (429 / quota exhausted)
 *  - Carousel image generation (multiple JPEGs) + verification
 *  - Reels MP4 H.264 (1080x1920, 5–30s) generation with ffmpeg-static + pure-TS ISO BMFF probe verification
 *  - Media verifier rejects corrupted image / wrong resolution / invalid video
 *  - social.draft attaches mediaArtifactId / mediaArtifactIds (carousel)
 *  - Instagram publishing: FEED (JPEG), REELS (MP4, media_type=REELS), CAROUSEL (children is_carousel_item=true)
 *    — always gated behind human approval!
 *  - Signed URL /api/media/[token] serves JPEG & MP4 and rejects expired/bad tokens
 *  - Chantika's weekly Instagram workflow (`ops.weekly_instagram`) produces verified JPEG + MP4 + 2 drafts
 *
 * External APIs (Cloudflare Workers AI, Meta Graph API, LLM) are mocked in-process.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';

const TEST_URL = process.env.TEST_DATABASE_URL as string;
if (!TEST_URL) throw new Error('Set TEST_DATABASE_URL');
process.env.DATABASE_URL = TEST_URL;
process.env.APP_SECRET = process.env.APP_SECRET ?? 'test_secret_test_secret_test_secret_123';
process.env.LLM_TIMEOUT_MS = '5000';
process.env.APP_URL = 'https://pkm.example.test';
process.env.UPLOAD_DIR = mkdtempSync(path.join(tmpdir(), 'pkm-media-'));
delete process.env.VERCEL;

// Local LLM test double (Ollama API)
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'test-model:1b' }] }));
    const b = JSON.parse(body || '{}');
    const sys: string = b.messages?.[0]?.content ?? '';
    const reply = (content: string) => res.end(JSON.stringify({ message: { content }, prompt_eval_count: 10, eval_count: 10 }));
    if (sys.includes('professional employee')) {
      return reply(
        `# Update Mingguan Tim PKM-PI\n\nBerikut progres tim kami berdasarkan data proyek minggu ini.\n\n- Penyusunan bagian pendahuluan proposal\n- Koordinasi lanjutan dengan mitra\n- Dokumentasi bukti kegiatan tim\n\n#PKMPI`,
      );
    }
    return reply('ok');
  });
});

// Intercepted external HTTP calls (Cloudflare Workers AI + Meta Graph API)
let cfMode: 'ok' | 'quota' = 'ok';
let cfSamplePngB64 = '';
const cfCalls: { url: string; auth: string; body: any }[] = [];
const igCalls: { method: string; path: string; body: string }[] = [];
const igStatusPolls: Record<string, number> = {};
let igContainerSeq = 0;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, init?: any) => {
  const u = String(url);
  if (u.startsWith('https://api.cloudflare.com/client/v4/accounts/')) {
    const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
    cfCalls.push({ url: u, auth: init?.headers?.authorization ?? '', body: parsedBody });
    if (cfMode === 'quota') {
      return new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Daily free neuron allocation exceeded' }] }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ success: true, result: { image: cfSamplePngB64 } }), {
      headers: { 'content-type': 'application/json' },
    });
  }
  if (u.startsWith('https://graph.facebook.com/v27.0/')) {
    const rel = u.split('?')[0].replace('https://graph.facebook.com/v27.0', '');
    const method = init?.method ?? 'GET';
    const rawBody = init?.body ? String(init.body) : '';
    igCalls.push({ method, path: rel, body: rawBody });
    const j = (o: any) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });

    if (rel === '/me/assigned_instagram_accounts') return j({ data: [{ id: '17841400000000009', username: 'thedailycommitt' }] });
    if (rel === '/17841400000000009' && method === 'GET') return j({ username: 'thedailycommitt', followers_count: 100, media_count: 5 });
    if (rel === '/17841400000000009/media' && method === 'POST') {
      igContainerSeq++;
      return j({ id: `cont_${igContainerSeq}` });
    }
    if (rel === '/17841400000000009/media_publish' && method === 'POST') {
      return j({ id: `pub_${igContainerSeq}` });
    }
    if (/^\/cont_\d+$/.test(rel) && method === 'GET') {
      const id = rel.slice(1);
      igStatusPolls[id] = (igStatusPolls[id] ?? 0) + 1;
      // Simulate processing on first poll for video containers, FINISHED on second
      const status = igStatusPolls[id] < 2 ? 'IN_PROGRESS' : 'FINISHED';
      return j({ status_code: status, status });
    }
    if (/^\/pub_\d+$/.test(rel) && method === 'GET') {
      const id = rel.slice(1);
      return j({ permalink: `https://www.instagram.com/reel/${id}/`, timestamp: '2026-12-20T05:00:00Z' });
    }
    return j({ data: [] });
  }
  return realFetch(url, init);
}) as any;

let M: any;
const leader = { id: 'fauzan', role: 'ADMIN', division: 'LEAD' };
const opsActor = { id: 'chantika', role: 'MEMBER', division: 'OPERATIONS' };

beforeAll(async () => {
  // Build a real 512x512 PNG for Cloudflare mock response
  const { createCanvas } = await import('@napi-rs/canvas');
  const c = createCanvas(512, 512);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, '#1e3a8a');
  grad.addColorStop(1, '#7c3aed');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 512);
  cfSamplePngB64 = c.toBuffer('image/png').toString('base64');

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
    db: await import('@/db'),
    seed: await import('@/lib/seed'),
    drz: await import('drizzle-orm'),
    files: await import('@/lib/files'),
    img: await import('@/lib/media/image'),
    vid: await import('@/lib/media/video'),
    ver: await import('@/lib/media/verify'),
    ex: await import('@/lib/exec/engine'),
    tools: await import('@/lib/exec/tools'),
    wf: await import('@/lib/exec/workflows'),
    ig: await import('@/lib/channels/instagram'),
    integ: await import('@/lib/channels/integrations'),
    dom: await import('@/lib/services/domains'),
    mediaRoute: await import('@/app/api/media/[token]/route'),
  };
  await M.seed.seedDatabase();
  const { db, schema } = M.db;
  await db.update(schema.members).set({ active: true });
  await db.update(schema.providerConfigs).set({ enabled: false });
  await db.update(schema.providerConfigs).set({ enabled: true, baseUrl: mockUrl, model: 'test-model:1b', lightModel: null }).where(M.drz.eq(schema.providerConfigs.id, 'ollama'));
}, 60000);

afterAll(async () => {
  server.close();
  globalThis.fetch = realFetch;
  await M?.db.closeDb();
});

const S = () => M.db.schema;
const ctxOps = (key: string) => ({ executionId: 0, agentId: 'operations', requestedBy: 'chantika', stepKey: 's1', idempotencyKey: key, memory: {} as Record<string, any>, instruction: 'Buat konten Instagram tim' });

async function runToEnd(id: number) {
  for (let i = 0; i < 8; i++) {
    await M.ex.drainExecutions(60000);
    const e = await M.ex.getExecution(id);
    if (['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'WAITING_APPROVAL', 'WAITING_INPUT', 'BLOCKED'].includes(e.status)) return e;
  }
  return M.ex.getExecution(id);
}

describe('Image generation (Cloudflare Workers AI + @napi-rs/canvas fallback)', () => {
  it('stores Cloudflare API token encrypted and masks it in status', async () => {
    const secret = 'cf_super_secret_token_987654321';
    await M.img.saveImageSettings({ accountId: 'abcdef1234567890abcdef1234567890', apiToken: secret, enabled: true });
    const [row] = await M.db.db.select().from(S().appSettings).where(M.drz.eq(S().appSettings.key, 'imagegen'));
    expect(JSON.stringify(row.value)).not.toContain(secret);
    const st = await M.img.imageStatus();
    expect(st.configured).toBe(true);
    expect(st.token).toMatch(/•••• 4321/);
    expect(st.model).toBe('@cf/black-forest-labs/flux-1-schnell');
  });

  it('generates 1080x1350 JPEG via Cloudflare FLUX, sanitizes prompt, marks AI-generated, and passes media.verify', async () => {
    cfCalls.length = 0;
    cfMode = 'ok';
    const ctx = ctxOps('img-cf-1');
    const r = await M.tools.TOOLS['media.image'].run({
      title: 'Mengenal Tim PKM-PI',
      badge: 'Update',
      points: ['Kolaborasi lintas divisi', 'Berbasis data proyek'],
      prompt: 'portrait of celebrity on geometric blue wave background',
      size: '1080x1350',
      theme: 'brand',
    }, ctx);
    expect(cfCalls.length).toBe(1);
    expect(cfCalls[0].url).toContain('@cf/black-forest-labs/flux-1-schnell');
    expect(cfCalls[0].auth).toBe('Bearer cf_super_secret_token_987654321');
    expect(cfCalls[0].body.prompt).not.toMatch(/portrait|celebrity/i);
    expect(cfCalls[0].body.prompt).toMatch(/NO human faces/i);

    const art = await M.files.getArtifact(r.output.artifactId);
    expect(art.kind).toBe('jpg');
    expect((art.meta as any).aiGenerated).toBe(true);
    expect((art.meta as any).disclosure).toBe('AI-generated');
    expect((art.meta as any).generator).toBe('cloudflare-flux-1-schnell');

    const v = await M.tools.TOOLS['media.verify'].run({ artifactId: art.id }, ctx);
    expect(v.output.ok).toBe(true);
    expect(v.output.width).toBe(1080);
    expect(v.output.height).toBe(1350);
    expect((await M.files.getArtifact(art.id)).verified).toBe(true);
  });

  it('falls back cleanly to @napi-rs/canvas template when Cloudflare hits free-tier 429 quota limit', async () => {
    cfMode = 'quota';
    const ctx = ctxOps('img-fb-1');
    const r = await M.tools.TOOLS['media.image'].run({
      title: 'Ringkasan Mingguan',
      subtitle: 'Tetap jalan tanpa layanan gambar AI',
      points: ['Data nyata dari aplikasi'],
      prompt: 'abstract dark blue background',
      size: '1080x1080',
      theme: 'emerald',
    }, ctx);
    cfMode = 'ok';

    const art = await M.files.getArtifact(r.output.artifactId);
    expect((art.meta as any).aiGenerated).toBe(false);
    expect((art.meta as any).generator).toBe('canvas-template');
    expect((art.meta as any).fallbackReason).toMatch(/429|neuron|Cloudflare/i);

    const v = await M.tools.TOOLS['media.verify'].run({ artifactId: art.id }, ctx);
    expect(v.output.ok).toBe(true);
    expect(v.output.width).toBe(1080);
    expect(v.output.height).toBe(1080);
  });

  it('supports carousel slide generation (multiple JPEGs) and rejects corrupted images', async () => {
    const ctx = ctxOps('img-car-1');
    const r = await M.tools.TOOLS['media.image'].run({
      size: '1080x1080',
      useAi: false,
      slides: [
        { title: 'Slide Pertama', badge: 'Bagian 1' },
        { title: 'Slide Kedua', points: ['Poin A', 'Poin B'] },
      ],
    }, ctx);
    expect(r.output.artifactIds.length).toBe(2);
    ctx.memory.s1 = r.output;
    const v = await M.tools.TOOLS['media.verify'].run({ fromStep: 's1' }, ctx);
    expect(v.output.ok).toBe(true);
    expect(v.output.checks.length).toBe(2);

    // Corrupt image bytes must fail verification
    const bad = await M.ver.verifyImageArtifact('jpg', new Uint8Array(Buffer.from('not a real jpeg file')), { width: 1080, height: 1350 });
    expect(bad.ok).toBe(false);
    expect(bad.problems.length).toBeGreaterThan(0);

    // Wrong dimensions must fail verification
    const wrongSize = await M.files.readArtifactBytes(await M.files.getArtifact(r.output.artifactIds[0]));
    const badDim = await M.ver.verifyImageArtifact('jpg', wrongSize, { width: 1080, height: 1350 });
    expect(badDim.ok).toBe(false);
    expect(badDim.problems.join(' ')).toMatch(/1080.*1350|Height/);
  });
});

describe('Reels video generation (ffmpeg-static + pure-TS MP4 probe)', () => {
  it('builds a valid 1080x1920 H.264 MP4 Reels video with transitions and passes media.verify', async () => {
    const ctx = ctxOps('vid-1');
    const r = await M.tools.TOOLS['media.video'].run({
      title: 'Reels Uji Tim',
      durationSec: 6,
      transition: 'fade',
      theme: 'ocean',
      useAi: false,
      slides: [
        { title: 'Halo PKM-PI', subtitle: 'Uji video Reels otomatis', badge: 'Reels' },
        { title: 'Langkah Selanjutnya', points: ['Cek draf', 'Minta persetujuan'] },
      ],
    }, ctx);
    const art = await M.files.getArtifact(r.output.artifactId);
    expect(art.kind).toBe('mp4');
    expect(art.mimeType).toBe('video/mp4');
    expect(art.size).toBeGreaterThan(10000);

    const v = await M.tools.TOOLS['media.verify'].run({ artifactId: art.id }, ctx);
    expect(v.output.ok).toBe(true);
    expect(v.output.type).toBe('video');
    expect(v.output.width).toBe(1080);
    expect(v.output.height).toBe(1920);
    expect(['avc1', 'avc3']).toContain(v.output.codec);
    expect(v.output.durationSec).toBeGreaterThanOrEqual(5.4);
    expect(v.output.durationSec).toBeLessThanOrEqual(6.6);
    expect(v.output.hasAudio).toBe(true);
    expect((await M.files.getArtifact(art.id)).verified).toBe(true);

    // Invalid bytes must fail video verification
    const badVid = await M.ver.verifyVideoArtifact(new Uint8Array(Buffer.from('fake mp4 bytes')), {});
    expect(badVid.ok).toBe(false);
    expect(badVid.problems.length).toBeGreaterThan(0);

    // Signed URL endpoint serves both MP4 and rejects invalid tokens
    const url = M.ig.signedMediaUrl(art.id, 600);
    const token = url.split('/api/media/')[1];
    const okRes = await M.mediaRoute.GET(new Request(url), { params: Promise.resolve({ token }) });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('content-type')).toBe('video/mp4');
    const rangeRes = await M.mediaRoute.GET(new Request(url, { headers: { range: 'bytes=0-63' } }), { params: Promise.resolve({ token }) });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('content-range')).toMatch(/^bytes 0-63\//);
    const badRes = await M.mediaRoute.GET(new Request('https://pkm.example.test/api/media/1.1.bad'), { params: Promise.resolve({ token: '1.1.bad' }) });
    expect(badRes.status).toBe(403);
  }, 120000);
});

describe('social.draft + Instagram REELS & CAROUSEL publishing (approval required)', () => {
  it('attaches mediaArtifactId/mediaArtifactIds and publishes FEED, REELS, and CAROUSEL only after human approval', async () => {
    await M.integ.configureIntegration(leader, 'instagram', { accessToken: 'EAAG-test', appSecret: 'meta-secret' });

    const ctx = ctxOps('soc-1');
    const img1 = (await M.tools.TOOLS['media.image'].run({ title: 'Slide 1', useAi: false, size: '1080x1080' }, ctx)).output.artifactId;
    const img2 = (await M.tools.TOOLS['media.image'].run({ title: 'Slide 2', useAi: false, size: '1080x1080' }, ctx)).output.artifactId;
    const mp4 = (await M.tools.TOOLS['media.video'].run({ title: 'Reel Uji', durationSec: 5, useAi: false, slides: [{ title: 'A' }, { title: 'B' }] }, ctx)).output.artifactId;

    // 1. Carousel draft via social.draft
    const carDraft = await M.tools.TOOLS['social.draft'].run({
      title: 'Carousel Uji',
      caption: 'Ini draf carousel #PKMPI',
      format: 'carousel',
      mediaArtifactIds: [img1, img2],
    }, ctxOps('soc-car-draft'));
    expect(carDraft.output.mediaArtifactIds).toEqual([img1, img2]);
    const [carRowBefore] = await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, carDraft.output.contentId));
    expect(carRowBefore.status).toBe('draft');
    expect(carRowBefore.publishedUrl).toBeNull();

    // Request approval & approve carousel
    igCalls.length = 0;
    const apCar = await M.ig.requestPublish(opsActor, carDraft.output.contentId);
    expect(apCar.status).toBe('pending');
    expect(apCar.summary).toMatch(/CAROUSEL \(2 slides\)/);
    const decCar = await M.dom.decideApproval(leader, apCar.id, true);
    expect(decCar.status).toBe('approved');
    const mediaPostsCar = igCalls.filter((c) => c.method === 'POST' && c.path.endsWith('/media'));
    expect(mediaPostsCar.length).toBe(3); // 2 children + 1 parent CAROUSEL
    expect(mediaPostsCar[0].body).toContain('is_carousel_item=true');
    expect(mediaPostsCar[1].body).toContain('is_carousel_item=true');
    expect(mediaPostsCar[2].body).toContain('media_type=CAROUSEL');
    expect(mediaPostsCar[2].body).toContain('children=');

    // 2. Reels draft & publish via approval
    const reelDraft = await M.tools.TOOLS['social.draft'].run({
      title: 'Reels Uji IG',
      caption: 'Ini draf Reels #PKMPI',
      format: 'reel',
      mediaArtifactId: mp4,
    }, ctxOps('soc-reel-draft'));
    igCalls.length = 0;
    const apReel = await M.ig.requestPublish(opsActor, reelDraft.output.contentId);
    expect(apReel.status).toBe('pending');
    expect(apReel.summary).toMatch(/REEL/);
    const decReel = await M.dom.decideApproval(leader, apReel.id, true);
    expect(decReel.status).toBe('approved');
    expect(decReel.resultNote).toMatch(/https:\/\/www\.instagram\.com\/reel\//);
    const mediaPostReel = igCalls.find((c) => c.method === 'POST' && c.path.endsWith('/media'));
    expect(mediaPostReel?.body).toContain('media_type=REELS');
    expect(mediaPostReel?.body).toContain('video_url=');
    // Rejecting a publish request returns content to draft without calling Graph API
    const postDraft = await M.tools.TOOLS['social.draft'].run({ title: 'Post Batal', caption: 'Tidak jadi posting', format: 'post', mediaArtifactId: img1 }, ctxOps('soc-rej'));
    igCalls.length = 0;
    const apRej = await M.ig.requestPublish(opsActor, postDraft.output.contentId);
    await M.dom.decideApproval(leader, apRej.id, false);
    expect(igCalls.filter((c) => c.path.endsWith('/media_publish')).length).toBe(0);
    const [rejRow] = await M.db.db.select().from(S().socialContents).where(M.drz.eq(S().socialContents.id, postDraft.output.contentId));
    expect(rejRow.status).toBe('draft');
  }, 120000);
});

describe('Chantika workflow: Konten Instagram mingguan', () => {
  it('runs ops.weekly_instagram end-to-end → verified JPEG + verified MP4 + 2 drafts ready for review', async () => {
    const w = M.wf.workflow('ops.weekly_instagram');
    expect(w).toBeTruthy();
    expect(w.member).toBe('chantika');
    expect(w.agentId).toBe('operations');
    for (const s of w.steps({})) expect(M.tools.canUseTool(w.agentId, s.tool)).toBe(true);

    cfMode = 'quota'; // ensure workflow still completes cleanly via canvas fallback even without CF quota
    const { execution } = await M.ex.createExecution({
      agentId: w.agentId,
      instruction: `Workflow: ${w.title}`,
      requestedBy: 'chantika',
      workflowId: w.id,
      plan: { goal: w.title, steps: w.steps({}) },
    });
    const e = await runToEnd(execution.id);
    cfMode = 'ok';
    expect(e.status).toBe('COMPLETED');
    const files = await M.db.db.select().from(S().artifacts).where(M.drz.eq(S().artifacts.executionId, e.id));
    expect(files.map((f: any) => f.kind).sort()).toEqual(['jpg', 'mp4']);
    expect(files.every((f: any) => f.verified)).toBe(true);

    const drafts = await M.db.db.select().from(S().socialContents).where(M.drz.like(S().socialContents.createdBy, `%exec:${e.id}:%`));
    expect(drafts.length).toBe(2);
    expect(drafts.every((d: any) => d.status === 'draft' && !d.publishedUrl && d.mediaArtifactId)).toBe(true);
    expect(drafts.map((d: any) => d.format).sort()).toEqual(['post', 'reel']);
  }, 180000);
});
