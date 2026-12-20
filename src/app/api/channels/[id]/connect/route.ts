import { redirect } from 'next/navigation';
import { currentMember } from '@/lib/auth';
import { oauthStart } from '@/lib/channels/integrations';

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await currentMember();
  if (!me || me.role !== 'ADMIN') return new Response('Only the team leader can connect accounts.', { status: 403 });
  const id = (await params).id;
  if (id !== 'instagram' && id !== 'msgraph') return new Response('Not found', { status: 404 });
  redirect(await oauthStart(id, me.id));
}
