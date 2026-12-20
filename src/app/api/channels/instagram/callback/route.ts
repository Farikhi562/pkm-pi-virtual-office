import { redirect } from 'next/navigation';
import { oauthFinish } from '@/lib/channels/integrations';

export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const code = u.get('code'); const state = u.get('state') ?? '';
  let msg = 'connected';
  if (!code) msg = 'error:' + (u.get('error_description') ?? u.get('error') ?? 'no code');
  else { try { await oauthFinish('instagram', code, state); } catch (e: any) { msg = 'error:' + String(e.message ?? e).slice(0, 200); } }
  redirect('/integrations?instagram=' + encodeURIComponent(msg));
}
