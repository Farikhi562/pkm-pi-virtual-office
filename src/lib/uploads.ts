import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { db, schema } from '@/db';
import { UserError } from './services/core';
import { logActivity } from './audit';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ALLOWED: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', [DOCX]: 'docx' };
export const uploadDir = () => path.resolve(process.env.UPLOAD_DIR ?? './storage/uploads');
const blobEnabled = () => !!process.env.BLOB_READ_WRITE_TOKEN;

function sniff(buf: Buffer, allowDocx = false): string | null {
  if (allowDocx && buf[0] === 0x50 && buf[1] === 0x4b && buf.includes(Buffer.from('word/'))) return DOCX;
  if (buf.subarray(0, 4).toString() === '%PDF') return 'application/pdf';
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString() === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

export function uploadsEnabled() { return blobEnabled() || !process.env.VERCEL; }

/** Stores an uploaded file after checking size and real file type (by content, not by name).
 *  Vercel Blob (private store) when BLOB_READ_WRITE_TOKEN is set; local disk otherwise (not on Vercel: its disk is not persistent). */
export async function saveUpload(file: File, meta: { title: string; division: string; by: string }, opts: { allowDocx?: boolean } = {}) {
  const max = Number(process.env.MAX_UPLOAD_MB ?? 4) * 1024 * 1024;
  if (!file || file.size === 0) throw new UserError('Choose a file.');
  if (!uploadsEnabled()) throw new UserError('File uploads are not enabled on this deployment yet (Vercel Blob is not connected). Everything else works.');
  if (file.size > max) throw new UserError(`File is larger than ${process.env.MAX_UPLOAD_MB ?? 4} MB.`);
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = sniff(buf, opts.allowDocx);
  if (!mime) throw new UserError(opts.allowDocx ? 'Only PDF, Word (.docx), PNG, JPEG or WEBP files are accepted.' : 'Only PDF, PNG, JPEG or WEBP files are accepted.');
  const storedName = `${randomUUID()}.${ALLOWED[mime]}`;
  if (blobEnabled()) {
    const { put } = await import('@vercel/blob');
    await put(`uploads/${storedName}`, buf, { access: 'private', contentType: mime, addRandomSuffix: false });
  } else {
    await mkdir(uploadDir(), { recursive: true });
    await writeFile(path.join(uploadDir(), storedName), buf);
  }
  const [doc] = await db.insert(schema.documents).values({ title: meta.title.slice(0, 200), division: meta.division, fileName: file.name.slice(0, 200), storedName, mimeType: mime, size: file.size, uploadedBy: meta.by }).returning();
  await logActivity('member', meta.by, 'file.upload', `${doc.title} (${file.name})`);
  return doc;
}

export async function readUpload(storedName: string): Promise<Uint8Array | ReadableStream | null> {
  if (blobEnabled()) {
    const { get } = await import('@vercel/blob');
    const r: any = await get(`uploads/${storedName}`, { access: 'private' });
    return r?.stream ?? null;
  }
  return new Uint8Array(await readFile(path.join(uploadDir(), storedName)));
}

export async function readUploadBuffer(storedName: string): Promise<Uint8Array> {
  const body = await readUpload(storedName);
  if (!body) throw new UserError('File not found.');
  if (body instanceof Uint8Array) return body;
  return new Uint8Array(await new Response(body as ReadableStream).arrayBuffer());
}
