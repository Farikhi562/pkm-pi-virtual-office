/**
 * Server-side brand graphics for Instagram (no AI needed): title, bullet points, team name/monogram, team colours.
 * Output is always JPEG. An optional background (from the AI image service) is drawn under a dark overlay for readability.
 * Text is drawn with a font bundled in /assets/fonts so it looks the same on Vercel (serverless has no system fonts).
 */
import path from 'node:path';
import { createCanvas, GlobalFonts, loadImage, type SKRSContext2D } from '@napi-rs/canvas';

export const SIZES = { '1080x1350': [1080, 1350], '1080x1080': [1080, 1080], '1080x1920': [1080, 1920] } as const;
export type SizeKey = keyof typeof SIZES;
export const FEED_SIZES: SizeKey[] = ['1080x1350', '1080x1080'];
export const REEL_SIZE: SizeKey = '1080x1920';

const FAMILY = 'PKMInter';
let fontsReady = false;
function ensureFonts() {
  if (fontsReady) return;
  const dir = path.join(process.cwd(), 'assets', 'fonts');
  GlobalFonts.registerFromPath(path.join(dir, 'Inter-Bold.otf'), FAMILY);
  GlobalFonts.registerFromPath(path.join(dir, 'Inter-Regular.otf'), FAMILY);
  fontsReady = true;
}

export const BRAND = { navy: '#0b1230', deep: '#16224f', brand: '#5b85f5', light: '#7aa2ff', ink: '#ffffff' };

export interface CardInput {
  size: SizeKey; title: string; kicker?: string; points?: string[]; brandName: string; footer?: string;
  background?: Uint8Array | null; aiBackground?: boolean; page?: { n: number; of: number };
}

function wrap(ctx: SKRSContext2D, text: string, maxW: number): string[] {
  const out: string[] = []; let line = '';
  for (const w of text.replace(/\s+/g, ' ').trim().split(' ')) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width <= maxW || !line) line = t; else { out.push(line); line = w; }
  }
  if (line) out.push(line);
  return out;
}
const initials = (name: string) => (name.match(/[A-Za-z0-9]+/g) ?? ['P']).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

