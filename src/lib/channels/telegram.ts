/** Telegram Bot API: webhook handling (secret-token verified), account linking, document intake, replies and file delivery. */
import { and, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { loadIntegration, tg } from './integrations';
import { consumeLinkCode, handleMemberText, memberFor, rateLimited, recordMessage, upsertConversation } from './hub';
import { detectKind, readArtifactBytes, saveArtifact, artCode } from '@/lib/files';
import { logActivity } from '@/lib/audit';

const MAX_TG_FILE = 20 * 1024 * 1024;   // Bot API download limit

export async function telegramSecretOk(header: string | null) {
  const c = await loadIntegration('telegram');
  return !!c.secrets.webhookSecret && header === c.secrets.webhookSecret && !!c.secrets.botToken;
}

export async function telegramSend(chatId: string, text: string, attachments: { artifactId?: number; name: string }[] = []) {
  const c = await loadIntegration('telegram');
  if (!c.secrets.botToken) throw new Error('Telegram is not configured.');
  let lastId: string | null = null;
  for (let i = 0; i < Math.max(1, text.length); i += 3900) {
    const part = text.slice(i, i + 3900);
    if (!part.trim()) break;
    const r = await tg(c.secrets.botToken, 'sendMessage', { chat_id: chatId, text: part, disable_web_page_preview: true });
    lastId = String(r.message_id);
  }
  for (const a of attachments) {
    if (!a.artifactId) continue;
    const [art] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, a.artifactId));
    if (!art) continue;
    const bytes = await readArtifactBytes(art);
    const form = new FormData();
    form.set('chat_id', chatId);
    form.set('caption', `${artCode(art.id)} ${art.title}${art.verified ? ' · terverifikasi' : ''}`.slice(0, 1000));
    form.set('document', new Blob([Buffer.from(bytes)], { type: art.mimeType }), art.fileName);
    const r = await fetch(`https://api.telegram.org/bot${c.secrets.botToken}/sendDocument`, { method: 'POST', body: form, signal: AbortSignal.timeout(60000) });
    const j: any = await r.json();
    if (!j.ok) throw new Error(`Telegram sendDocument: ${j.description}`);
    lastId = String(j.result.message_id);
  }
  return lastId;
}

/** Replies to a chat and records the outgoing message (idempotent with key). */
export async function reply(convId: number, chatId: string, text: string, key: string, attachments: { artifactId?: number; name: string; kind: string }[] = [], author = 'system') {
  const msg = await recordMessage({ conversationId: convId, direction: 'out', body: text, status: 'sending', idempotencyKey: key, attachments, author });
  if (!msg) return;   // already sent for this key
  try { const id = await telegramSend(chatId, text, attachments); await db.update(schema.messages).set({ status: 'sent', externalId: id ? `tgout:${chatId}:${id}` : null }).where(eq(schema.messages.id, msg.id)); }
  catch (e: any) { await db.update(schema.messages).set({ status: 'failed', error: String(e.message).slice(0, 500) }).where(eq(schema.messages.id, msg.id)); }
}

