/**
 * Omnichannel core: conversations, message history, account linking, routing of team commands, and approval-gated sending.
 * Team members are identified only through a verified link (one-time code). Unknown contacts never reach project data:
 * their messages are recorded for the team, a reply may be drafted, and nothing is sent without a person's approval.
 */
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { randomToken, sha256 } from '@/lib/crypto';
import { logActivity, notify } from '@/lib/audit';
import { publish } from '@/lib/events';
import { createApproval } from '@/lib/services/core';
import { managedGenerate } from '@/lib/llm/managed';
import { taskCode } from '@/lib/util';
import { detectIntent } from './intent';
import type { Actor } from '@/lib/rbac';
import { can } from '@/lib/rbac';
import type { CaptureOptions } from '@/lib/capture/service';
import { CAPTURE_FAILURE_REPLY } from '@/lib/capture/projectUpdate';

export type Channel = 'telegram' | 'whatsapp' | 'instagram' | 'app';
export type Conversation = typeof schema.conversations.$inferSelect;
export type Message = typeof schema.messages.$inferSelect;

export async function upsertConversation(channel: Channel, threadId: string, contact: { name?: string; externalId?: string }, memberId?: string | null) {
  const [c] = await db.select().from(schema.conversations).where(and(eq(schema.conversations.channel, channel), eq(schema.conversations.externalThreadId, threadId)));
  if (c) {
    if ((memberId && c.memberId !== memberId) || (contact.name && !c.contactName)) await db.update(schema.conversations).set({ memberId: memberId ?? c.memberId, contactName: contact.name || c.contactName }).where(eq(schema.conversations.id, c.id));
    return { ...c, memberId: memberId ?? c.memberId };
  }
  const [n] = await db.insert(schema.conversations).values({ channel, externalThreadId: threadId, contactName: (contact.name ?? '').slice(0, 120), contactExternalId: contact.externalId ?? threadId, memberId: memberId ?? null, assignedAgent: memberId ? 'coordinator' : 'operations' }).returning();
  return n;
}

/** Inserts a message; returns null when the external id or idempotency key was already recorded (duplicate webhook / retry). */
export async function recordMessage(m: { conversationId: number; direction: 'in' | 'out'; body: string; status: string; externalId?: string | null; idempotencyKey?: string | null; attachments?: { artifactId?: number; name: string; kind: string }[]; author: string; executionId?: number | null; approvalId?: number | null }) {
  const rows = await db.insert(schema.messages).values({ ...m, body: m.body.slice(0, 8000), attachments: m.attachments ?? [] }).onConflictDoNothing().returning();
  if (!rows.length) return null;
  const now = new Date();
  await db.update(schema.conversations).set(m.direction === 'in' ? { lastMessageAt: now, lastInboundAt: now, status: 'open' } : { lastMessageAt: now }).where(eq(schema.conversations.id, m.conversationId));
  publish({ type: 'data', scope: 'omnichannel' });
  return rows[0];
}

// ------------------------------------------------------------------ linking
export async function createLinkCode(memberId: string, channel: 'telegram' | 'whatsapp', phone?: string) {
  const code = randomToken(5).replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase().padEnd(6, '7');
  await db.delete(schema.channelLinks).where(and(eq(schema.channelLinks.memberId, memberId), eq(schema.channelLinks.channel, channel), sql`${schema.channelLinks.verifiedAt} is null`));
  await db.insert(schema.channelLinks).values({ memberId, channel, externalId: phone ? normPhone(phone) : null, linkCodeHash: sha256(code), linkExpiresAt: new Date(Date.now() + 15 * 60_000) });
  await logActivity('member', memberId, 'channel.link_code', `${channel} link code issued (valid 15 minutes)`);
  return code;
}
export const normPhone = (p: string) => p.replace(/[^\d]/g, '').replace(/^0/, '62');

