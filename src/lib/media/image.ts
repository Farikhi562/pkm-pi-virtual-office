/**
 * Image generation for Instagram content:
 *  1. Primary (optional, FREE tier only): Cloudflare Workers AI `@cf/black-forest-labs/flux-1-schnell`
 *     - 10,000 Neurons/day free (resets 00:00 UTC), no credit card required; fails cleanly when exhausted (no auto-billing).
 *     - Account ID & API Token are stored AES-256-GCM encrypted in `app_settings` (key: `imagegen`), matching `webSettings`.
 *  2. Always-available fallback: server-side branded graphic template drawn with `@napi-rs/canvas`.
 * Output is JPEG (1080x1350 or 1080x1080; also 1080x1920 for Reels slides) with crisp Indonesian text overlay.
 * Content safety: AI prompts forbid real people's faces/public figures, logos, trademarks, watermarks or embedded text.
 */
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { decryptSecret, encryptSecret, maskSecret } from '@/lib/crypto';

export type ImageSize = '1080x1350' | '1080x1080' | '1080x1920';
export type BrandTheme = 'brand' | 'emerald' | 'amber' | 'ocean' | 'slate';

export const CF_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const SETTINGS_KEY = 'imagegen';

export const SIZE_MAP: Record<ImageSize, { width: number; height: number }> = {
  '1080x1350': { width: 1080, height: 1350 },
  '1080x1080': { width: 1080, height: 1080 },
  '1080x1920': { width: 1080, height: 1920 },
};

const THEMES: Record<BrandTheme, { bg1: string; bg2: string; accent: string; accent2: string; pillBg: string; pillText: string; text: string; muted: string }> = {
  brand:   { bg1: '#0f172a', bg2: '#1e1b4b', accent: '#6366f1', accent2: '#38bdf8', pillBg: 'rgba(99,102,241,0.28)', pillText: '#c7d2fe', text: '#f8fafc', muted: 'rgba(226,232,240,0.82)' },
  emerald: { bg1: '#064e3b', bg2: '#0f172a', accent: '#10b981', accent2: '#facc15', pillBg: 'rgba(16,185,129,0.28)', pillText: '#a7f3d0', text: '#f8fafc', muted: 'rgba(226,232,240,0.82)' },
  amber:   { bg1: '#451a03', bg2: '#1c1917', accent: '#f59e0b', accent2: '#fb7185', pillBg: 'rgba(245,158,11,0.28)', pillText: '#fde68a', text: '#fafaf9', muted: 'rgba(245,245,244,0.82)' },
  ocean:   { bg1: '#0c4a6e', bg2: '#0f172a', accent: '#0ea5e9', accent2: '#2dd4bf', pillBg: 'rgba(14,165,233,0.28)', pillText: '#bae6fd', text: '#f8fafc', muted: 'rgba(226,232,240,0.82)' },
  slate:   { bg1: '#111827', bg2: '#1f2937', accent: '#94a3b8', accent2: '#38bdf8', pillBg: 'rgba(148,163,184,0.24)', pillText: '#e2e8f0', text: '#f8fafc', muted: 'rgba(226,232,240,0.80)' },
};

// Safety suffix appended to every Cloudflare FLUX prompt.
const SAFETY_PROMPT_SUFFIX =
  'clean modern minimalist editorial illustration or abstract background, soft atmospheric lighting, NO human faces, NO portraits, NO public figures, NO logos, NO trademarks, NO copyrighted characters, NO watermarks, NO text or letters';

// ---------------- encrypted settings (matches src/lib/web/search.ts pattern) ----------------
export async function imageSettings(): Promise<{
  accountId: string | null;
  apiToken: string | null;
  enabled: boolean;
  lastOk?: string;
  lastError?: string;
}> {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, SETTINGS_KEY));
  const v: any = row?.value ?? {};
  let apiToken: string | null = null;
  try {
    apiToken = v.cfApiTokenEnc ? decryptSecret(v.cfApiTokenEnc) : (process.env.CLOUDFLARE_API_TOKEN || null);
  } catch {
    apiToken = null;
  }
  const accountId = (typeof v.cfAccountId === 'string' && v.cfAccountId.trim()) ? v.cfAccountId.trim() : (process.env.CLOUDFLARE_ACCOUNT_ID || null);
  return { accountId, apiToken, enabled: v.enabled !== false, lastOk: v.lastOk, lastError: v.lastError };
}

