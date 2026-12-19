import { cookies } from 'next/headers';
import { bus, type OfficeEvent } from '@/lib/events';
import { memberFromToken, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Server-Sent Events stream of real system activity (agents, jobs, providers, approvals, data changes). */
export async function GET(req: Request) {
  // Serverless functions do not share memory, so live events come from polling there.
  if (process.env.VERCEL) return new Response(null, { status: 204 });
  const member = await memberFromToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!member) return new Response('Unauthorized', { status: 401 });
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (e: OfficeEvent) => { try { controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`)); } catch { cleanup(); } };
      const ping = setInterval(() => { try { controller.enqueue(enc.encode(`: ping\n\n`)); } catch { cleanup(); } }, 20000);
      bus.on('event', send);
      controller.enqueue(enc.encode(`retry: 3000\n\n`));
      cleanup = () => { bus.off('event', send); clearInterval(ping); };
      req.signal.addEventListener('abort', () => { cleanup(); try { controller.close(); } catch {} });
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' } });
}