export async function consumeLinkCode(channel: 'telegram' | 'whatsapp', code: string, externalId: string) {
  const [l] = await db.select().from(schema.channelLinks).where(and(eq(schema.channelLinks.channel, channel), eq(schema.channelLinks.linkCodeHash, sha256(code.trim().toUpperCase())), gt(schema.channelLinks.linkExpiresAt, new Date())));
  if (!l) return null;
  if (channel === 'whatsapp' && l.externalId && l.externalId !== normPhone(externalId)) return null;   // must come from the number the member registered
  await db.update(schema.channelLinks).set({ verifiedAt: null }).where(and(eq(schema.channelLinks.channel, channel), eq(schema.channelLinks.externalId, externalId)));
  await db.delete(schema.channelLinks).where(and(eq(schema.channelLinks.channel, channel), eq(schema.channelLinks.memberId, l.memberId), sql`${schema.channelLinks.id} <> ${l.id}`));
  await db.update(schema.channelLinks).set({ externalId, verifiedAt: new Date(), linkCodeHash: null, linkExpiresAt: null, optedOut: false }).where(eq(schema.channelLinks.id, l.id));
  await logActivity('member', l.memberId, 'channel.linked', `${channel} account linked`);
  await notify(l.memberId, `Your ${channel} account is now linked to the Virtual Office.`, '/integrations');
  return l.memberId;
}
export async function memberFor(channel: 'telegram' | 'whatsapp', externalId: string) {
  const [l] = await db.select().from(schema.channelLinks).where(and(eq(schema.channelLinks.channel, channel), eq(schema.channelLinks.externalId, externalId), sql`${schema.channelLinks.verifiedAt} is not null`));
  if (!l) return null;
  const [m] = await db.select().from(schema.members).where(eq(schema.members.id, l.memberId));
  return m && m.active ? { member: m, link: l } : null;
}
export async function linkOf(memberId: string, channel: 'telegram' | 'whatsapp') {
  const [l] = await db.select().from(schema.channelLinks).where(and(eq(schema.channelLinks.memberId, memberId), eq(schema.channelLinks.channel, channel), sql`${schema.channelLinks.verifiedAt} is not null`));
  return l ?? null;
}

export async function rateLimited(conversationId: number, max = 20, windowMin = 10) {
  const [r] = await db.select({ n: sql<number>`count(*)` }).from(schema.messages).where(and(eq(schema.messages.conversationId, conversationId), eq(schema.messages.direction, 'in'), gt(schema.messages.createdAt, new Date(Date.now() - windowMin * 60_000))));
  return Number(r?.n ?? 0) > max;
}

// ------------------------------------------------------------------ routing team requests
const AGENT_WORDS: [string, RegExp][] = [
  ['product', /\b(nara|product|produk|proposal)\b/i], ['operations', /\b(raka|operasional|operations|mitra|partner|sosmed|instagram|konten)\b/i],
  ['finance', /\b(sena|keuangan|finance|anggaran|rab|biaya|excel)\b/i], ['technical', /\b(bima|teknis|technical|bug|aplikasi|kode)\b/i], ['coordinator', /\b(lumi|koordinator|coordinator)\b/i],
];
export function routeAgent(text: string, actor: Actor) {
  const named = AGENT_WORDS.find(([, re]) => /\b(nara|raka|sena|bima|lumi)\b/i.test(text) && re.test(text));
  const pick = named?.[0] ?? 'coordinator';
  return can(actor, `agent.use.${pick}` as any) ? pick : 'coordinator';
}


