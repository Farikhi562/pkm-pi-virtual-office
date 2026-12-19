import { NextResponse } from 'next/server';
import { currentMember } from '@/lib/auth';
import { agentDetail } from '@/lib/services/office';
import { enqueueJob } from '@/lib/agents/orchestrator';
import { canUseAgent } from '@/lib/rbac';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await currentMember())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const d = await agentDetail((await params).id);
  return d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const m = await currentMember();
  if (!m) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const id = (await params).id;
  if (!canUseAgent(m, id)) return NextResponse.json({ error: 'Your role cannot use this agent.' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const kind = ['ASK', 'DELEGATE', 'RESEARCH', 'REPORT'].includes(body?.kind) ? body.kind : 'ASK';
  try {
    const r = await enqueueJob({ agentId: id, prompt: String(body?.prompt ?? ''), kind, requestedBy: m.id });
    return NextResponse.json({ ok: true, jobId: r.job.id, duplicate: r.duplicate });
  } catch (e: any) { return NextResponse.json({ error: e?.message ?? 'Failed' }, { status: 400 }); }
}
