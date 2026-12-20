import { currentMember } from '@/lib/auth';
import { getArtifact, readArtifactBytes } from '@/lib/files';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await currentMember())) return new Response('Unauthorized', { status: 401 });
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return new Response('Bad request', { status: 400 });
  const a = await getArtifact(id).catch(() => null);
  if (!a) return new Response('Not found', { status: 404 });
  const bytes = await readArtifactBytes(a).catch(() => null);
  if (!bytes) return new Response('Not found', { status: 404 });
  const inline = new URL(req.url).searchParams.get('inline') === '1' && ['pdf', 'png', 'jpg', 'webp', 'mp4', 'txt', 'md'].includes(a.kind);
  return new Response(Buffer.from(bytes), { headers: { 'content-type': a.mimeType, 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${a.fileName.replace(/"/g, '')}"`, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' } });
}