// ------------------------------------------------------------------ instant answers (real data, no AI job)
function helpText(member: typeof schema.members.$inferSelect) {
  return `Halo ${member.fullName.split(' ')[0]}! Aku asisten Virtual Office PKM-PI.\n\nTinggal tulis biasa, contoh:\n• "buatkan laporan progres proposal"\n• "Raka, buatkan caption Instagram kegiatan minggu ini"\n• "minggu ini ada perkembangan apa?"\n• "mitraku udah ketemu Warung Cirebonan" (otomatis dicatat)\n\nPerintah cepat:\n/status — ringkasan proyek\n/tugas — tugas saya\n/agents — daftar agen\n/approval — persetujuan menunggu\n/exec N — status pekerjaan\n/jawab N teks · /batal N\n/setuju N · /tolak N\n/catat teks · /salah N\n\nKirim PDF/DOCX/Excel untuk diproses. Konten Instagram tidak pernah terbit tanpa persetujuan.`;
}
async function statusReply(memberId: string) {
  const { TOOLS } = await import('@/lib/exec/tools');
  const r = await TOOLS['project.report'].run({}, { executionId: 0, agentId: 'coordinator', requestedBy: memberId, stepKey: 'cmd', idempotencyKey: 'cmd', memory: {}, instruction: '' });
  const o = r.output;
  return `📊 Status proyek (${o.today})\nTugas selesai: ${o.progress.done}/${o.progress.total}\nProposal final: ${o.proposal.final}/${o.proposal.total} (kosong ${o.proposal.empty})\nRisiko tinggi/kritis: ${o.risks.filter((x: any) => ['high', 'critical'].includes(x.level)).map((x: any) => `${x.code} ${x.title}`).slice(0, 5).join('; ') || 'tidak ada'}\nTerblokir: ${o.blocked.map((b: any) => b.code).join(', ') || 'tidak ada'}\n(Dihitung langsung dari data aplikasi.)`;
}
async function tasksReply(member: typeof schema.members.$inferSelect) {
  const rows = (await db.select().from(schema.tasks).where(eq(schema.tasks.ownerMemberId, member.id))).filter((x) => x.status !== 'done');
  return rows.length ? rows.slice(0, 15).map((x) => `• ${taskCode(x.id)} ${x.title} — ${x.status}${x.dueDate ? `, tenggat ${x.dueDate}` : ''}`).join('\n') : 'Tidak ada tugas terbuka untuk Anda.';
}
async function approvalsReply(actor: Actor) {
  const rows = (await db.select().from(schema.approvals).where(eq(schema.approvals.status, 'pending')).orderBy(desc(schema.approvals.id)).limit(30)).filter((a) => can(actor, `approval.${a.domain}` as any));
  return rows.length ? rows.slice(0, 10).map((a) => `#${a.id} [${a.domain}] ${a.summary}`).join('\n') + '\n\nBalas /setuju N atau /tolak N.' : 'Tidak ada persetujuan yang menunggu Anda.';
}
async function agentsReply(actor: Actor) {
  const rows = await db.select().from(schema.agents);
  const lines = rows.map((a) => `• ${a.name} (${a.role}) — ${a.status === 'IDLE' ? 'siap' : a.status.toLowerCase()}${a.statusDetail ? `: ${a.statusDetail}`.slice(0, 80) : ''}${can(actor, `agent.use.${a.id}` as any) ? '' : ' 🔒 bukan divisi Anda'}`);
  return `Agen yang bisa dikasih tugas:\n${lines.join('\n')}\n\nContoh: "Raka, buatkan caption Instagram kegiatan minggu ini". Tanpa menyebut nama, tugas dikoordinasikan Lumi.`;
}