export async function renderCard(i: CardInput): Promise<Buffer> {
  ensureFonts();
  const [W, H] = SIZES[i.size];
  const c = createCanvas(W, H); const ctx = c.getContext('2d');
  // --- background
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, BRAND.navy); g.addColorStop(1, BRAND.deep);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if (i.background) {
    try {
      const img = await loadImage(Buffer.from(i.background));
      const s = Math.max(W / img.width, H / img.height);
      ctx.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
      ctx.fillStyle = 'rgba(8,13,36,0.68)'; ctx.fillRect(0, 0, W, H);
    } catch { /* unreadable background → keep gradient */ }
  } else {
    ctx.fillStyle = 'rgba(91,133,245,0.18)'; ctx.beginPath(); ctx.arc(W * 0.92, H * 0.08, W * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(122,162,255,0.10)'; ctx.beginPath(); ctx.arc(W * 0.05, H * 0.96, W * 0.5, 0, Math.PI * 2); ctx.fill();
  }
  const M = 84; const tall = H > W * 1.5;
  // --- header: monogram + team name
  ctx.fillStyle = BRAND.brand; ctx.beginPath(); ctx.arc(M + 36, M + 36, 36, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = BRAND.ink; ctx.font = `bold 30px ${FAMILY}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(initials(i.brandName), M + 36, M + 38);
  ctx.textAlign = 'left'; ctx.font = `bold 32px ${FAMILY}`; ctx.fillText(i.brandName.slice(0, 40), M + 90, M + 38);
  if (i.page) { ctx.textAlign = 'right'; ctx.font = `bold 28px ${FAMILY}`; ctx.fillStyle = BRAND.light; ctx.fillText(`${i.page.n}/${i.page.of}`, W - M, M + 38); ctx.textAlign = 'left'; }
  ctx.textBaseline = 'alphabetic';
  // --- body (title + points), vertically centred in the free area
  const top = M + 150, bottom = H - M - 90, maxW = W - M * 2;
  const pts = (i.points ?? []).slice(0, 5);
  let tSize = tall ? 96 : 84; let tLines: string[] = []; let pSize = tall ? 44 : 38; let pLines: string[][] = []; let total = 0;
  for (;;) {
    ctx.font = `bold ${tSize}px ${FAMILY}`; tLines = wrap(ctx, i.title, maxW);
    ctx.font = `${pSize}px ${FAMILY}`; pLines = pts.map((p) => wrap(ctx, p, maxW - 56));
    const kick = i.kicker ? 70 : 0;
    total = kick + tLines.length * tSize * 1.18 + (pts.length ? 92 : 0) + pLines.reduce((a, l) => a + l.length * pSize * 1.35 + 22, 0);
    if ((total <= bottom - top && tLines.length <= 6) || tSize <= 40) break;
    tSize -= 4; if (pSize > 28) pSize -= 1;
  }
  let y = top + Math.max(0, (bottom - top - total) / 2);
  if (i.kicker) { ctx.font = `bold 30px ${FAMILY}`; ctx.fillStyle = BRAND.light; ctx.fillText(i.kicker.toUpperCase().slice(0, 40), M, y + 30); y += 70; }
  ctx.font = `bold ${tSize}px ${FAMILY}`; ctx.fillStyle = BRAND.ink;
  for (const l of tLines) { y += tSize * 1.18; ctx.fillText(l, M, y); }
  if (pts.length) {
    y += 44;
    ctx.fillStyle = BRAND.brand; ctx.fillRect(M, y, 120, 8); y += 48;
    pLines.forEach((lines) => {
      ctx.fillStyle = BRAND.brand; ctx.beginPath(); ctx.arc(M + 12, y + pSize * 0.05, 9, 0, Math.PI * 2); ctx.fill();
      ctx.font = `${pSize}px ${FAMILY}`; ctx.fillStyle = 'rgba(255,255,255,0.92)';
      lines.forEach((l, k) => { ctx.fillText(l, M + 56, y + pSize * 0.4 + k * pSize * 1.35); });
      y += lines.length * pSize * 1.35 + 22;
    });
  }
  // --- footer
  ctx.font = `28px ${FAMILY}`; ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.textAlign = 'left';
  if (i.footer) ctx.fillText(i.footer.slice(0, 60), M, H - M);
  if (i.aiBackground) { ctx.textAlign = 'right'; ctx.font = `22px ${FAMILY}`; ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fillText('Latar: AI-generated', W - M, H - M); }
  return c.encode('jpeg', 90);
}

// ---------------- JPEG "AI-generated" comment (COM segment) ----------------
export function withJpegComment(jpeg: Uint8Array, text: string): Buffer {
  const b = Buffer.from(jpeg);
  if (!(b[0] === 0xff && b[1] === 0xd8)) throw new Error('not a JPEG');
  let at = 2;
  if (b[2] === 0xff && b[3] === 0xe0) at = 4 + b.readUInt16BE(4);   // keep JFIF header first
  const t = Buffer.from(text.slice(0, 2000), 'utf8');
  const seg = Buffer.alloc(4 + t.length); seg[0] = 0xff; seg[1] = 0xfe; seg.writeUInt16BE(t.length + 2, 2); t.copy(seg, 4);
  return Buffer.concat([b.subarray(0, at), seg, b.subarray(at)]);
}
export function readJpegComment(jpeg: Uint8Array): string | null {
  const b = Buffer.from(jpeg); let p = 2;
  while (p + 4 < b.length && b[p] === 0xff) {
    const m = b[p + 1]; if (m === 0xda || m === 0xd9) break;
    const len = b.readUInt16BE(p + 2);
    if (m === 0xfe) return b.subarray(p + 4, p + 2 + len).toString('utf8');
    p += 2 + len;
  }
  return null;
}

// ---------------- verification ----------------
export interface ImageCheck { ok: boolean; width: number; height: number; comment: string | null; problems: string[] }
export async function verifyJpeg(bytes: Uint8Array, expected: readonly number[][] = Object.values(SIZES) as any): Promise<ImageCheck> {
  const problems: string[] = []; let width = 0, height = 0;
  const b = Buffer.from(bytes);
  if (!(b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) problems.push('not a JPEG file');
  try {
    const img = await loadImage(b); width = img.width; height = img.height;
    const t = createCanvas(32, 32).getContext('2d'); t.drawImage(img, 0, 0, 32, 32);
    const d = t.getImageData(0, 0, 32, 32).data; let sum = 0, sq = 0;
    for (let k = 0; k < d.length; k += 4) { const l = 0.3 * d[k] + 0.59 * d[k + 1] + 0.11 * d[k + 2]; sum += l; sq += l * l; }
    const n = d.length / 4; const sd = Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));
    if (sd < 6) problems.push('image looks blank');
  } catch (e: any) { problems.push(`image does not open: ${e.message}`); }
  if (width && !expected.some(([w, h]) => w === width && h === height)) problems.push(`unexpected size ${width}x${height}`);
  if (width && (width < 320)) problems.push('width below Instagram minimum (320 px)');
  return { ok: problems.length === 0, width, height, comment: b[0] === 0xff ? readJpegComment(b) : null, problems };
}
