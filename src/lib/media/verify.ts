/**
 * Media verification helpers for images (JPEG/PNG/WEBP) and Reels videos (MP4/H.264).
 * Uses @napi-rs/canvas to decode images and a lightweight zero-dependency ISO BMFF (MP4)
 * box parser to probe video duration, resolution and codecs — no ffprobe binary required.
 */

export interface ImageVerification {
  ok: boolean;
  type: 'image';
  width: number;
  height: number;
  bytes: number;
  format: string;
  aiGenerated: boolean;
  disclosure: string;
  problems: string[];
}

export interface Mp4Probe {
  valid: boolean;
  brand: string | null;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  hasVideo: boolean;
  hasAudio: boolean;
  problems: string[];
}

export interface VideoVerification {
  ok: boolean;
  type: 'video';
  brand: string | null;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  codec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
  bytes: number;
  aiGenerated: boolean;
  disclosure: string;
  problems: string[];
}

export type MediaVerification = ImageVerification | VideoVerification;

const u32 = (b: Uint8Array, off: number) =>
  ((b[off] << 24) >>> 0) + (b[off + 1] << 16) + (b[off + 2] << 8) + b[off + 3];

const u64 = (b: Uint8Array, off: number) =>
  u32(b, off) * 0x100000000 + u32(b, off + 4);

const fourcc = (b: Uint8Array, off: number) =>
  String.fromCharCode(b[off], b[off + 1], b[off + 2], b[off + 3]);

const MP4_BRANDS = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'M4A ', 'qt  ', 'dash', 'msdh', 'msix']);

/** Quick magic-byte check for MP4/ISO BMFF container. */
export function isMp4Bytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  if (fourcc(bytes, 4) !== 'ftyp') return false;
  const size = u32(bytes, 0);
  if (size < 16 || size > bytes.byteLength) return false;
  const major = fourcc(bytes, 8);
  if (MP4_BRANDS.has(major)) return true;
  // Also accept if any compatible brand matches.
  for (let off = 16; off + 4 <= size && off + 4 <= bytes.byteLength; off += 4) {
    if (MP4_BRANDS.has(fourcc(bytes, off))) return true;
  }
  return false;
}

/**
 * Pure TypeScript ISO BMFF (MP4) box parser.
 * Walks top-level boxes → moov → mvhd / trak → tkhd / mdia → hdlr / minf → stbl → stsd.
 */
