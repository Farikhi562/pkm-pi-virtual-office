import { NextResponse } from 'next/server';
import { currentMember } from '@/lib/auth';
import { decideApproval } from '@/lib/services/domains';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const m = await currentMember();
  if (!m) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  try { return NextResponse.json(await decideApproval(m, Number((await params).id), body?.approve === true)); }
  catch (e: any) { return NextResponse.json({ error: e?.message ?? 'Failed' }, { status: 400 }); }
}
