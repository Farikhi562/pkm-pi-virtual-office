/**
 * Shared file workspace (uploads and agent deliverables).
 * Files live in Vercel Blob (private) when BLOB_READ_WRITE_TOKEN is set, otherwise on local disk (not on Vercel).
 * File type is detected from content, never trusted from the name. Originals are never overwritten: edits create a new version.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { UserError } from './services/core';
import { logActivity } from './audit';

export type FileKind = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'zip' | 'doc' | 'xls' | 'csv' | 'txt' | 'md' | 'png' | 'jpg' | 'webp' | 'json' | 'mp4';
export const MIME: Record<FileKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip', doc: 'application/msword', xls: 'application/vnd.ms-excel',
  csv: 'text/csv', txt: 'text/plain', md: 'text/markdown', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4',
};
export type Artifact = typeof schema.artifacts.$inferSelect;

const blobEnabled = () => !!process.env.BLOB_READ_WRITE_TOKEN;
const dir = () => path.resolve(process.env.UPLOAD_DIR ?? './storage/uploads');
export const filesEnabled = () => blobEnabled() || !process.env.VERCEL;
export const maxUploadBytes = () => Number(process.env.MAX_UPLOAD_MB ?? 4) * 1024 * 1024;
/** Direct-to-storage uploads (browser → private Blob). The hosting limit for request bodies does not apply; this cap does. */
export const largeUploadBytes = () => Number(process.env.MAX_LARGE_UPLOAD_MB ?? 50) * 1024 * 1024;
export const largeUploadsEnabled = () => blobEnabled();
export const LARGE_EXT = ['pdf', 'docx', 'doc', 'xlsx', 'xls', 'csv', 'txt', 'md', 'pptx', 'png', 'jpg', 'webp', 'zip'] as const;

/** Detects the real file type from its bytes (and, for plain text, its extension). */
export function detectKind(buf: Uint8Array, name = ''): FileKind | null {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (b.subarray(0, 4).toString() === '%PDF') return 'pdf';
  if (b[0] === 0x89 && b.subarray(1, 4).toString() === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'webp';
  if (b.length > 12 && b.subarray(4, 8).toString() === 'ftyp') return 'mp4';   // ISO base media (MP4) for Reels
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return ext === 'xls' ? 'xls' : 'doc';   // legacy Office (CFB)
  if (b[0] === 0x50 && b[1] === 0x4b) {
    const head = b.subarray(0, Math.min(b.length, 64 * 1024)).toString('latin1');
    if (head.includes('word/')) return 'docx';
    if (head.includes('xl/')) return 'xlsx';
    if (head.includes('ppt/')) return 'pptx';
    if (ext === 'docx' || ext === 'xlsx' || ext === 'pptx') return ext;   // entry list later in the archive
    return 'zip';
  }
  if (['csv', 'txt', 'md', 'json'].includes(ext)) {
    const sample = b.subarray(0, 4096);
    if (sample.includes(0)) return null;   // binary data with a text extension
    return ext as FileKind;
  }
  return null;
}

async function putBytes(storedName: string, buf: Uint8Array, mime: string) {
  if (blobEnabled()) {
    const { put } = await import('@vercel/blob');
    await put(`files/${storedName}`, Buffer.from(buf), { access: 'private', contentType: mime, addRandomSuffix: false });
  } else {
    await mkdir(dir(), { recursive: true });
    await writeFile(path.join(dir(), storedName), buf);
  }
}

export async function saveArtifact(buf: Uint8Array, meta: {
  title: string; fileName: string; source: 'upload' | 'generated' | 'telegram' | 'onedrive' | 'whatsapp';
  createdBy?: string | null; agentId?: string | null; executionId?: number | null; parentId?: number | null;
  kind?: FileKind; meta?: Record<string, any>; maxBytes?: number;
}): Promise<Artifact> {
  if (!filesEnabled()) throw new UserError('File storage is not enabled on this deployment (Vercel Blob is not connected).');
  if (!buf.byteLength) throw new UserError('The file is empty.');
  const max = meta.maxBytes ?? maxUploadBytes();
  if (buf.byteLength > max) throw new UserError(`File is larger than ${Math.round(max / 1024 / 1024)} MB.`);
  const kind = meta.kind ?? detectKind(buf, meta.fileName);
  if (!kind) throw new UserError('Unsupported file type. Accepted: PDF, DOCX, DOC, XLSX, XLS, CSV, TXT, PPTX, PNG/JPG/WEBP, ZIP.');
  // Retried execution steps reuse the file they already saved instead of creating a duplicate.
  const { nextIdemKey } = await import('@/lib/exec/idem');
  const idem = meta.executionId ? nextIdemKey() : null;
  if (idem) { const [prev] = await db.select().from(schema.artifacts).where(sql`${schema.artifacts.meta}->>'idem' = ${idem}`); if (prev) return prev; meta = { ...meta, meta: { ...(meta.meta ?? {}), idem } }; }
  const storedName = `${randomUUID()}.${kind}`;
  await putBytes(storedName, buf, MIME[kind]);
  let version = 1;
  if (meta.parentId) { const [p] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, meta.parentId)); if (p) version = p.version + 1; }
  const [row] = await db.insert(schema.artifacts).values({
    title: meta.title.slice(0, 200), kind, source: meta.source, fileName: meta.fileName.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 200), storedName,
    mimeType: MIME[kind], size: buf.byteLength, version, parentId: meta.parentId ?? null, executionId: meta.executionId ?? null,
    agentId: meta.agentId ?? null, createdBy: meta.createdBy ?? null, meta: meta.meta ?? {},
  }).returning();
  await logActivity(meta.agentId ? 'agent' : 'member', meta.agentId ?? meta.createdBy ?? null, `file.${meta.source}`, `ART-${row.id} ${row.fileName} (${kind}, v${version})`);
  return row;
}

