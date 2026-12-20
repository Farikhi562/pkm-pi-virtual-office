import { markVerified } from '@/lib/channels/integrations';
import { after } from 'next/server';
import { handleInstagramPayload, instagramSignatureOk, instagramVerify } from '@/lib/channels/instagram';

export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const challenge = await instagramVerify(u.get('hub.mode'), u.get('hub.verify_token'), u.get('hub.challenge'));
  return challenge ? new Response(challenge) : new Response('Forbidden', { status: 403 });
}
export async function POST(req: Request) {
  const raw = await req.text();
  if (!(await instagramSignatureOk(raw, req.headers.get('x-hub-signature-256')))) return new Response('Invalid signature', { status: 401 });
  after(() => markVerified('instagram', 'signed webhook event received from Meta').catch(() => {}));
  const body = JSON.parse(raw);
  after(() => handleInstagramPayload(body).catch((e) => console.error('[instagram]', e)));
  return new Response('ok');
}
