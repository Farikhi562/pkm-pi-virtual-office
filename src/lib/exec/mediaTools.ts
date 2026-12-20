/**
 * 5.0 media tools for the social-media agents (Raka / Lumi): compose → image / carousel / reel → verify → draft.
 * Nothing here publishes: drafts land in Social Media and posting still needs a person's approval (Approvals).
 *
 * Rules enforced in code (not only in prompts):
 *  - the AI image service paints an abstract background only (no people, text or logos); all words are drawn from project data;
 *  - numbers / years / institution names that are not present in the sources are removed from AI-written text;
 *  - every media file carries an "AI-generated" marker (JPEG comment / MP4 comment tag + artifact meta);
 *  - only media that passed media.verify can be attached to a draft.
 * This file imports only TYPES from ./tools (tools.ts registers these tools), so there is no import cycle.
 */
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { managedGenerate } from '@/lib/llm/managed';
import { artCode, getArtifact, readArtifactBytes, saveArtifact } from '@/lib/files';
import { generateAiBackground, ImageGenUnavailable } from '@/lib/media/imagegen';
import { FEED_SIZES, REEL_SIZE, renderCard, verifyJpeg, withJpegComment, type SizeKey } from '@/lib/media/render';
import { buildReel, probeVideo, videoMaxBytes } from '@/lib/media/video';
import type { ToolDef } from './tools';

const lang = () => ((process.env.AGENT_LANGUAGE ?? 'id') === 'en' ? 'Write in English.' : 'Tulis dalam Bahasa Indonesia.');
const slugify = (s: string) => s.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_').slice(0, 50) || 'konten';
const AI_MARK = 'AI-generated (PKM-PI Virtual Office) — dibuat dengan bantuan AI, perlu ditinjau manusia';

// ---------------------------------------------------------------- fact guard
const INSTITUTIONS = /\b(PIMNAS|Kemdikbud(?:ristek)?|Kemendikti(?:saintek)?|Belmawa|Dikti|Mendikbud|Menteri|Presiden|Gubernur|Walikota|Bupati|Rektor|Dekan)\b/gi;
/** Splits text into lines/sentences and drops those that mention numbers, years or institutions that are not in the allowed sources. */
export function scrubUnsupported(lines: string[], allowedText: string): { kept: string[]; dropped: string[] } {
  const allow = allowedText.toLowerCase();
  const digits = new Set(allow.match(/\d+/g) ?? []);
  const kept: string[] = []; const dropped: string[] = [];
  for (const l of lines) {
    const nums = (l.match(/\d+/g) ?? []).filter((n) => n.length >= 2);
    const badNum = nums.some((n) => !digits.has(n));
    const badInst = (l.match(INSTITUTIONS) ?? []).some((w) => !allow.includes(w.toLowerCase()));
    (badNum || badInst ? dropped : kept).push(l);
  }
  return { kept, dropped };
}

async function brandName() {
  const [p] = await db.select().from(schema.project).limit(1);
  return (p?.name || 'PKM-PI').slice(0, 40);
}
const composeOf = (ctx: { memory: Record<string, any>; stepTypes?: Record<string, string> }, key?: string) => {
  const c = key ? ctx.memory[key] : undefined;
  const sourceType = key ? (ctx.stepTypes?.[key] ?? c?.type) : undefined;
  if (sourceType !== 'social.compose' || !c?.title || !c?.caption || !c?.headline || !Array.isArray(c?.points) || !Array.isArray(c?.slides)) throw new Error(`Step ${key ?? '(none)'} is not a social.compose result.`);
  return c as { type: 'social.compose'; title: string; caption: string; headline: string; points: string[]; slides: { heading: string; body?: string }[]; imagePrompt: string };
};

