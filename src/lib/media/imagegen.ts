/**
 * AI image backgrounds through the official Cloudflare Workers AI REST API (free plan: 10,000 Neurons/day, no credit card).
 * Model: @cf/black-forest-labs/flux-1-schnell (output: base64 JPEG in `result.image`).
 *
 * Safety rules built in:
 *  - the AI only paints an ABSTRACT background (no people, faces, text, logos); all words are drawn by our own canvas code from project data;
 *  - a local daily cap (default 6 images/day) stays far below the free allowance, so the account never needs Workers Paid;
 *  - credentials are stored AES-256-GCM encrypted (same pattern as web search); they never appear in logs, errors or the browser.
 * If the service is missing, rate-limited or down, callers fall back to the canvas template (no AI).
 */
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { decryptSecret, encryptSecret, maskSecret } from '@/lib/crypto';

export const CF_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const KEY = 'imagegen';
const SAFE_SUFFIX = ', abstract digital illustration, soft gradient shapes and geometric patterns, clean modern background, no people, no faces, no hands, no text, no letters, no numbers, no logos, no brands, no watermark';

export class ImageGenUnavailable extends Error {}

type Stored = { enabled?: boolean; accountId?: string; apiTokenEnc?: string | null; dailyLimit?: number; usage?: { day: string; count: number }; lastOk?: string; lastError?: string };
const today = () => new Date().toISOString().slice(0, 10);   // quota resets at 00:00 UTC

async function load(): Promise<Stored> {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, KEY));
  return (row?.value as Stored) ?? {};
}
async function patch(p: Partial<Stored>) {
  const value = { ...(await load()), ...p };
  await db.insert(schema.appSettings).values({ key: KEY, value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
}

export async function imageGenConfig() {
  const v = await load();
  let token: string | null = null;
  try { token = v.apiTokenEnc ? decryptSecret(v.apiTokenEnc) : (process.env.CLOUDFLARE_API_TOKEN || null); } catch { token = null; }
  const accountId = v.accountId || process.env.CLOUDFLARE_ACCOUNT_ID || null;
  const limit = Math.min(50, Math.max(1, Number(v.dailyLimit ?? process.env.IMAGEGEN_DAILY_LIMIT ?? 6)));
  const used = v.usage?.day === today() ? v.usage.count : 0;
  return { enabled: v.enabled !== false, accountId, token, limit, used, lastOk: v.lastOk, lastError: v.lastError };
}

export async function saveImageGenSettings(input: { accountId?: string; apiToken?: string | null; enabled?: boolean; dailyLimit?: number }) {
  const p: Partial<Stored> = {};
  if (input.accountId !== undefined) {
    const id = input.accountId.trim();
    if (id && !/^[0-9a-f]{32}$/i.test(id)) throw new Error('Cloudflare Account ID is 32 hexadecimal characters (Dashboard → Workers & Pages → Account ID).');
    p.accountId = id;
  }
  if (input.apiToken !== undefined) p.apiTokenEnc = input.apiToken ? encryptSecret(input.apiToken.trim()) : null;
  if (input.enabled !== undefined) p.enabled = input.enabled;
  if (input.dailyLimit !== undefined) p.dailyLimit = Math.min(50, Math.max(1, Math.round(input.dailyLimit)));
  await patch(p);
}

export async function imageGenStatus() {
  const c = await imageGenConfig();
  return { enabled: c.enabled, configured: !!(c.accountId && c.token), accountId: c.accountId ? `${c.accountId.slice(0, 4)}…${c.accountId.slice(-4)}` : null, token: maskSecret(c.token), used: c.used, limit: c.limit, lastOk: c.lastOk ?? null, lastError: c.lastError ?? null };
}

/** Generates an abstract background. Throws ImageGenUnavailable (never anything that contains the token). */
export async function generateAiBackground(prompt: string, opt: { steps?: number; seed?: number } = {}): Promise<{ bytes: Uint8Array; model: string }> {
  const c = await imageGenConfig();
  if (!c.enabled) throw new ImageGenUnavailable('AI image generation is switched off.');
  if (!c.accountId || !c.token) throw new ImageGenUnavailable('Cloudflare Workers AI is not configured (Account ID + API token).');
  if (c.used >= c.limit) throw new ImageGenUnavailable(`Local daily limit reached (${c.used}/${c.limit} AI images today, resets 00:00 UTC).`);
  const full = (prompt.trim().replace(/\s+/g, ' ').slice(0, 2048 - SAFE_SUFFIX.length - 1) + SAFE_SUFFIX).slice(0, 2048);
  let res: Response;
  try {
    res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${c.accountId}/ai/run/${CF_IMAGE_MODEL}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: full, steps: Math.min(8, Math.max(1, opt.steps ?? 4)), ...(opt.seed !== undefined ? { seed: opt.seed } : {}) }),
      signal: AbortSignal.timeout(Number(process.env.IMAGEGEN_TIMEOUT_MS ?? 60_000)),
    });
  } catch (e: any) {
    const msg = `Cloudflare request failed: ${e?.name === 'TimeoutError' ? 'timeout' : 'network error'}`;
    await patch({ lastError: msg });
    throw new ImageGenUnavailable(msg);
  }
  const ctype = res.headers.get('content-type') ?? '';
  let b64: string | null = null; let raw: Uint8Array | null = null;
  if (ctype.startsWith('image/')) raw = new Uint8Array(await res.arrayBuffer());
  else {
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || j.success === false) {
      const detail = String(j.errors?.[0]?.message ?? j.error ?? j.message ?? '').replace(/Bearer\s+\S+/gi, '').slice(0, 160);
      const msg = res.status === 429 || /neuron|limit|quota/i.test(detail) ? `Cloudflare free allowance reached or rate-limited (${res.status}). ${detail}` : `Cloudflare error ${res.status}. ${detail}`;
      await patch({ lastError: msg });
      throw new ImageGenUnavailable(msg.trim());
    }
    b64 = j.result?.image ?? j.image ?? null;
  }
  if (!raw && b64) raw = new Uint8Array(Buffer.from(b64, 'base64'));
  if (!raw || raw.byteLength < 2000) { const msg = 'Cloudflare returned no image.'; await patch({ lastError: msg }); throw new ImageGenUnavailable(msg); }
  const u = await load();
  await patch({ usage: { day: today(), count: (u.usage?.day === today() ? u.usage.count : 0) + 1 }, lastOk: new Date().toISOString(), lastError: undefined });
  return { bytes: raw, model: CF_IMAGE_MODEL };
}