/** Commands and requests from a linked team member (Telegram or WhatsApp). Returns the immediate reply. */
export async function handleMemberText(member: typeof schema.members.$inferSelect, channel: 'telegram' | 'whatsapp', threadRef: string, text: string, opts: CaptureOptions = {}): Promise<string> {
  const actor: Actor = { id: member.id, role: member.role, division: member.division };
  const t = text.trim();
  const cmd = /^\/(\w+)(?:@\w+)?\s*(.*)$/s.exec(t);
  const { createExecution, cancelExecution, getExecution, provideInput, execCode } = await import('@/lib/exec/engine');
  if (cmd) {
    const [, c, arg] = cmd;
    switch (c.toLowerCase()) {
      case 'start': case 'help': return helpText(member);
      case 'agents': case 'agen': return agentsReply(actor);
      case 'status': return statusReply(member.id);
      case 'tugas': case 'tasks': return tasksReply(member);
      case 'exec': {
        const ex = await getExecution(Number(arg)).catch(() => null);
        if (!ex || (ex.requestedBy !== member.id && actor.role !== 'ADMIN')) return 'Pekerjaan tidak ditemukan.';
        return ex.finalReport ?? `${execCode(ex.id)}: ${ex.status}${ex.waitingFor ? ` — menunggu: ${ex.waitingFor}` : ''}`;
      }
      case 'jawab': case 'answer': {
        const m = /^(\d+)\s+(.+)$/s.exec(arg); if (!m) return 'Format: /jawab N teks';
        const ex = await getExecution(Number(m[1])).catch(() => null);
        if (!ex || (ex.requestedBy !== member.id && actor.role !== 'ADMIN')) return 'Pekerjaan tidak ditemukan.';
        await provideInput(ex.id, member.id, m[2]); return `Terima kasih — ${execCode(ex.id)} dilanjutkan.`;
      }
      case 'batal': case 'cancel': {
        const ex = await getExecution(Number(arg)).catch(() => null);
        if (!ex || (ex.requestedBy !== member.id && actor.role !== 'ADMIN')) return 'Pekerjaan tidak ditemukan.';
        await cancelExecution(ex.id, member.id); return `${execCode(ex.id)} dibatalkan.`;
      }
      case 'approval': case 'approvals': return approvalsReply(actor);
      case 'setuju': case 'approve': case 'tolak': case 'reject': {
        const { decideApproval } = await import('@/lib/services/domains');
        const ok = /setuju|approve/.test(c);
        try { const r = await decideApproval(actor, Number(arg), ok); return `Persetujuan #${arg}: ${r.status}${r.resultNote ? ` — ${r.resultNote}` : ''}`; }
        catch (e: any) { return `Tidak bisa: ${e.message}`; }
      }
      case 'catat': case 'note': {
        if (arg.trim().length < 3) return 'Format: /catat <info>, mis. /catat mitra udah ketemu Warung Cirebonan';
        const { captureMessage } = await import('@/lib/capture/service');
        try {
          const r = await captureMessage(member, channel, arg.trim());
          return r.reply || 'Tidak ada info yang bisa dicatat.';
        } catch (e) {
          console.error('[capture] failed:', e);
          return CAPTURE_FAILURE_REPLY;
        }
      }
      case 'salah': case 'undo': {
        const { undoCapture } = await import('@/lib/capture/service');
        return undoCapture(actor, Number(String(arg).replace(/\D/g, '')));
      }
      case 'link': return 'Akun ini sudah terhubung.';
      default: return 'Perintah tidak dikenal. Kirim /help.';
    }
  }
  const quick = detectIntent(t);
  if (quick === 'progress') return statusReply(member.id);
  if (quick === 'tasks') return tasksReply(member);
  if (quick === 'approvals') return approvalsReply(actor);
  if (quick === 'agents') return agentsReply(actor);
  if (quick === 'help') return helpText(member);
  const { isCasualChat, casualChatReply } = await import('@/lib/capture/projectUpdate');
  if (isCasualChat(t)) return casualChatReply(t);
  const pending = await db.select().from(schema.executions).where(and(eq(schema.executions.requestedBy, member.id), eq(schema.executions.status, 'WAITING_INPUT'), eq(schema.executions.channel, channel))).orderBy(desc(schema.executions.id)).limit(1);
  if (pending[0] && /^(re:|jawab:)/i.test(t)) {
    await provideInput(pending[0].id, member.id, t.replace(/^(re:|jawab:)\s*/i, '')); return `Input diterima — ${execCode(pending[0].id)} dilanjutkan.`;
  }
  // Information ("mitraku udah ketemu warung cirebonan") is written to the database; requests go to an AI employee.
  let prefix = ''; let instruction = t;
  const { looksLikeRequest, captureMessage } = await import('@/lib/capture/service');
  if (!looksLikeRequest(t)) {
    let r;
    try { r = await captureMessage(member, channel, t, opts); }
    catch (e) { console.error('[capture] failed:', e); return CAPTURE_FAILURE_REPLY; }
    if (!r.request) return r.reply || CAPTURE_FAILURE_REPLY;
    prefix = r.reply ? `${r.reply}\n\n` : ''; instruction = r.request;
  }
  const agentId = routeAgent(instruction, actor);
  const { execution, duplicate } = await createExecution({ agentId, instruction, requestedBy: member.id, channel, channelRef: threadRef });
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
  return prefix + (duplicate ? `Permintaan yang sama sudah berjalan sebagai ${execCode(execution.id)}.` : `Diterima ✅ ${agent.name} (${agent.role}) mengerjakan ${execCode(execution.id)}. Saya kirim hasil & file ke sini setelah selesai dan diverifikasi.${pending[0] ? `\n(Catatan: ${execCode(pending[0].id)} masih menunggu input — balas "jawab: …" atau /jawab ${pending[0].id} teks.)` : ''}`);
}