export function probeMp4(bytes: Uint8Array): Mp4Probe {
  const problems: string[] = [];
  const res: Mp4Probe = {
    valid: false,
    brand: null,
    durationSec: null,
    width: null,
    height: null,
    videoCodec: null,
    audioCodec: null,
    hasVideo: false,
    hasAudio: false,
    problems,
  };

  if (bytes.byteLength < 16) {
    problems.push('File is too small to be a valid MP4.');
    return res;
  }

  let hasFtyp = false;
  let hasMoov = false;

  const iterBoxes = (start: number, end: number, fn: (type: string, bodyStart: number, boxEnd: number) => void) => {
    let off = start;
    let guard = 0;
    while (off + 8 <= end && guard++ < 5000) {
      let size = u32(bytes, off);
      const type = fourcc(bytes, off + 4);
      let headerSize = 8;
      if (size === 1) {
        if (off + 16 > end) break;
        size = u64(bytes, off + 8);
        headerSize = 16;
      } else if (size === 0) {
        size = end - off;
      }
      if (size < headerSize || off + size > end) break;
      fn(type, off + headerSize, off + size);
      off += size;
    }
  };

  const parseStsd = (bodyStart: number, boxEnd: number, handler: string) => {
    // FullBox (version 1 + flags 3) + entry_count (4)
    if (bodyStart + 8 > boxEnd) return;
    const entryCount = u32(bytes, bodyStart + 4);
    if (entryCount < 1) return;
    const off = bodyStart + 8;
    if (off + 8 > boxEnd) return;
    const format = fourcc(bytes, off + 4);
    if (handler === 'vide' && !res.videoCodec) {
      res.videoCodec = format;
      // VisualSampleEntry: header(8) + reserved(6) + data_ref_idx(2) + pre_defined/reserved(16) + width(2) + height(2)
      if (!res.width && off + 36 <= boxEnd) {
        const w = (bytes[off + 32] << 8) | bytes[off + 33];
        const h = (bytes[off + 34] << 8) | bytes[off + 35];
        if (w > 0 && h > 0) { res.width = w; res.height = h; }
      }
    } else if (handler === 'soun' && !res.audioCodec) {
      res.audioCodec = format;
    }
  };

  const parseTrak = (trakStart: number, trakEnd: number) => {
    let tkhdW = 0;
    let tkhdH = 0;
    let handler = '';
    let stsdRange: [number, number] | null = null;

    iterBoxes(trakStart, trakEnd, (type, bStart, bEnd) => {
      if (type === 'tkhd' && bStart + 84 <= bEnd) {
        const ver = bytes[bStart];
        const wOff = ver === 1 ? bStart + 88 : bStart + 76;
        if (wOff + 8 <= bEnd) {
          // 16.16 fixed-point
          tkhdW = u32(bytes, wOff) >>> 16;
          tkhdH = u32(bytes, wOff + 4) >>> 16;
        }
      } else if (type === 'mdia') {
        iterBoxes(bStart, bEnd, (mType, mStart, mEnd) => {
          if (mType === 'hdlr' && mStart + 12 <= mEnd) {
            handler = fourcc(bytes, mStart + 8);
          } else if (mType === 'minf') {
            iterBoxes(mStart, mEnd, (minType, minStart, minEnd) => {
              if (minType === 'stbl') {
                iterBoxes(minStart, minEnd, (sType, sStart, sEnd) => {
                  if (sType === 'stsd') stsdRange = [sStart, sEnd];
                });
              }
            });
          }
        });
      }
    });

    if (handler === 'vide') {
      res.hasVideo = true;
      if (tkhdW > 0 && tkhdH > 0) { res.width = tkhdW; res.height = tkhdH; }
    } else if (handler === 'soun') {
      res.hasAudio = true;
    }
    if (stsdRange && handler) parseStsd(stsdRange[0], stsdRange[1], handler);
  };

  iterBoxes(0, bytes.byteLength, (type, bStart, bEnd) => {
    if (type === 'ftyp' && bStart + 4 <= bEnd) {
      hasFtyp = true;
      res.brand = fourcc(bytes, bStart);
    } else if (type === 'moov') {
      hasMoov = true;
      iterBoxes(bStart, bEnd, (cType, cStart, cEnd) => {
        if (cType === 'mvhd' && cStart + 20 <= cEnd) {
          const ver = bytes[cStart];
          if (ver === 1 && cStart + 32 <= cEnd) {
            const timescale = u32(bytes, cStart + 20);
            const dur = u64(bytes, cStart + 24);
            if (timescale > 0) res.durationSec = Math.round((dur / timescale) * 100) / 100;
          } else {
            const timescale = u32(bytes, cStart + 12);
            const dur = u32(bytes, cStart + 16);
            if (timescale > 0) res.durationSec = Math.round((dur / timescale) * 100) / 100;
          }
        } else if (cType === 'trak') {
          parseTrak(cStart, cEnd);
        }
      });
    }
  });

  if (!hasFtyp) problems.push('Missing MP4 ftyp header.');
  if (!hasMoov) problems.push('Missing MP4 moov metadata box.');
  if (!res.hasVideo) problems.push('MP4 has no video track.');
  res.valid = hasFtyp && hasMoov && res.hasVideo;
  return res;
}

