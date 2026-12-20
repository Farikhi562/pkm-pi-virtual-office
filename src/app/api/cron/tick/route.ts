import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Hourly background tick (Vercel cron sends "Authorization: Bearer $CRON_SECRET"). Keeps the AI office working at night. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new NextResponse('CRON_SECRET not configured', { status: 503 });
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return new NextResponse('Unauthorized', { status: 401 });
  const t0 = Date.now();
  const { housekeeping, drainQueue } = await import('@/lib/agents/orchestrator');
  const { autopilotTick } = await import('@/lib/autopilot');
  await housekeeping().catch((e) => console.error('[cron] housekeeping', e));
  const auto = await autopilotTick().catch((e) => [`error ${e.message}`]);
  await drainQueue(Math.max(30_000, 270_000 - (Date.now() - t0))).catch((e) => console.error('[cron] drain', e));
  return NextResponse.json({ ok: true, autopilot: auto, ms: Date.now() - t0 });
}