// ---------------------------------------------------------------- social.compose
const composeSchema = z.object({
  title: z.string().min(3).max(150), caption: z.string().min(5).max(2200), headline: z.string().min(3).max(90),
  points: z.array(z.string().min(2).max(120)).min(2).max(5),
  slides: z.array(z.object({ heading: z.string().min(2).max(80), body: z.string().max(160).optional() })).min(2).max(6),
  imagePrompt: z.string().min(5).max(300),
});
const socialCompose: ToolDef<{ brief: string; use?: string[]; slides?: number }> = {
  name: 'social.compose', agents: ['operations', 'coordinator'],
  description: 'Write the words for one Instagram content piece (title, caption, headline, key points, reel/carousel slides, a background idea) from earlier steps (project data). Output feeds media.image / media.carousel / media.video / social.draft. Uses only the sources: numbers, years, dates and institution names that are not in the sources are removed automatically.',
  example: { brief: 'Update mingguan tim untuk Instagram: apa yang sudah dikerjakan dan apa selanjutnya.', use: ['s1', 's2'], slides: 4 },
  schema: z.object({ brief: z.string().min(5).max(1500), use: z.array(z.string()).max(10).optional(), slides: z.number().int().min(2).max(6).optional() }),
  run: async (i, ctx) => {
    const keys = (i.use?.length ? i.use : Object.keys(ctx.memory)).filter((k) => ctx.memory[k] !== undefined);
    if (!keys.length) throw new Error('social.compose needs at least one earlier step with project data.');
    const n = i.slides ?? 4;
    const sources = keys.map((k) => `### SOURCE ${k}\n${JSON.stringify(ctx.memory[k]).slice(0, Math.floor(12000 / keys.length))}`).join('\n\n');
    const res = await managedGenerate({
      system: `You are ${ctx.agentId}, the social-media employee of a student team (PKM-PI). Write Instagram content ONLY from the sources and the team's request. Never invent numbers, dates, years, competition stages, ministry/university/institution names, partner names, quotations or achievements that are not in the sources. If the data is thin, write modestly about what is really there. Keep a friendly, youthful but professional tone. ${lang()} Answer with ONE JSON object only (no markdown fence): {"title": short internal title, "caption": Instagram caption with line breaks and 3-6 hashtags (max 1500 characters), "headline": image headline (max 70 characters), "points": 2-4 short bullets for the image (max 90 characters each), "slides": exactly ${n} objects {"heading","body"} for a reel/carousel (first = hook, last = call to action), "imagePrompt": English description of an ABSTRACT background mood (colours and shapes only, no people, no text)}.`,
      prompt: `TEAM REQUEST: ${ctx.instruction}\n\nCONTENT BRIEF: ${i.brief}\n\nSOURCES:\n${sources}`,
      maxTokens: 1800, temperature: 0.4,
    }, { priority: ctx.memory?._autonomous ? (ctx.memory?._priority ?? 'creative') : 'user_request' });
    const m = /\{[\s\S]*\}/.exec(res.text.replace(/```(?:json)?/g, ''));
    if (!m) throw new Error('The AI did not return JSON for the content. Retrying may help.');
    let raw: any; try { raw = JSON.parse(m[0]); } catch { throw new Error('The AI returned invalid JSON for the content.'); }
    const parsed = composeSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`Content has the wrong shape: ${parsed.error.issues.slice(0, 2).map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`);
    const v = parsed.data;
    const allowed = `${sources}\n${ctx.instruction}\n${i.brief}`;
    const dropped: string[] = [];
    const cap = scrubUnsupported(v.caption.split('\n'), allowed); dropped.push(...cap.dropped);
    const pts = scrubUnsupported(v.points, allowed); dropped.push(...pts.dropped);
    const sl = v.slides.map((s) => { const t = scrubUnsupported([s.heading, s.body ?? ''].filter(Boolean), allowed); dropped.push(...t.dropped); return { heading: t.kept[0] ?? '', body: s.body && t.kept.includes(s.body) ? s.body : undefined }; }).filter((s) => s.heading);
    const head = scrubUnsupported([v.headline, v.title], allowed); dropped.push(...head.dropped);
    const caption = cap.kept.join('\n').trim();
    if (caption.length < 5 || pts.kept.length < 1 || sl.length < 2 || !head.kept.length) throw new Error(`After removing unsupported facts (${dropped.slice(0, 3).join(' | ')}) too little content remained. Add project data and retry.`);
    const out = { type: 'social.compose' as const, title: (head.kept[1] ?? head.kept[0]).slice(0, 150), caption, headline: head.kept[0].slice(0, 90), points: pts.kept, slides: sl, imagePrompt: v.imagePrompt, removedUnsupported: dropped, provider: res.provider, model: res.model };
    return { output: out, summary: `Content "${out.title}" written (${caption.length} caption chars, ${sl.length} slides)${dropped.length ? ` — ${dropped.length} unsupported line(s) removed` : ''} with ${res.provider}/${res.model}` };
  },
};

// ---------------------------------------------------------------- shared card maker
type Mode = 'auto' | 'ai' | 'template';
const DEFAULT_BG_PROMPT = 'deep blue and violet gradient background with soft overlapping circles and geometric shapes';
async function background(mode: Mode, prompt: string | undefined) {
  if (mode === 'template') return { bg: null as Uint8Array | null, usedAi: false, model: null as string | null, fallbackReason: null as string | null };
  try { const r = await generateAiBackground(prompt || DEFAULT_BG_PROMPT); return { bg: r.bytes, usedAi: true, model: r.model, fallbackReason: null as string | null }; }
  catch (e: any) {
    if (mode === 'ai' || !(e instanceof ImageGenUnavailable)) throw e;
    return { bg: null, usedAi: false, model: null, fallbackReason: e.message };   // auto → canvas template (no AI)
  }
}
const marker = (usedAi: boolean) => `${AI_MARK}${usedAi ? '; latar dibuat model gambar AI' : '; teks ditulis AI, grafis template'}`;

// ---------------------------------------------------------------- media.image
const imageSchema = z.object({
  fromStep: z.string().optional(), title: z.string().min(2).max(120).optional(), points: z.array(z.string().max(120)).max(5).optional(), kicker: z.string().max(40).optional(),
  size: z.enum(['1080x1350', '1080x1080']).optional(), mode: z.enum(['auto', 'ai', 'template']).optional(), imagePrompt: z.string().max(300).optional(),
});
const mediaImage: ToolDef<z.infer<typeof imageSchema>> = {
  name: 'media.image', agents: ['operations', 'coordinator'],
  description: 'Make an Instagram feed image (JPEG 1080x1350 or 1080x1080) in the team brand: headline + bullet points + team name. mode "auto" (default) paints an AI background with the free Cloudflare service and falls back to the plain canvas template if the service is unavailable; "template" never uses AI. Use fromStep pointing at a social.compose step, or give title/points yourself. Returns artifactId.',
  example: { fromStep: 'compose', size: '1080x1350', mode: 'auto' }, schema: imageSchema,
  run: async (i, ctx) => {
    const c = i.fromStep ? composeOf(ctx, i.fromStep) : null;
    const title = i.title ?? c?.headline; if (!title) throw new Error('media.image needs a title or fromStep.');
    const size: SizeKey = i.size ?? '1080x1350'; const mode: Mode = i.mode ?? 'auto';
    const bg = await background(mode, i.imagePrompt ?? c?.imagePrompt);
    const jpeg = await renderCard({ size, title, kicker: i.kicker ?? 'PKM-PI', points: i.points ?? c?.points, brandName: await brandName(), background: bg.bg, aiBackground: bg.usedAi });
    const bytes = withJpegComment(jpeg, marker(bg.usedAi));
    const a = await saveArtifact(bytes, { title: `Gambar IG: ${title}`.slice(0, 190), fileName: `ig_${slugify(title)}_${size}.jpg`, source: 'generated', agentId: ctx.agentId, executionId: ctx.executionId, kind: 'jpg', maxBytes: 8 * 1024 * 1024,
      meta: { aiGenerated: true, aiParts: bg.usedAi ? 'text+background' : 'text', imageModel: bg.model, size, mode, fallbackReason: bg.fallbackReason } });
    return { output: { type: 'media.image', artifactId: a.id, size, usedAi: bg.usedAi, fallbackReason: bg.fallbackReason }, artifacts: [a.id], summary: `${artCode(a.id)} image ${size} ${bg.usedAi ? 'with AI background' : `from canvas template${bg.fallbackReason ? ` (AI unavailable: ${bg.fallbackReason})` : ''}`}` };
  },
};

// ---------------------------------------------------------------- media.carousel
const carouselSchema = z.object({ fromStep: z.string(), size: z.enum(['1080x1350', '1080x1080']).optional(), mode: z.enum(['auto', 'ai', 'template']).optional() });
const mediaCarousel: ToolDef<z.infer<typeof carouselSchema>> = {
  name: 'media.carousel', agents: ['operations', 'coordinator'],
  description: 'Make a carousel (2–6 JPEG images) from the slides of a social.compose step. One AI background (if available) is shared by all slides. Returns artifactIds.',
  example: { fromStep: 'compose', size: '1080x1350' }, schema: carouselSchema,
  run: async (i, ctx) => {
    const c = composeOf(ctx, i.fromStep); const size: SizeKey = i.size ?? '1080x1350'; const brand = await brandName();
    const bg = await background(i.mode ?? 'auto', c.imagePrompt);
    const ids: number[] = [];
    for (let k = 0; k < c.slides.length; k++) {
      const s = c.slides[k];
      const jpeg = await renderCard({ size, title: s.heading, points: s.body ? [s.body] : undefined, kicker: k === 0 ? c.title.slice(0, 40) : 'PKM-PI', brandName: brand, background: bg.bg, aiBackground: bg.usedAi, page: { n: k + 1, of: c.slides.length } });
      const a = await saveArtifact(withJpegComment(jpeg, marker(bg.usedAi)), { title: `Carousel ${k + 1}/${c.slides.length}: ${s.heading}`.slice(0, 190), fileName: `ig_carousel_${slugify(c.title)}_${k + 1}.jpg`, source: 'generated', agentId: ctx.agentId, executionId: ctx.executionId, kind: 'jpg', maxBytes: 8 * 1024 * 1024,
        meta: { aiGenerated: true, aiParts: bg.usedAi ? 'text+background' : 'text', imageModel: bg.model, size, carouselIndex: k + 1, carouselOf: c.slides.length } });
      ids.push(a.id);
    }
    return { output: { type: 'media.carousel', artifactIds: ids, artifactId: ids[0], size, usedAi: bg.usedAi, fallbackReason: bg.fallbackReason }, artifacts: ids, summary: `Carousel of ${ids.length} images (${ids.map(artCode).join(', ')}) ${bg.usedAi ? 'with AI background' : 'from canvas template'}` };
  },
};

// ---------------------------------------------------------------- media.video
const videoSchema = z.object({ fromStep: z.string(), durationSec: z.number().min(5).max(30).optional(), mode: z.enum(['auto', 'ai', 'template']).optional() });
const mediaVideo: ToolDef<z.infer<typeof videoSchema>> = {
  name: 'media.video', agents: ['operations', 'coordinator'],
  description: 'Make a Reels video (MP4 H.264 1080x1920, 5–30 s, cross-fade transitions) from the slides of a social.compose step. Rendered on the server with ffmpeg — no external video service. Default mode is "template" (no AI image quota used); "auto" adds one AI background. Returns artifactId.',
  example: { fromStep: 'compose', durationSec: 15 }, schema: videoSchema,
  run: async (i, ctx) => {
    const c = composeOf(ctx, i.fromStep); const dur = i.durationSec ?? 15; const brand = await brandName();
    const slides = c.slides.slice(0, Math.max(2, Math.min(c.slides.length, Math.floor(dur / 2.2))));
    const bg = await background(i.mode ?? 'template', c.imagePrompt);
    const frames: Uint8Array[] = [];
    for (let k = 0; k < slides.length; k++) {
      const s = slides[k];
      frames.push(await renderCard({ size: REEL_SIZE, title: s.heading, points: s.body ? [s.body] : undefined, kicker: k === 0 ? c.title.slice(0, 40) : 'PKM-PI', brandName: brand, background: bg.bg, aiBackground: bg.usedAi, page: { n: k + 1, of: slides.length } }));
    }
    const mp4 = await buildReel({ slides: frames, durationSec: dur, comment: marker(bg.usedAi), title: c.title });
    const a = await saveArtifact(mp4, { title: `Reel IG: ${c.title}`.slice(0, 190), fileName: `ig_reel_${slugify(c.title)}.mp4`, source: 'generated', agentId: ctx.agentId, executionId: ctx.executionId, kind: 'mp4', maxBytes: videoMaxBytes() + 300_000,
      meta: { aiGenerated: true, aiParts: bg.usedAi ? 'text+background' : 'text', imageModel: bg.model, durationSec: dur, slides: slides.length, size: REEL_SIZE } });
    return { output: { type: 'media.video', artifactId: a.id, durationSec: dur, slides: slides.length, usedAi: bg.usedAi, fallbackReason: bg.fallbackReason }, artifacts: [a.id], summary: `${artCode(a.id)} reel ${dur}s, ${slides.length} slides, ${(mp4.byteLength / 1e6).toFixed(2)} MB` };
  },
};

// ---------------------------------------------------------------- media.verify
export async function verifyMediaArtifact(id: number) {
  const a = await getArtifact(id); const bytes = await readArtifactBytes(a); const meta: any = a.meta ?? {};
  let v: any;
  if (a.kind === 'jpg') {
    const expected = meta.size ? [String(meta.size).split('x').map(Number)] : FEED_SIZES.map((s) => s.split('x').map(Number));
    const r = await verifyJpeg(bytes, expected); const problems = [...r.problems];
    if (meta.aiGenerated && !/AI-generated/i.test(r.comment ?? '')) problems.push('AI-generated marker missing in the file');
    v = { ok: problems.length === 0, kind: 'image', width: r.width, height: r.height, comment: r.comment, problems };
  } else if (a.kind === 'mp4') {
    const r = await probeVideo(bytes); const problems = [...r.problems];
    if (meta.aiGenerated && !/AI-generated/i.test(r.comment ?? '')) problems.push('AI-generated marker missing in the file');
    v = { ok: problems.length === 0, kind: 'video', durationSec: Number(r.durationSec.toFixed(2)), width: r.width, height: r.height, codec: r.codec, profile: r.profile, pixFmt: r.pixFmt, fps: r.fps, hasAudio: r.hasAudio, decodeOk: r.decodeOk, sizeBytes: r.size, comment: r.comment, problems };
  } else v = { ok: false, problems: [`${artCode(a.id)} is a ${a.kind} file, not Instagram media`] };
  await db.update(schema.artifacts).set({ verified: v.ok, verification: v }).where(eq(schema.artifacts.id, a.id));
  return { a, v };
}
const verifySchema = z.object({ artifactId: z.number().int().optional(), fromStep: z.string().optional() });
const mediaVerify: ToolDef<z.infer<typeof verifySchema>> = {
  name: 'media.verify', agents: 'all',
  description: 'Re-open a generated image / reel and check it for real: image opens and has the right size and is not blank; video is probed (duration, resolution, H.264, yuv420p, audio track) and fully decoded; AI-generated marker present. Only verified media can be attached to a draft.',
  example: { fromStep: 's4' }, schema: verifySchema,
  run: async (i, ctx) => {
    const src = ctx.memory[i.fromStep ?? ''];
    const ids: number[] = i.artifactId ? [i.artifactId] : (src?.artifactIds ?? (src?.artifactId ? [src.artifactId] : []));
    if (!ids.length) throw new Error('No media to verify.');
    const items: any[] = [];
    for (const id of ids) { const { a, v } = await verifyMediaArtifact(Number(id)); items.push({ artifactId: a.id, ...v }); }
    const ok = items.every((x) => x.ok);
    const text = items.map((x) => x.ok ? `${artCode(x.artifactId)} verified (${x.kind === 'video' ? `${x.durationSec}s ${x.width}x${x.height} ${x.codec}, decodes OK` : `${x.width}x${x.height}, opens OK`})` : `${artCode(x.artifactId)} has problems: ${x.problems.join('; ')}`).join(' · ');
    return { output: { ok, items, problems: items.flatMap((x) => x.problems) }, summary: text };
  },
};

// ---------------------------------------------------------------- attaching media to a draft
export type DraftFormat = 'post' | 'reel' | 'story' | 'carousel';
export async function resolveDraftMedia(format: DraftFormat | undefined, ids: number[]): Promise<{ format: DraftFormat; ids: number[] }> {
  if (!ids.length) return { format: format ?? 'post', ids: [] };
  const rows = await Promise.all(ids.map((id) => getArtifact(id)));
  const f: DraftFormat = format ?? (rows[0].kind === 'mp4' ? 'reel' : rows.length > 1 ? 'carousel' : 'post');
  const bad = rows.filter((r) => !r.verified);
  if (bad.length) throw new Error(`${bad.map((r) => artCode(r.id)).join(', ')} not verified yet — run media.verify before attaching media to a draft.`);
  if (f === 'reel' && !(rows.length === 1 && rows[0].kind === 'mp4')) throw new Error('A reel needs exactly one MP4 video.');
  if (f === 'carousel' && !(rows.length >= 2 && rows.length <= 10 && rows.every((r) => r.kind === 'jpg'))) throw new Error('A carousel needs 2–10 JPEG images.');
  if (f === 'post' && !(rows.length === 1 && rows[0].kind === 'jpg')) throw new Error('A feed post needs exactly one JPEG image.');
  return { format: f, ids };
}

export const MEDIA_TOOLS: ToolDef[] = [socialCompose, mediaImage, mediaCarousel, mediaVideo, mediaVerify].map((t) => t as ToolDef);
