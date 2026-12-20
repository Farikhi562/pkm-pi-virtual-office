/**
 * WhatsApp Business Cloud API (official). Webhooks are verified with the verify token (GET) and the X-Hub-Signature-256 HMAC (POST).
 * Free-form replies are only sent inside the 24-hour customer-service window; outside it Meta requires an approved template,
 * which this app uses only when the team leader switched it on (template messages may be charged by Meta).
 */
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { GRAPH, loadIntegration, meta, savePublic } from './integrations';
import { consumeLinkCode, handleMemberText, memberFor, onExternalInbound, rateLimited, recordMessage, upsertConversation, type Conversation } from './hub';
import { artCode, detectKind, readArtifactBytes, saveArtifact } from '@/lib/files';
import { logActivity } from '@/lib/audit';

export async function whatsappVerify(mode: string | null, token: string | null, challenge: string | null) {
  const c = await loadIntegration('whatsapp');
  if (mode === 'subscribe' && token && token === c.publicConfig.webhookVerifyToken && challenge) {
    await savePublic('whatsapp', { webhookVerifiedAt: new Date().toISOString() });
    return challenge;
  }
  return null;
}

async function uploadMedia(phoneNumberId: string, token: string, bytes: Uint8Array, mime: string, name: string) {
  const form = new FormData();
  form.set('messaging_product', 'whatsapp'); form.set('type', mime);
  form.set('file', new Blob([Buffer.from(bytes)], { type: mime }), name);
  const r = await meta(`${GRAPH}/${phoneNumberId}/media`, { method: 'POST', body: form, token });
  return r.id as string;
}

export async function whatsappSend(conv: Pick<Conversation, 'contactExternalId' | 'lastInboundAt'>, body: string, attachments: { artifactId?: number; name: string }[] = []) {
  const c = await loadIntegration('whatsapp');
  if (!c.secrets.accessToken || !c.publicConfig.phoneNumberId) throw new Error('WhatsApp is not configured.');
  const to = conv.contactExternalId;
  const inWindow = conv.lastInboundAt && Date.now() - new Date(conv.lastInboundAt).getTime() < 24 * 3600_000;
  const url = `${GRAPH}/${c.publicConfig.phoneNumberId}/messages`;
  const send = (payload: any) => meta(url, { method: 'POST', token: c.secrets.accessToken, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload }) });
  let lastId: string | null = null;
  if (!inWindow) {
    if (!c.publicConfig.allowTemplates || !c.publicConfig.notificationTemplate) throw new Error('Outside the 24-hour WhatsApp service window. Meta only allows an approved template message here (may be charged by Meta); the team leader has not enabled template messages.');
    const r = await send({ type: 'template', template: { name: c.publicConfig.notificationTemplate, language: { code: c.publicConfig.templateLanguage || 'id' }, components: [{ type: 'body', parameters: [{ type: 'text', text: body.slice(0, 900) }] }] } });
    return r.messages?.[0]?.id ?? null;
  }
  for (let i = 0; i < body.length; i += 4000) {
    const r = await send({ type: 'text', text: { body: body.slice(i, i + 4000), preview_url: false } });
    lastId = r.messages?.[0]?.id ?? lastId;
  }
  for (const a of attachments) {
    if (!a.artifactId) continue;
    const [art] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, a.artifactId));
    if (!art) continue;
    const id = await uploadMedia(c.publicConfig.phoneNumberId, c.secrets.accessToken, await readArtifactBytes(art), art.mimeType, art.fileName);
    const r = await send({ type: 'document', document: { id, filename: art.fileName, caption: `${artCode(art.id)} ${art.title}` } });
    lastId = r.messages?.[0]?.id ?? lastId;
  }
  return lastId;
}

export async function handleWhatsappPayload(body: any) {
  for (const entry of body.entry ?? []) for (const ch of entry.changes ?? []) {
    const v = ch.value ?? {};
    for (const st of v.statuses ?? []) {
      const status = ['sent', 'delivered', 'read', 'failed'].includes(st.status) ? st.status : null;
      if (status) await db.update(schema.messages).set({ status, error: st.errors?.[0]?.title ?? null }).where(eq(schema.messages.externalId, st.id));
    }
    for (const m of v.messages ?? []) await handleInbound(m, v.contacts?.find((x: any) => x.wa_id === m.from)?.profile?.name ?? '');
  }
}

