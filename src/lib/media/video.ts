/**
 * Reels video from slide images: MP4, H.264 (High) + AAC silent track, yuv420p, 1080x1920, 24 fps, 5–30 s, cross-fade transitions.
 * Uses the ffmpeg-static binary (no network, no external service).
 * Size cap: Instagram downloads the video from our signed /api/media URL, and a Vercel function response is limited to ~4.5 MB,
 * so the bitrate is computed from the duration to stay under MEDIA_VIDEO_MAX_BYTES (default 4.2 MB).
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const VIDEO = { width: 1080, height: 1920, fps: 24, minSec: 5, maxSec: 30 };
export const videoMaxBytes = () => Number(process.env.MEDIA_VIDEO_MAX_BYTES ?? 4_200_000);

function ffmpegBin(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const p: string | null = process.env.FFMPEG_PATH || require('ffmpeg-static');
  if (!p) throw new Error('ffmpeg binary is not available on this platform.');
  return p;
}

function run(args: string[], timeoutMs: number): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegBin(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', (d) => { err = (err + d.toString()).slice(-12000); });
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(Object.assign(new Error(`ffmpeg timed out after ${Math.round(timeoutMs / 1000)}s`), { transient: true })); }, timeoutMs);
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code: code ?? -1, stderr: err }); });
  });
}

export interface ReelInput { slides: Uint8Array[]; durationSec: number; comment: string; title: string }

export async function buildReel(i: ReelInput): Promise<Uint8Array> {
  const n = i.slides.length;
  if (n < 1 || n > 10) throw new Error('A reel needs 1–10 slides.');
  const dur = Math.min(VIDEO.maxSec, Math.max(VIDEO.minSec, i.durationSec));
  const tr = n > 1 ? Math.min(0.6, (dur / n) / 3) : 0;
  const L = (dur + (n - 1) * tr) / n;                       // length of every clip so that the total is `dur`
  const kbps = Math.max(300, Math.min(2500, Math.floor((videoMaxBytes() * 8 * 0.82) / dur / 1000)));
  const dir = await mkdtemp(path.join(tmpdir(), 'reel-'));
  try {
    const args = ['-y', '-hide_banner', '-loglevel', 'error'];
    for (let k = 0; k < n; k++) {
      await writeFile(path.join(dir, `s${k}.jpg`), i.slides[k]);
      args.push('-loop', '1', '-framerate', String(VIDEO.fps), '-t', L.toFixed(3), '-i', path.join(dir, `s${k}.jpg`));
    }
    args.push('-f', 'lavfi', '-t', dur.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
    const fmt = (k: number) => `[${k}:v]scale=${VIDEO.width}:${VIDEO.height}:force_original_aspect_ratio=increase,crop=${VIDEO.width}:${VIDEO.height},setsar=1,format=yuv420p[v${k}]`;
    let graph = Array.from({ length: n }, (_, k) => fmt(k)).join(';');
    let last = 'v0';
    for (let k = 1; k < n; k++) { graph += `;[${last}][v${k}]xfade=transition=fade:duration=${tr.toFixed(3)}:offset=${(k * (L - tr)).toFixed(3)}[x${k}]`; last = `x${k}`; }
    const out = path.join(dir, 'out.mp4');
    args.push('-filter_complex', graph, '-map', `[${last}]`, '-map', `${n}:a`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-level', '4.0', '-pix_fmt', 'yuv420p', '-r', String(VIDEO.fps),
      '-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`, '-c:a', 'aac', '-b:a', '48k', '-t', dur.toFixed(3),
      '-movflags', '+faststart', '-metadata', `comment=${i.comment}`, '-metadata', `title=${i.title.slice(0, 120)}`, out);
    const r = await run(args, Number(process.env.MEDIA_FFMPEG_TIMEOUT_MS ?? 200_000));
    if (r.code !== 0) throw new Error(`ffmpeg failed: ${r.stderr.split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 300)}`);
    return new Uint8Array(await readFile(out));
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

export interface VideoProbe { ok: boolean; durationSec: number; width: number; height: number; codec: string; profile: string; pixFmt: string; fps: number; hasAudio: boolean; decodeOk: boolean; size: number; comment: string | null; problems: string[] }

/** Probes with `ffmpeg -i` (no ffprobe binary needed) and decodes the whole file once to prove it plays. */
export async function probeVideo(bytes: Uint8Array): Promise<VideoProbe> {
  const dir = await mkdtemp(path.join(tmpdir(), 'probe-'));
  const problems: string[] = [];
  try {
    const f = path.join(dir, 'in.mp4'); await writeFile(f, bytes);
    const info = await run(['-hide_banner', '-i', f], 30_000);   // exits 1 ("no output file") but prints the stream list
    const e = info.stderr;
    const dm = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(e);
    const durationSec = dm ? Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3]) : 0;
    const vm = /Stream #\d+:\d+[^:]*: Video: (\w+)(?: \(([^)]*)\))?[^\n]*?, (yuv\w+|[a-z0-9]+)[^\n]*?, (\d+)x(\d+)[^\n]*?, (?:[\d.]+ kb\/s, )?([\d.]+) fps/.exec(e);
    const codec = vm?.[1] ?? ''; const profile = vm?.[2] ?? ''; const pixFmt = vm?.[3] ?? '';
    const width = Number(vm?.[4] ?? 0), height = Number(vm?.[5] ?? 0), fps = Number(vm?.[6] ?? 0);
    const hasAudio = /Stream #\d+:\d+[^:]*: Audio:/.test(e);
    const comment = /comment\s*:\s*(.+)/.exec(e)?.[1]?.trim() ?? null;
    const dec = await run(['-v', 'error', '-i', f, '-f', 'null', '-'], 120_000);
    const decodeOk = dec.code === 0 && dec.stderr.trim() === '';
    if (!vm) problems.push('no video stream found');
    if (codec && codec !== 'h264') problems.push(`codec is ${codec}, Instagram needs H.264`);
    if (pixFmt && pixFmt !== 'yuv420p') problems.push(`pixel format ${pixFmt} (expected yuv420p)`);
    if (width && (width !== VIDEO.width || height !== VIDEO.height)) problems.push(`resolution ${width}x${height} (expected ${VIDEO.width}x${VIDEO.height})`);
    if (durationSec && (durationSec < VIDEO.minSec - 0.3 || durationSec > VIDEO.maxSec + 0.3)) problems.push(`duration ${durationSec.toFixed(1)}s outside ${VIDEO.minSec}–${VIDEO.maxSec}s`);
    if (!durationSec) problems.push('duration unreadable');
    if (!decodeOk) problems.push(`decoding reported problems: ${dec.stderr.trim().split('\n')[0]?.slice(0, 120) || `exit ${dec.code}`}`);
    if (bytes.byteLength > videoMaxBytes() + 100_000) problems.push(`file is ${(bytes.byteLength / 1e6).toFixed(1)} MB, above the ${(videoMaxBytes() / 1e6).toFixed(1)} MB cap`);
    return { ok: problems.length === 0, durationSec, width, height, codec, profile, pixFmt, fps, hasAudio, decodeOk, size: bytes.byteLength, comment, problems };
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
