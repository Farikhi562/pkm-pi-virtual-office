/**
 * Free, local OCR: Tesseract (WebAssembly) with Indonesian + English models shipped in node_modules (no download, no paid API).
 * PDF pages are rendered with pdf.js (unpdf) on @napi-rs/canvas. Confidence is kept per page so weak results are sent to review.
 */
import { copyFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
const TESS_DIR = path.join(process.env.TMPDIR || '/tmp', 'pkm-tessdata');
let workerP: Promise<any> | null = null;

/** Copies both language models into one folder (tesseract.js reads all languages from a single langPath). */
async function langPath() {
  await mkdir(TESS_DIR, { recursive: true });
  for (const lang of ['ind', 'eng']) {
    const dest = path.join(TESS_DIR, `${lang}.traineddata.gz`);
    try { await stat(dest); continue; } catch {}
    const pkgDir = path.dirname(require_.resolve(`@tesseract.js-data/${lang}/package.json`));
    await copyFile(path.join(pkgDir, '4.0.0_best_int', `${lang}.traineddata.gz`), dest);
  }
  return TESS_DIR;
}

async function worker() {
  if (!workerP) {
    workerP = (async () => {
      const { createWorker } = await import('tesseract.js');
      return createWorker(['ind', 'eng'], 1, { langPath: await langPath(), cachePath: TESS_DIR, gzip: true, logger: () => {} });
    })().catch((e) => { workerP = null; throw e; });
  }
  return workerP;
}
export async function terminateOcr() { if (workerP) { const w = await workerP.catch(() => null); workerP = null; await w?.terminate(); } }

export interface OcrResult { text: string; confidence: number; ms: number; lines: number }

/** OCR one image (PNG/JPEG/WEBP bytes). Small photos are upscaled first, which helps Tesseract on phone pictures. */
export async function ocrImage(bytes: Uint8Array): Promise<OcrResult> {
  const t0 = Date.now();
  const img = await prepare(bytes);
  const w = await worker();
  const { data } = await w.recognize(Buffer.from(img));
  const text = String(data.text ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text, confidence: Math.round(Number(data.confidence ?? 0)), ms: Date.now() - t0, lines: text ? text.split('\n').length : 0 };
}

async function prepare(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    const { createCanvas, loadImage } = await import('@napi-rs/canvas');
    const im = await loadImage(Buffer.from(bytes));
    const longest = Math.max(im.width, im.height);
    const scale = longest < 1600 ? Math.min(3, 2000 / longest) : longest > 4000 ? 4000 / longest : 1;
    const c = createCanvas(Math.round(im.width * scale), Math.round(im.height * scale));
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(im, 0, 0, c.width, c.height);
    // Greyscale + gentle contrast stretch (helps photographed pages; harmless on clean scans).
    const d = g.getImageData(0, 0, c.width, c.height); const px = d.data;
    let lo = 255, hi = 0;
    for (let i = 0; i < px.length; i += 16) { const y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; if (y < lo) lo = y; if (y > hi) hi = y; }
    const span = Math.max(40, hi - lo);
    for (let i = 0; i < px.length; i += 4) { const y = ((0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) - lo) * 255 / span; const v = y < 0 ? 0 : y > 255 ? 255 : y; px[i] = px[i + 1] = px[i + 2] = v; }
    g.putImageData(d, 0, 0);
    return new Uint8Array(c.toBuffer('image/png'));
  } catch { return bytes; }
}

/** Renders one PDF page (1-based) to PNG. */
export async function renderPdfPage(pdfBytes: Uint8Array, pageNo: number, scale = 2): Promise<Uint8Array> {
  const { getDocumentProxy, renderPageAsImage } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(pdfBytes));
  const ab = await renderPageAsImage(pdf, pageNo, { canvasImport: () => import('@napi-rs/canvas') as any, scale });
  return new Uint8Array(ab);
}