async function handleInbound(m: any, name: string) {
  const from = String(m.from);
  const linked = await memberFor('whatsapp', from);
  const conv = await upsertConversation('whatsapp', from, { name, externalId: from }, linked?.member.id ?? null);
  const text: string = m.text?.body ?? m.document?.caption ?? m.image?.caption ?? m.button?.text ?? m.interactive?.button_reply?.title ?? '';
  const inboundKey = m.id ? `wa:${m.id}:in` : undefined;
  const inbound = await recordMessage({ conversationId: conv.id, direction: 'in', body: text || `[${m.type}]`, status: 'received', externalId: m.id, idempotencyKey: inboundKey, author: 'contact' });
  if (!inbound) return;   // duplicate webhook
  const fresh = { ...conv, lastInboundAt: new Date() };
  const replyTo = async (t: string, key: string, attachments: any[] = []) => {
    const msg = await recordMessage({ conversationId: conv.id, direction: 'out', body: t, status: 'sending', idempotencyKey: `wa:${m.id}:${key}`, author: 'system', attachments });
    if (!msg) return;
    try { const id = await whatsappSend(fresh, t, attachments); await db.update(schema.messages).set({ status: 'sent', externalId: id }).where(eq(schema.messages.id, msg.id)); }
    catch (e: any) { await db.update(schema.messages).set({ status: 'failed', error: String(e.message).slice(0, 500) }).where(eq(schema.messages.id, msg.id)); }
  };
  if (/^(stop|berhenti|unsubscribe)$/i.test(text.trim())) {
    if (linked) await db.update(schema.channelLinks).set({ optedOut: true }).where(eq(schema.channelLinks.id, linked.link.id));
    await db.update(schema.conversations).set({ status: 'closed' }).where(eq(schema.conversations.id, conv.id));
    return replyTo('Anda tidak akan menerima pesan lagi dari kami. Kirim MULAI untuk mengaktifkan kembali.', 'optout');
  }
  if (/^mulai$/i.test(text.trim()) && linked) await db.update(schema.channelLinks).set({ optedOut: false }).where(eq(schema.channelLinks.id, linked.link.id));
  if (!linked) {
    const lm = /^LINK\s+([A-Za-z0-9]{6})$/i.exec(text.trim());
    if (lm) {
      const memberId = await consumeLinkCode('whatsapp', lm[1], from);
      return replyTo(memberId ? `Terhubung ✅ Nomor ini sekarang milik ${memberId}. Kirim /help untuk perintah.` : 'Kode tidak valid, kedaluwarsa, atau tidak dikirim dari nomor yang didaftarkan.', 'link');
    }
    // External contact (e.g. a partner): recorded for the team; no automatic reply.
    await onExternalInbound(conv, text);
    return;
  }
  if (await rateLimited(conv.id)) return replyTo('Terlalu banyak pesan dalam 10 menit. Coba lagi sebentar lagi.', 'rate');
  const member = linked.member;
  const media = m.document ?? m.image;
  if (media?.id) {
    const c = await loadIntegration('whatsapp');
    const info = await meta(`${GRAPH}/${media.id}`, { token: c.secrets.accessToken });
    const r = await fetch(info.url, { headers: { authorization: `Bearer ${c.secrets.accessToken}` }, signal: AbortSignal.timeout(60000) });
    const bytes = new Uint8Array(await r.arrayBuffer());
    const fname = media.filename ?? `whatsapp_${m.id}.${(info.mime_type ?? '').split('/')[1] ?? 'bin'}`;
    const kind = detectKind(bytes, fname);
    if (!kind) return replyTo('Jenis file tidak didukung.', 'kind');
    let note: string;
    if (kind === 'xlsx' || kind === 'csv') { const a = await saveArtifact(bytes, { title: fname, fileName: fname, source: 'whatsapp', createdBy: member.id, kind, maxBytes: 20 * 1024 * 1024 }); note = `Spreadsheet disimpan sebagai ${artCode(a.id)}.`; }
    else {
      const { addKnowledgeFile, kbCode } = await import('@/lib/knowledge/service');
      const kb = await addKnowledgeFile({ id: member.id, role: member.role, division: member.division }, { bytes, fileName: fname, collection: /#panduan/i.test(text) ? 'guideline' : 'working', source: 'upload' });
      note = `${kbCode(kb.id)} diproses: ${kb.status} · ${kb.pageCount} halaman.`;
    }
    await logActivity('member', member.id, 'whatsapp.file', `${fname}: ${note}`);
    return replyTo(note, 'file');
  }
  if (!text.trim()) return;
  const captureOpts = m.id ? { sourceRef: `whatsapp:${from}:${m.id}`, idempotencyKey: inboundKey } : {};
  return replyTo(await handleMemberText(member, 'whatsapp', from, text, captureOpts), 'ack');
}
