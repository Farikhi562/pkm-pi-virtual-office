// Short-lived signed URL for one image or video, so Instagram's servers can download media to publish (official API requirement).
import { getArtifact, readArtifactBytes } from '@/lib/files';
import { verifyMediaToken } from '@/lib/channels/instagram';

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const id = verifyMediaToken((await params).token);
  if (!id) return new Response('Expired or invalid link', { status: 403 });
  const a = await getArtifact(id).catch(() => null);
  if (!a || !['jpg', 'png', 'webp', 'mp4'].includes(a.kind)) return new Response('Not found', { status: 404 });
  const bytes = await readArtifactBytes(a);
  return new Response(Buffer.from(bytes), { headers: { 'content-type': a.mimeType, 'content-length': String(bytes.byteLength), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