async function patchSettings(p: Record<string, any>) {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, SETTINGS_KEY));
  const value = { ...(row?.value as any ?? {}), ...p };
  await db.insert(schema.appSettings).values({ key: SETTINGS_KEY, value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
}

export async function saveImageSettings(input: { accountId?: string | null; apiToken?: string | null; enabled?: boolean }) {
  const p: Record<string, any> = {};
  if (input.accountId !== undefined) p.cfAccountId = input.accountId ? input.accountId.trim() : null;
  if (input.apiToken !== undefined) p.cfApiTokenEnc = input.apiToken ? encryptSecret(input.apiToken.trim()) : null;
  if (input.enabled !== undefined) p.enabled = input.enabled;
  await patchSettings(p);
}

export async function imageStatus() {
  const s = await imageSettings();
  const configured = !!(s.accountId && s.apiToken);
  return {
    enabled: s.enabled,
    configured,
    mode: configured && s.enabled ? `Cloudflare Workers AI (${CF_MODEL}, fallback template canvas)` : 'Template grafis @napi-rs/canvas saja (Cloudflare belum dikonfigurasi/mati)',
    accountId: s.accountId ? (s.accountId.length > 8 ? `${s.accountId.slice(0, 4)}…${s.accountId.slice(-4)}` : s.accountId) : null,
    token: maskSecret(s.apiToken),
    model: CF_MODEL,
    lastOk: s.lastOk ?? null,
    lastError: s.lastError ?? null,
  };
}

/** Reject prompts explicitly asking for real people's faces/public figures or copyrighted brands. */
export function sanitizePrompt(raw: string): string {
  let clean = raw.replace(/\s+/g, ' ').trim().slice(0, 1200);
  // Strip explicit face/portrait requests rather than letting them leak into generation.
  clean = clean.replace(/\b(portrait|selfie|close-up face|photorealistic person|celebrity|president|jokowi|prabowo|wajah orang|foto orang)\b/gi, 'abstract visual');
  return `${clean}, ${SAFETY_PROMPT_SUFFIX}`.slice(0, 1900);
}

// ---------------- Cloudflare Workers AI (official REST API, free tier) ----------------
export async function generateCloudflareImage(opts: { prompt: string; steps?: number; seed?: number }): Promise<{ bytes: Uint8Array; model: string; promptUsed: string }> {
  if (process.env.ALLOW_PAID_PROVIDERS === 'true' && process.env.LLM_FREE_ONLY === 'false') {
    // Even if env changes, this module only ever calls the free-tier model.
  }
  const s = await imageSettings();
  if (!s.enabled) throw new Error('Cloudflare Workers AI image generation is switched off.');
  if (!s.accountId || !s.apiToken) throw new Error('Cloudflare Account ID / API Token not configured.');
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(s.accountId)) throw new Error('Invalid Cloudflare Account ID format.');

  const promptUsed = sanitizePrompt(opts.prompt);
  const steps = Math.max(1, Math.min(8, Math.round(opts.steps ?? 4)));
  const body: Record<string, any> = { prompt: promptUsed, steps };
  if (typeof opts.seed === 'number' && Number.isFinite(opts.seed)) body.seed = Math.round(opts.seed);

  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(s.accountId)}/ai/run/${CF_MODEL}`;
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${s.apiToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });

  const j: any = await r.json().catch(() => null);
  if (!r.ok || !j?.success || !j?.result?.image) {
    const errText = j?.errors?.map((e: any) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).join('; ') || `HTTP ${r.status}`;
    await patchSettings({ lastError: `${new Date().toISOString()} ${errText.slice(0, 300)}` }).catch(() => {});
    throw Object.assign(new Error(`Cloudflare Workers AI error: ${errText}`), { status: r.status });
  }

  const rawB64 = String(j.result.image).replace(/^data:image\/[a-z]+;base64,/i, '');
  const bytes = new Uint8Array(Buffer.from(rawB64, 'base64'));
  if (bytes.byteLength < 1024) throw new Error('Cloudflare Workers AI returned an empty or invalid image.');

  await patchSettings({ lastOk: new Date().toISOString() }).catch(() => {});
  return { bytes, model: CF_MODEL, promptUsed };
}

export async function testImageProvider(): Promise<{ ok: boolean; model: string; bytes: number; message: string }> {
  const r = await generateCloudflareImage({ prompt: 'minimalist deep blue geometric wave gradient background for university technology project', steps: 2 });
  return { ok: true, model: r.model, bytes: r.bytes.byteLength, message: `Cloudflare Workers AI (${r.model}) works (${Math.round(r.bytes.byteLength / 1024)} kB).` };
}

// ---------------- Branded graphic renderer (@napi-rs/canvas) ----------------
export async function getTeamBrandLabel(): Promise<string> {
  try {
    const [p] = await db.select({ name: schema.project.name }).from(schema.project).limit(1);
    if (p?.name) return p.name.replace(/\s+/g, ' ').trim().slice(0, 60);
  } catch { /* fallback below when DB not available */ }
  return 'PKM-PI · Universitas Gunadarma';
}

function wrapText(ctx: any, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(cand).width <= maxWidth) {
      cur = cand;
    } else {
      if (cur) lines.push(cur);
      if (lines.length >= maxLines - 1) {
        // Fill last line and truncate cleanly if still overflowing.
        let last = w;
        while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) last = last.slice(0, -1);
        cur = w === last ? last : `${last}…`;
        break;
      }
      cur = w;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

function drawRoundedRect(ctx: any, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export interface BrandedCardOptions {
  size: ImageSize;
  title: string;
  subtitle?: string;
  points?: string[];
  badge?: string;
  footer?: string;
  brandLabel?: string;
  theme?: BrandTheme;
  slideIndex?: number;
  slideTotal?: number;
  backgroundBytes?: Uint8Array | null;
  aiGenerated?: boolean;
  outputFormat?: 'jpeg' | 'png';
  jpegQuality?: number;
}

export async function renderBrandedCard(opts: BrandedCardOptions): Promise<Uint8Array> {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const { width, height } = SIZE_MAP[opts.size];
  const theme = THEMES[opts.theme ?? 'brand'];
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  // 1. Background gradient
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, theme.bg1);
  grad.addColorStop(1, theme.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // 2. Optional background image (cover-cropped) + contrast scrim
  let drewBg = false;
  if (opts.backgroundBytes && opts.backgroundBytes.byteLength > 100) {
    try {
      const im = await loadImage(Buffer.from(opts.backgroundBytes));
      const scale = Math.max(width / im.width, height / im.height);
      const dw = im.width * scale;
      const dh = im.height * scale;
      ctx.drawImage(im, (width - dw) / 2, (height - dh) / 2, dw, dh);
      drewBg = true;
      // Dark translucent scrim so Indonesian text stays super crisp and readable
      const scrim = ctx.createLinearGradient(0, 0, 0, height);
      scrim.addColorStop(0, 'rgba(9, 13, 28, 0.72)');
      scrim.addColorStop(0.5, 'rgba(9, 13, 28, 0.62)');
      scrim.addColorStop(1, 'rgba(9, 13, 28, 0.88)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, width, height);
    } catch {
      drewBg = false;
    }
  }

  // 3. Geometric decorative accents (subtle modern visual identity, no copyrighted logos)
  if (!drewBg) {
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = theme.accent;
    ctx.beginPath();
    ctx.arc(width * 0.92, height * 0.14, width * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = theme.accent2;
    ctx.beginPath();
    ctx.arc(width * 0.08, height * 0.88, width * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Subtle dot grid
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    const gap = 60;
    for (let gx = 40; gx < width; gx += gap) {
      for (let gy = 40; gy < height; gy += gap) {
        ctx.beginPath();
        ctx.arc(gx, gy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  const pad = Math.round(width * 0.08);
  const contentW = width - pad * 2;
  const isTall = height >= 1900;
  const isSquare = height === width;

  // 4. Outer accent frame bar (top)
  const topGrad = ctx.createLinearGradient(0, 0, width, 0);
  topGrad.addColorStop(0, theme.accent);
  topGrad.addColorStop(1, theme.accent2);
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, width, 12);

  // 5. Header row: geometric team emblem + brand name + optional slide counter
  const headerY = isTall ? 120 : 72;
  const emblemSize = 48;
  ctx.save();
  drawRoundedRect(ctx, pad, headerY, emblemSize, emblemSize, 12);
  ctx.fillStyle = topGrad;
  ctx.fill();
  // Clean geometric diamond inside emblem
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(pad + emblemSize / 2, headerY + 11);
  ctx.lineTo(pad + emblemSize - 12, headerY + emblemSize / 2);
  ctx.lineTo(pad + emblemSize / 2, headerY + emblemSize - 11);
  ctx.lineTo(pad + 12, headerY + emblemSize / 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const brandText = (opts.brandLabel || 'PKM-PI · Universitas Gunadarma').slice(0, 56);
  ctx.fillStyle = theme.text;
  ctx.font = 'bold 26px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(brandText, pad + emblemSize + 18, headerY + emblemSize / 2);

  if (opts.slideIndex && opts.slideTotal && opts.slideTotal > 1) {
    const label = `${opts.slideIndex}/${opts.slideTotal}`;
    ctx.font = 'bold 22px sans-serif';
    const tw = ctx.measureText(label).width;
    drawRoundedRect(ctx, width - pad - tw - 32, headerY + 6, tw + 32, 36, 18);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fill();
    ctx.fillStyle = theme.text;
    ctx.fillText(label, width - pad - tw - 16, headerY + 24);
  }

  // 6. Content badge pill
  let y = headerY + emblemSize + (isTall ? 90 : isSquare ? 48 : 64);
  if (opts.badge) {
    const bTxt = opts.badge.toUpperCase().slice(0, 32);
    ctx.font = 'bold 22px sans-serif';
    const bw = Math.min(contentW, ctx.measureText(bTxt).width + 44);
    drawRoundedRect(ctx, pad, y, bw, 46, 23);
    ctx.fillStyle = theme.pillBg;
    ctx.fill();
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = theme.pillText;
    ctx.textBaseline = 'middle';
    ctx.fillText(bTxt, pad + 22, y + 23);
    y += 78;
  }

  // 7. Main headline (auto-fit font size)
  const cleanTitle = opts.title.replace(/\s+/g, ' ').trim();
  const baseFontSize = isTall ? 78 : isSquare ? 60 : 68;
  let titleSize = baseFontSize;
  let titleLines: string[] = [];
  for (let s = baseFontSize; s >= 38; s -= 4) {
    ctx.font = `bold ${s}px sans-serif`;
    const wrapped = wrapText(ctx, cleanTitle, contentW, 4);
    if (wrapped.length <= 3 || s <= 46) {
      titleSize = s;
      titleLines = wrapped;
      break;
    }
  }
  ctx.fillStyle = theme.text;
  ctx.textBaseline = 'top';
  ctx.font = `bold ${titleSize}px sans-serif`;
  const lineH = Math.round(titleSize * 1.18);
  for (const line of titleLines) {
    ctx.fillText(line, pad, y);
    y += lineH;
  }

  // Accent divider line
  y += 22;
  ctx.fillStyle = theme.accent2;
  drawRoundedRect(ctx, pad, y, 120, 7, 3.5);
  ctx.fill();
  y += 38;

  // 8. Optional subtitle
  if (opts.subtitle?.trim()) {
    const subFont = isTall ? 38 : isSquare ? 30 : 34;
    ctx.font = `${subFont}px sans-serif`;
    ctx.fillStyle = theme.muted;
    const subLines = wrapText(ctx, opts.subtitle, contentW, isTall ? 5 : 4);
    for (const line of subLines) {
      ctx.fillText(line, pad, y);
      y += Math.round(subFont * 1.35);
    }
    y += 28;
  }

  // 9. Optional bullet points (in subtle glass card)
  const pts = (opts.points ?? []).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 5);
  const footerTop = height - (isTall ? 170 : 120);
  if (pts.length && y + 120 < footerTop) {
    const ptFont = isTall ? 34 : isSquare ? 26 : 30;
    ctx.font = `${ptFont}px sans-serif`;
    const maxCardH = footerTop - y - 24;
    const wrappedPts = pts.map((p) => wrapText(ctx, p, contentW - 104, 2));
    const estH = wrappedPts.reduce((sum, ls) => sum + ls.length * Math.round(ptFont * 1.32) + 28, 44);
    const cardH = Math.min(maxCardH, estH);

    ctx.save();
    drawRoundedRect(ctx, pad, y, contentW, cardH, 24);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    let py = y + 32;
    for (const lines of wrappedPts) {
      const needed = lines.length * Math.round(ptFont * 1.32) + 22;
      if (py + needed > y + cardH - 12) break;
      // Bullet circle
      ctx.fillStyle = theme.accent2;
      ctx.beginPath();
      ctx.arc(pad + 42, py + Math.round(ptFont * 0.62), 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = theme.text;
      ctx.font = `${ptFont}px sans-serif`;
      for (const l of lines) {
        ctx.fillText(l, pad + 68, py);
        py += Math.round(ptFont * 1.32);
      }
      py += 20;
    }
  }

  // 10. Footer divider + CTA/note + AI-generated disclosure pill
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, footerTop);
  ctx.lineTo(width - pad, footerTop);
  ctx.stroke();

  const footerText = (opts.footer || 'Draf konten · Perlu ditinjau tim sebelum posting').slice(0, 72);
  ctx.fillStyle = theme.muted;
  ctx.font = '24px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(footerText, pad, footerTop + 44);

  if (opts.aiGenerated) {
    const tag = 'AI-generated';
    ctx.font = 'bold 20px sans-serif';
    const tw = ctx.measureText(tag).width;
    drawRoundedRect(ctx, width - pad - tw - 28, footerTop + 26, tw + 28, 36, 10);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(tag, width - pad - tw - 14, footerTop + 44);
  }

  if (opts.outputFormat === 'png') {
    return new Uint8Array(canvas.toBuffer('image/png'));
  }
  return new Uint8Array(canvas.toBuffer('image/jpeg', opts.jpegQuality ?? 88));
}

// ---------------- High-level creator (Cloudflare FLUX → canvas template fallback) ----------------
export interface CreateImageInput {
  prompt?: string;
  title: string;
  subtitle?: string;
  points?: string[];
  badge?: string;
  footer?: string;
  size?: ImageSize;
  theme?: BrandTheme;
  useAi?: boolean;
  steps?: number;
  slideIndex?: number;
  slideTotal?: number;
  brandLabel?: string;
}

export interface CreateImageResult {
  bytes: Uint8Array;
  width: number;
  height: number;
  generator: 'cloudflare-flux-1-schnell' | 'canvas-template';
  aiGenerated: boolean;
  disclosure: string;
  fallbackReason?: string;
  promptUsed?: string;
}

export async function createMediaImage(input: CreateImageInput): Promise<CreateImageResult> {
  const size: ImageSize = input.size ?? '1080x1350';
  const { width, height } = SIZE_MAP[size];
  const brandLabel = input.brandLabel ?? await getTeamBrandLabel();

  let bgBytes: Uint8Array | null = null;
  let aiGenerated = false;
  let generator: 'cloudflare-flux-1-schnell' | 'canvas-template' = 'canvas-template';
  let fallbackReason: string | undefined;
  let promptUsed: string | undefined;

  if (input.useAi !== false && input.prompt?.trim()) {
    try {
      const cf = await generateCloudflareImage({ prompt: input.prompt, steps: input.steps });
      bgBytes = cf.bytes;
      aiGenerated = true;
      generator = 'cloudflare-flux-1-schnell';
      promptUsed = cf.promptUsed;
    } catch (e: any) {
      fallbackReason = String(e?.message ?? e).slice(0, 240);
    }
  } else if (input.useAi === false) {
    fallbackReason = 'AI disabled by request (template only).';
  }

  const bytes = await renderBrandedCard({
    size,
    title: input.title,
    subtitle: input.subtitle,
    points: input.points,
    badge: input.badge,
    footer: input.footer,
    brandLabel,
    theme: input.theme ?? 'brand',
    slideIndex: input.slideIndex,
    slideTotal: input.slideTotal,
    backgroundBytes: bgBytes,
    aiGenerated,
    outputFormat: 'jpeg',
    jpegQuality: 88,
  });

  return {
    bytes,
    width,
    height,
    generator,
    aiGenerated,
    disclosure: aiGenerated ? 'AI-generated' : 'Template grafis (non-AI)',
    ...(fallbackReason ? { fallbackReason } : {}),
    ...(promptUsed ? { promptUsed } : {}),
  };
}

/** Extracts a concise headline + bullet points from markdown text (e.g. from a document.write step). */
export function extractCardContent(markdown: string, fallbackTitle: string): { title: string; subtitle: string; points: string[]; caption: string } {
  const lines = markdown.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const heading = lines.find((l) => /^#{1,2}\s+/.test(l))?.replace(/^#+\s*/, '').replace(/[*_`]/g, '').trim();
  const title = (heading || fallbackTitle).slice(0, 90);
  const bullets = lines
    .filter((l) => /^[-*•]\s+/.test(l))
    .map((l) => l.replace(/^[-*•]\s+/, '').replace(/[*_`]/g, '').replace(/\[[^\]]+\]/g, '').trim())
    .filter((l) => l.length >= 6 && l.length <= 160)
    .slice(0, 4);
  const prose = lines
    .filter((l) => !/^#|^[-*•]|^\||^---/.test(l))
    .map((l) => l.replace(/[*_`]/g, '').replace(/\[[^\]]+\]/g, '').trim())
    .filter((l) => l.length >= 15);
  const subtitle = (prose[0] ?? '').slice(0, 180);
  // Build clean Instagram caption text (max 2200 chars, no markdown table pipes/hashes).
  const captionLines = lines
    .filter((l) => !/^\|[-:\s|]+\|$/.test(l) && !/^---+$/.test(l))
    .map((l) => l.replace(/^#{1,4}\s+/, '').replace(/\*\*/g, '').replace(/__/g, '').trim())
    .filter(Boolean);
  const caption = captionLines.join('\n').slice(0, 2150);
  return { title, subtitle, points: bullets, caption };
}
