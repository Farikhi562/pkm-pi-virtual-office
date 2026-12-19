import { NextResponse } from 'next/server';
import { currentMember } from '@/lib/auth';
import { officeSnapshot } from '@/lib/services/office';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export async function GET() {
  if (!(await currentMember())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await officeSnapshot({ maintain: true }));
}
