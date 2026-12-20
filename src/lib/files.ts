/**
 * Shared file workspace (uploads and agent deliverables).
 * Files live in Vercel Blob (private) when BLOB_READ_WRITE_TOKEN is set, otherwise on local disk (not on Vercel).
 * File type is detected from content, never trusted from the name. Originals are never overwritten: edits create a new version.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { UserError } from './services/core';
import { logActivity } from './audit';

export type FileKind = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'zip' | 'doc' | 'xls' | 'csv' | 'txt' | 'md' | 'png' | 'jpg' | 'webp' | 'json';
export const MIME: Record<FileKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip', doc: 'application/msword', xls: 'application/vnd.ms-excel',
  csv: 'text/csv', txt: 'text/plain', md: 'text/markdown', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp',
};
export type Artifact = typeof schema.artifacts.$inferSelect;

const blobEnabled = () => !!process.env.BLOB_READ_WRITE_TOKEN;
const dir = () => path.resolve(process.env.UPLOAD_DIR ?? './storage/uploads');
export const filesEnabled = () => blobEnabled() || !process.env.VERCEL;
export const maxUploadBytes = () => Number(process.env.MAX_UPLOAD_MB ?? 4) * 1024 * 1024;

/** Detects the real file type from its bytes (and, for plain text, its extension). */
export function detectKind(buf: Uint8Array, name = ''): FileKind | null {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (b.subarray(0, 4).toString() === '%PDF') return 'pdf';
  if (b[0] === 0x89 && b.subarray(1, 4).toString() === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'webp';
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
