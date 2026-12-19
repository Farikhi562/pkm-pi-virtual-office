import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { currentMember } from '@/lib/auth';
import { readUpload } from '@/lib/uploads';

export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }) {
  if (!(await currentMember())) return new Response('Unauthorized', { status: 401 });
  const name = (await params).name;
  if (!/^[a-f0-9-]{36}\.[a-z0-9]{2,5}$/.test(name)) return new Response('Bad request', { status: 400 });
  const [doc] = await db.select().from(schema.documents).where(eq(schema.documents.storedName, name));
  if (!doc) return new Response('Not found', { status: 404 });
  const body = await readUpload(name).catch(() => null);
  if (!body) return new Response('Not found', { status: 404 });
  return new Response(body as any, { headers: { 'content-type': doc.mimeType, 'content-disposition': `inline; filename="${doc.fileName.replace(/"/g, '')}"`, 'x-content-type-options': 'nosniff' } });
}
