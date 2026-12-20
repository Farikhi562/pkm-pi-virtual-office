import { after } from 'next/server';
import { loadIntegration, markVerified, verifyMetaSignature } from '@/lib/channels/integrations';
import { handleWhatsappPayload, whatsappVerify } from '@/lib/channels/whatsapp';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
// Meta webhook verification handshake.
export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const challenge = await whatsappVerify(u.get('hub.mode'), u.get('hub.verify_token'), u.get('hub.challenge'));
  return challenge ? new Response(challenge) : new Response('Forbidden', { status: 403 });
}
// Events: signature (X-Hub-Signature-256) is checked against the app secret before anything is processed.
export async function POST(req: Request) {
  const raw = await req.text();
  const c = await loadIntegration('whatsapp');
  if (!verifyMetaSignature(raw, req.headers.get('x-hub-signature-256'), c.secrets.appSecret)) return new Response('Invalid signature', { status: 401 });
  after(() => markVerified('whatsapp', 'signed webhook event received from Meta').catch(() => {}));
  const body = JSON.parse(raw);
  after(async () => {
    try { await handleWhatsappPayload(body); } catch (e) { console.error('[whatsapp]', e); }
    const { drainQueue } = await import('@/lib/agents/orchestrator');
    await drainQueue(240_000).catch(() => {});
  });
  return new Response('ok');
}