export async function verifyImageArtifact(
  kind: string,
  bytes: Uint8Array,
  meta: Record<string, any> = {},
): Promise<ImageVerification> {
  const problems: string[] = [];
  let width = 0;
  let height = 0;

  if (bytes.byteLength < 1024) {
    problems.push(`Image file is suspiciously small (${bytes.byteLength} bytes).`);
  }

  // Magic-byte sanity check
  if (kind === 'jpg' && !(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) {
    problems.push('File does not have a valid JPEG header.');
  } else if (kind === 'png' && !(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) {
    problems.push('File does not have a valid PNG header.');
  } else if (kind === 'webp' && !(fourcc(bytes, 0) === 'RIFF' && fourcc(bytes, 8) === 'WEBP')) {
    problems.push('File does not have a valid WEBP header.');
  }

  try {
    const { loadImage } = await import('@napi-rs/canvas');
    const img = await loadImage(Buffer.from(bytes));
    width = img.width;
    height = img.height;
    if (!width || !height) problems.push('Image decoded with zero dimensions.');
  } catch (e: any) {
    problems.push(`Image cannot be opened: ${e?.message ?? String(e)}`);
  }

  const expW = Number(meta.width ?? 0);
  const expH = Number(meta.height ?? 0);
  if (expW > 0 && width > 0 && width !== expW) problems.push(`Width ${width}px does not match expected ${expW}px.`);
  if (expH > 0 && height > 0 && height !== expH) problems.push(`Height ${height}px does not match expected ${expH}px.`);
  if (width > 0 && (width < 320 || height < 320)) problems.push(`Resolution ${width}x${height} is too small for Instagram.`);

  const aiGenerated = !!meta.aiGenerated;
  const disclosure = String(meta.disclosure ?? (aiGenerated ? 'AI-generated' : 'Template grafis'));
  return {
    ok: problems.length === 0,
    type: 'image',
    width,
    height,
    bytes: bytes.byteLength,
    format: kind,
    aiGenerated,
    disclosure,
    problems,
  };
}

export async function verifyVideoArtifact(
  bytes: Uint8Array,
  meta: Record<string, any> = {},
): Promise<VideoVerification> {
  const probe = probeMp4(bytes);
  const problems = [...probe.problems];

  if (bytes.byteLength < 5000) {
    problems.push(`Video file is suspiciously small (${bytes.byteLength} bytes).`);
  }

  if (probe.videoCodec && !['avc1', 'avc3'].includes(probe.videoCodec)) {
    problems.push(`Unsupported video codec "${probe.videoCodec}" (Instagram Reels requires H.264 / avc1).`);
  }
  if (!probe.videoCodec && probe.valid) {
    problems.push('Could not determine video codec from MP4 metadata.');
  }

  const expW = Number(meta.width ?? 1080);
  const expH = Number(meta.height ?? 1920);
  if (expW > 0 && probe.width !== null && probe.width !== expW) {
    problems.push(`Width ${probe.width}px does not match expected ${expW}px.`);
  }
  if (expH > 0 && probe.height !== null && probe.height !== expH) {
    problems.push(`Height ${probe.height}px does not match expected ${expH}px.`);
  }

  const minDur = Number(meta.minDurationSec ?? 5);
  const maxDur = Number(meta.maxDurationSec ?? 30);
  if (probe.durationSec === null || probe.durationSec <= 0) {
    problems.push('Could not read video duration.');
  } else {
    if (probe.durationSec < minDur - 0.5) problems.push(`Video duration ${probe.durationSec}s is shorter than ${minDur}s.`);
    if (probe.durationSec > maxDur + 0.5) problems.push(`Video duration ${probe.durationSec}s exceeds ${maxDur}s.`);
  }

  const aiGenerated = !!meta.aiGenerated;
  const disclosure = String(meta.disclosure ?? (aiGenerated ? 'AI-generated' : 'Template grafis'));
  return {
    ok: problems.length === 0,
    type: 'video',
    brand: probe.brand,
    width: probe.width,
    height: probe.height,
    durationSec: probe.durationSec,
    codec: probe.videoCodec,
    audioCodec: probe.audioCodec,
    hasAudio: probe.hasAudio,
    bytes: bytes.byteLength,
    aiGenerated,
    disclosure,
    problems,
  };
}

export async function verifyMediaArtifact(
  kind: string,
  bytes: Uint8Array,
  meta: Record<string, any> = {},
): Promise<MediaVerification> {
  if (kind === 'mp4') return verifyVideoArtifact(bytes, meta);
  return verifyImageArtifact(kind, bytes, meta);
}
