import { markVerified } from '@/lib/channels/integrations';
import { after } from 'next/server';
import { handleTelegramUpdate, telegramSecretOk } from '@/lib/channels/telegram';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
// Telegram Bot API webhook. Authenticated by the secret token registered with setWebhook (X-Telegram-Bot-Api-Secret-Token).
export async function POST(req: Request) {
  if (!(await telegramSecretOk(req.headers.get('x-telegram-bot-api-secret-token')))) return new Response('Forbidden', { status: 403 });
  const update = await req.json().catch(() => null);
  if (!update) return new Response('Bad request', { status: 400 });
  after(() => markVerified('telegram', 'signed webhook update received from Telegram').catch(() => {}));
  after(async () => {
    try { await handleTelegramUpdate(update); } catch (e) { console.error('[telegram]', e); }
    const { drainQueue } = await import('@/lib/agents/orchestrator');
    await drainQueue(240_000).catch((e) => console.error('[telegram] drain', e));
  });
  return new Response('ok');
}