// ------------------------------------------------------------------ external contacts
const TOPICS: [string, RegExp][] = [['partnership', /kerja ?sama|mitra|partner|kolaborasi|mou/i], ['schedule', /jadwal|kapan|waktu|hari|jam|ketemu|meeting|rapat/i], ['price', /harga|biaya|bayar|ongkos|price/i], ['complaint', /komplain|kecewa|masalah|rusak|keluhan/i], ['question', /\?|apa|bagaimana|gimana|bisa/i]];
export const classifyTopic = (text: string) => TOPICS.find(([, re]) => re.test(text))?.[0] ?? 'general';

export async function onExternalInbound(conv: Conversation, text: string) {
  const topic = classifyTopic(text);
  await db.update(schema.conversations).set({ topic, status: 'waiting_reply', assignedAgent: conv.assignedAgent ?? 'operations' }).where(eq(schema.conversations.id, conv.id));
  const ops = (await db.select().from(schema.members).where(eq(schema.members.division, 'OPERATIONS')))[0];
  const owner = conv.ownerMemberId ?? ops?.id ?? null;
  if (owner && !conv.ownerMemberId) await db.update(schema.conversations).set({ ownerMemberId: owner }).where(eq(schema.conversations.id, conv.id));
  await notify(owner, `New ${conv.channel} message from ${conv.contactName || conv.contactExternalId} (${topic}). A reply draft is being prepared — nothing is sent without approval.`, `/omnichannel?c=${conv.id}`);
  await draftReply(conv.id).catch(() => {});
}

/** AI suggestion for a reply to an external contact. Stored as a draft; sending needs approval. */
export async function draftReply(conversationId: number) {
  const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, conversationId));
  const history = (await db.select().from(schema.messages).where(eq(schema.messages.conversationId, conversationId)).orderBy(desc(schema.messages.id)).limit(12)).reverse();
  const partners = await db.select({ name: schema.partners.name, status: schema.partners.status }).from(schema.partners).limit(30);
  const res = await managedGenerate({
    system: `You are Raka, the Operations agent of a PKM-PI student team (Universitas Gunadarma). Draft a short, polite reply in Indonesian to the external contact. Do not promise dates, prices, decisions or commitments that are not in the history; when the team must decide, say the team will confirm. No invented facts.`,
    prompt: `CONTACT: ${conv.contactName || conv.contactExternalId} via ${conv.channel}, topic ${conv.topic}\nKNOWN PARTNERS: ${partners.map((p) => `${p.name} (${p.status})`).join(', ') || 'none'}\nHISTORY:\n${history.map((m) => `${m.direction === 'in' ? 'THEM' : 'US'}: ${m.body}`).join('\n')}\n\nWrite only the reply text.`,
    maxTokens: 400, light: true, honesty: false,
  });
  return recordMessage({ conversationId, direction: 'out', body: res.text.trim(), status: 'draft', author: 'agent:operations' });
}

