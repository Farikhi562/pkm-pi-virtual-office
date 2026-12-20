/** Sends execution updates and final deliverables back to the channel the request came from (idempotent per execution + message). */
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { sha256 } from '@/lib/crypto';
import { recordMessage, upsertConversation } from './hub';
import type { Execution } from '@/lib/exec/engine';

export async function deliverExecutionUpdate(ex: Execution, message: string, full?: { report: string; answer: string | null; fileIds: number[] }) {
  if (!ex.channelRef || ex.parentId) return;
  const channel = ex.channel as 'telegram' | 'whatsapp';
  const conv = await upsertConversation(channel, ex.channelRef, {}, ex.requestedBy);
  const files = full ? await Promise.all(full.fileIds.map(async (id) => { const [a] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, id)); return a; })) : [];
  const attachments = files.filter(Boolean).map((a) => ({ artifactId: a!.id, name: a!.fileName, kind: a!.kind }));
  const body = full ? `${full.answer ? `${full.answer.slice(0, 3200)}\n\n———\n` : ''}${full.report}` : message;
  const key = `exec:${ex.id}:deliver:${sha256(body).slice(0, 16)}`;
  const msg = await recordMessage({ conversationId: conv.id, direction: 'out', body, status: 'sending', idempotencyKey: key, attachments, author: `agent:${ex.agentId}`, executionId: ex.id });
  if (!msg) return;   // already delivered (retry or resumed run)
  try {
    let id: string | null;
    if (channel === 'telegram') { const { telegramSend } = await import('./telegram'); id = await telegramSend(ex.channelRef, body, attachments); }
    else { const { whatsappSend } = await import('./whatsapp'); const [c] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, conv.id)); id = await whatsappSend(c, body, attachments); }
    await db.update(schema.messages).set({ status: 'sent', externalId: id ? `${channel}out:${id}` : null }).where(eq(schema.messages.id, msg.id));
  } catch (e: any) {
    await db.update(schema.messages).set({ status: 'failed', error: String(e.message).slice(0, 500) }).where(eq(schema.messages.id, msg.id));
    throw e;
  }
}