export async function readArtifactBytes(a: Pick<Artifact, 'storedName'>): Promise<Uint8Array> {
  if (blobEnabled()) {
    const { get } = await import('@vercel/blob');
    let r: any = await get(`files/${a.storedName}`, { access: 'private' }).catch(() => null);
    if (!r?.stream) r = await get(`uploads/${a.storedName}`, { access: 'private' }).catch(() => null);   // files stored before 3.0
    if (!r?.stream) throw new UserError('File not found in storage.');
    return new Uint8Array(await new Response(r.stream as ReadableStream).arrayBuffer());
  }
  try { return new Uint8Array(await readFile(path.join(dir(), a.storedName))); }
  catch { throw new UserError('File not found in storage.'); }
}

export async function getArtifact(id: number) {
  const [a] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, id));
  if (!a) throw new UserError(`ART-${id} not found.`);
  return a;
}
export const artCode = (id: number) => `ART-${String(id).padStart(3, '0')}`;

/**
 * Registers a file that the browser uploaded directly to private Blob storage: re-reads it, checks size, SHA-256 integrity
 * and real file type (content must match the extension family). Invalid files are deleted from storage.
 */
export async function registerUploadedBlob(input: { pathname: string; fileName: string; sha256: string; size: number; createdBy: string; title?: string }) {
  const m = /^files\/([0-9a-f-]{36}\.([a-z0-9]{2,5}))$/.exec(input.pathname);
  if (!m) throw new UserError('Invalid upload reference.');
  const storedName = m[1]; const ext = m[2];
  const [dup] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.storedName, storedName));
  if (dup) return { artifact: dup, bytes: await readArtifactBytes(dup) };   // retried registration
  const { del } = await import('@vercel/blob');
  const reject = async (msg: string) => { await del(input.pathname).catch(() => {}); throw new UserError(msg); };
  const bytes = await readArtifactBytes({ storedName });
  if (bytes.byteLength !== input.size) await reject('Upload incomplete (size mismatch). Please retry.');
  if (bytes.byteLength > largeUploadBytes()) await reject('File is larger than the allowed limit.');
  const { createHash } = await import('node:crypto');
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== input.sha256.toLowerCase()) await reject('Integrity check failed (checksum mismatch). Please retry.');
  const kind = detectKind(bytes, input.fileName);
  const family = (k: string) => (k === 'jpeg' ? 'jpg' : k);
  if (!kind || family(kind) !== family(ext)) await reject(`The file content does not match its extension (.${ext}).`);
  const [row] = await db.insert(schema.artifacts).values({
    title: (input.title || input.fileName).slice(0, 200), kind: kind!, source: 'upload', fileName: input.fileName.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 200), storedName,
    mimeType: MIME[kind!], size: bytes.byteLength, createdBy: input.createdBy, meta: { sha256: digest, uploadedDirect: true },
  }).returning();
  await logActivity('member', input.createdBy, 'file.upload', `${artCode(row.id)} ${row.fileName} (${kind}, ${Math.round(bytes.byteLength / 1024)} kB, direct upload, sha256 ${digest.slice(0, 12)}…)`);
  return { artifact: row, bytes };
}
