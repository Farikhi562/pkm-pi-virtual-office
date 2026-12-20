/** Approval actions for external communication and publishing (called from decideApproval). */
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';

export async function applyChannelApproval(a: typeof schema.approvals.$inferSelect, decidedBy: string): Promise<string | null> {
  const p: any = a.payload;
  if (a.actionType === 'channel_send') {
    const { sendNow } = await import('./hub');
    const r = await sendNow(Number(p.messageId), decidedBy);
    return `Sent through the official API (id ${r.externalId ?? 'n/a'}).`;
  }
  if (a.actionType === 'ig_publish') {
    const { publishApproved } = await import('./instagram');
    return publishApproved(Number(p.contentId), decidedBy);
  }
  if (a.actionType === 'import_transactions') {
    const { TOOLS } = await import('@/lib/exec/tools');
    const r = await TOOLS['spreadsheet.import_commit'].applyApproved!(p, { executionId: 0, decidedBy });
    return r.summary;
  }
  return null;
}
export async function rejectChannelApproval(a: typeof schema.approvals.$inferSelect, decidedBy: string) {
  const p: any = a.payload;
  if (a.actionType === 'channel_send') await db.update(schema.messages).set({ status: 'draft', approvalId: null, error: `rejected by ${decidedBy}` }).where(eq(schema.messages.id, Number(p.messageId)));
  if (a.actionType === 'ig_publish') await db.update(schema.socialContents).set({ status: 'draft' }).where(eq(schema.socialContents.id, Number(p.contentId)));
}
