import { NextResponse } from 'next/server';
import { currentMember } from '@/lib/auth';
import { executeCommand, commandCatalog } from '@/lib/commands/registry';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET() {
  if (!(await currentMember())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ commands: commandCatalog() });
}

export async function POST(req: Request) {
  const m = await currentMember();
  if (!m) return NextResponse.json({ ok: false, text: 'Your session has expired. Sign in again.' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const input = typeof body?.input === 'string' ? body.input.slice(0, 5000) : '';
  return NextResponse.json(await executeCommand(m, input));
}