export async function handleTelegramUpdate(update: any) {
  const m = update.message;
  if (!m || !m.chat) return;
  if (m.chat.type !== 'private') return;   // groups are not supported: every member links their own private chat
  const chatId = String(m.chat.id);
  const from = m.from ?? {};
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username || chatId;
  const linked = await memberFor('telegram', chatId);
  const conv = await upsertConversation('telegram', chatId, { name, externalId: chatId }, linked?.member.id ?? null);
  const text: string = m.text ?? m.caption ?? '';
  const messageRef = m.message_id ?? update.update_id;
  const inboundKey = `tg:${chatId}:${messageRef}`;
  const inbound = await recordMessage({ conversationId: conv.id, direction: 'in', body: text || (m.document ? `[file] ${m.document.file_name}` : m.photo ? '[photo]' : '[message]'), status: 'received', externalId: `tg:${update.update_id}`, idempotencyKey: inboundKey, author: 'contact' });
  if (!inbound) return;   // duplicate delivery of the same Telegram message/update
  const key = (s: string) => `tg:${update.update_id}:${s}`;
  const captureOpts = { sourceRef: `telegram:${chatId}:${messageRef}`, idempotencyKey: inboundKey };

  if (!linked) {
    const lm = /^\/(?:link|start)\s+([A-Za-z0-9]{6})\b/.exec(text.trim());
    if (lm) {
      const memberId = await consumeLinkCode('telegram', lm[1], chatId);
      if (memberId) { await upsertConversation('telegram', chatId, { name }, memberId); return reply(conv.id, chatId, `Terhubung ✅ Akun Telegram ini sekarang milik ${memberId}. Kirim /help untuk melihat perintah.`, key('linked')); }
      return reply(conv.id, chatId, 'Kode tidak valid atau kedaluwarsa. Buat kode baru di halaman Integrations aplikasi.', key('badcode'));
    }
    // Unknown users get one short notice per hour and no access to project data.
    const recent = await db.select().from(schema.messages).where(and(eq(schema.messages.conversationId, conv.id), eq(schema.messages.direction, 'out')));
    if (!recent.some((r) => Date.now() - new Date(r.createdAt).getTime() < 3600_000)) await reply(conv.id, chatId, 'Bot ini khusus tim PKM-PI. Hubungkan akun Anda: buka aplikasi → Integrations → "Hubungkan Telegram", lalu kirim /link KODE.', key('unknown'));
    return;
  }
  if (await rateLimited(conv.id)) return reply(conv.id, chatId, 'Terlalu banyak pesan dalam 10 menit. Coba lagi sebentar lagi.', key('rate'));
  const member = linked.member;

  // Files: spreadsheets → Excel Workspace; documents → Knowledge Base (#panduan = official guideline).
  const doc = m.document ?? (m.photo ? { ...m.photo[m.photo.length - 1], file_name: `photo_${m.message_id}.jpg` } : null);
  if (doc) {
    if (doc.file_size && doc.file_size > MAX_TG_FILE) return reply(conv.id, chatId, 'File lebih dari 20 MB (batas Telegram Bot API). Unggah lewat aplikasi.', key('big'));
    const c = await loadIntegration('telegram');
    const f = await tg(c.secrets.botToken, 'getFile', { file_id: doc.file_id });
    const r = await fetch(`https://api.telegram.org/file/bot${c.secrets.botToken}/${f.file_path}`, { signal: AbortSignal.timeout(60000) });
    const bytes = new Uint8Array(await r.arrayBuffer());
    const kind = detectKind(bytes, doc.file_name ?? '');
    if (!kind) return reply(conv.id, chatId, 'Jenis file tidak didukung. Kirim PDF, DOCX, XLSX, CSV, TXT, PPTX, gambar, atau ZIP.', key('kind'));
    let note: string;
    if (kind === 'xlsx' || kind === 'csv' || kind === 'xls') {
      const a = await saveArtifact(bytes, { title: doc.file_name, fileName: doc.file_name, source: 'telegram', createdBy: member.id, kind, maxBytes: MAX_TG_FILE });
      note = kind === 'xls' ? `Disimpan sebagai ${artCode(a.id)}, tetapi file .xls lama tidak bisa dibaca. Simpan ulang sebagai .xlsx.` : `Spreadsheet disimpan di Excel Workspace sebagai ${artCode(a.id)}.`;
    } else {
      const { addKnowledgeFile, kbCode } = await import('@/lib/knowledge/service');
      const collection = /#panduan|#guideline|panduan resmi/i.test(text) ? 'guideline' : 'working';
      const kb = await addKnowledgeFile({ id: member.id, role: member.role, division: member.division }, { bytes, fileName: doc.file_name, collection, source: 'telegram' });
      note = `${kbCode(kb.id)} "${kb.title}" diproses: ${kb.status === 'ready' ? 'siap' : kb.status === 'needs_review' ? 'perlu ditinjau manusia' : kb.status} · ${kb.pageCount} halaman · ${(kb.rules as any[]).length} aturan terdeteksi${(kb.issues as any[]).length ? ` · ${(kb.issues as any[]).length} catatan (mis. tabel/halaman yang perlu dicek)` : ''}.${collection === 'guideline' ? kb.active ? ' Menjadi panduan aktif.' : ' Versi baru — ketua tim perlu mengaktifkannya.' : ''}`;
    }
    await logActivity('member', member.id, 'telegram.file', `${doc.file_name} → ${note.slice(0, 120)}`);
    const instruction = text.replace(/#\w+/g, '').trim();
    if (instruction.length > 8) { const ack = await handleMemberText(member, 'telegram', chatId, `${instruction}\n(File terlampir: ${doc.file_name})`, captureOpts); return reply(conv.id, chatId, `${note}\n\n${ack}`, key('fileack')); }
    return reply(conv.id, chatId, note, key('file'));
  }
  if (!text.trim()) return;
  const answer = await handleMemberText(member, 'telegram', chatId, text, captureOpts);
  await reply(conv.id, chatId, answer, key('ack'));
}
