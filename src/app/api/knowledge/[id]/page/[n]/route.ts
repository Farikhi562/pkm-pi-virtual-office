// Original page image for side-by-side checking of extracted/OCR text. Private: requires a signed-in team member.
import { currentMember } from '@/lib/auth';
import { getArtifact, readArtifactBytes } from '@/lib/files';
import { getKnowledge } from '@/lib/knowledge/service';

export const maxDuration = 60;
export async function GET(_: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  if (!(await currentMember())) return new Response('Unauthorized', { status: 401 });
  const p = await params;
  const doc = await getKnowledge(Number(p.id)).catch(() => null);
  if (!doc) return new Response('Not found', { status: 404 });
  const a = await getArtifact(doc.artifactId);
  const bytes = await readArtifactBytes(a);
  const headers = { 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' };
  if (['png', 'jpg', 'webp'].includes(a.kind)) return new Response(Buffer.from(bytes), { headers: { ...headers, 'content-type': a.mimeType } });
  if (a.kind !== 'pdf') return new Response('No page images for this file type', { status: 404 });
  const n = Number(p.n);
  if (!Number.isInteger(n) || n < 1 || n > doc.pageCount) return new Response('Bad page', { status: 400 });
  const { renderPdfPage } = await import('@/lib/knowledge/ocr');
  return new Response(Buffer.from(await renderPdfPage(bytes, n, 1.4)), { headers: { ...headers, 'content-type': 'image/png' } });
}