/** A person asks to send a (possibly edited) message. Team-member chats send directly; external contacts need approval. */
export async function requestSend(actor: Actor, conversationId: number, body: string, opts: { draftId?: number; artifactIds?: number[] } = {}) {
  const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, conversationId));
  if (!conv) throw new Error('Conversation not found.');
  if (!body.trim()) throw new Error('Message is empty.');
  const { optedOut } = await contactState(conv);
  if (optedOut) throw new Error('This contact opted out of messages.');
  const attachments = [];
  for (const id of opts.artifactIds ?? []) { const [a] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, id)); if (a) attachments.push({ artifactId: a.id, name: a.fileName, kind: a.kind }); }
  let msg: Message | null;
  if (opts.draftId) {
    await db.update(schema.messages).set({ body: body.slice(0, 8000), attachments, author: `member:${actor.id}` }).where(and(eq(schema.messages.id, opts.draftId), eq(schema.messages.status, 'draft')));
    [msg] = await db.select().from(schema.messages).where(eq(schema.messages.id, opts.draftId));
  } else msg = await recordMessage({ conversationId, direction: 'out', body, status: 'draft', author: `member:${actor.id}`, attachments });
  if (!msg) throw new Error('Could not create message.');
  if (conv.memberId) return sendNow(msg.id, actor.id);   // internal team chat
  const ap = await createApproval({ agentId: null, jobId: null, requestedBy: `member:${actor.id}`, domain: 'external', actionType: 'channel_send', summary: `Send ${conv.channel} message to ${conv.contactName || conv.contactExternalId}: "${body.slice(0, 120)}"`, payload: { messageId: msg.id } });
  await db.update(schema.messages).set({ status: 'pending_approval', approvalId: ap.id }).where(eq(schema.messages.id, msg.id));
  return { status: 'pending_approval', approvalId: ap.id };
}

async function contactState(conv: Conversation) {
  if (conv.channel === 'whatsapp') {
    const last = (await db.select().from(schema.messages).where(and(eq(schema.messages.conversationId, conv.id), eq(schema.messages.direction, 'in'))).orderBy(desc(schema.messages.id)).limit(1))[0];
    return { optedOut: !!last && /^(stop|berhenti|unsubscribe)$/i.test(last.body.trim()) };
  }
  return { optedOut: false };
}

/** Performs the send through the official API (idempotent per message). */
export async function sendNow(messageId: number, by: string) {
  const [msg] = await db.select().from(schema.messages).where(eq(schema.messages.id, messageId));
  if (!msg) throw new Error('Message not found.');
  if (msg.status === 'sent' || msg.status === 'delivered' || msg.status === 'read') return { status: msg.status, externalId: msg.externalId };
  const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, msg.conversationId));
  await db.update(schema.messages).set({ status: 'sending' }).where(eq(schema.messages.id, msg.id));
  try {
    let externalId: string | null = null;
    if (conv.channel === 'telegram') { const { telegramSend } = await import('./telegram'); externalId = await telegramSend(conv.externalThreadId, msg.body, msg.attachments); }
    else if (conv.channel === 'whatsapp') { const { whatsappSend } = await import('./whatsapp'); externalId = await whatsappSend(conv, msg.body, msg.attachments); }
    else if (conv.channel === 'instagram') { const { instagramSendDm } = await import('./instagram'); externalId = await instagramSendDm(conv, msg.body); }
    else throw new Error(`Cannot send on ${conv.channel}.`);
    await db.update(schema.messages).set({ status: 'sent', externalId, error: null }).where(eq(schema.messages.id, msg.id));
    await logActivity('member', by, 'channel.send', `${conv.channel} → ${conv.contactName || conv.contactExternalId}: ${msg.body.slice(0, 120)} (external id ${externalId})`);
    publish({ type: 'data', scope: 'omnichannel' });
    return { status: 'sent', externalId };
  } catch (e: any) {
    await db.update(schema.messages).set({ status: 'failed', error: String(e.message ?? e).slice(0, 500) }).where(eq(schema.messages.id, msg.id));
    throw e;
  }
}
