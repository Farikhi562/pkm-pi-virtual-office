// Short-lived signed URL for one image, so Instagram's servers can download media to publish (official API requirement).
import { getArtifact, readArtifactBytes } from '@/lib/files';
import { verifyMediaToken } from '@/lib/channels/instagram';

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const id = verifyMediaToken((await params).token);
  if (!id) return new Response('Expired or invalid link', { status: 403 });
  const a = await getArtifact(id).catch(() => null);
  if (!a || !['jpg', 'png', 'webp'].includes(a.kind)) return new Response('Not found', { status: 404 });
  return new Response(Buffer.from(await readArtifactBytes(a)), { headers: { 'content-type': a.mimeType, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
