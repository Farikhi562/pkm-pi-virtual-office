/**
 * Quick capture: information a member types (Telegram, WhatsApp, app, /catat) is understood by the free LLM and
 * written to the right records — e.g. "mitraku udah ketemu warung cirebonan" → partner "Warung Cirebonan" + interaction.
 *
 * Safety rules:
 *  - The LLM only proposes structured records; every record is validated (zod) and written by deterministic code.
 *  - Money never goes straight into the ledger: expenses/income become a finance approval.
 *  - A member's division permissions still apply; information outside them is kept as a note and forwarded.
 *  - Every capture can be undone (/batal N) — created rows are removed, updated rows restored.
 *  - If no AI provider is available the text is stored as "pending" and processed later by the background worker.
 */
import { z } from 'zod';
import { and, asc, desc, eq, inArray, isNull, or, lt } from 'drizzle-orm';
import { db, schema } from '@/db';
import { managedGenerate } from '@/lib/llm/managed';
import { can, type Actor } from '@/lib/rbac';
import { logActivity, notify } from '@/lib/audit';
import { createApproval, getTask, updateTask } from '@/lib/services/core';
import { addInteraction, addIssue, addPartner, PARTNER_STATUSES, updatePartner } from '@/lib/services/domains';
import { CATEGORIES } from '@/lib/finance/calc';
import { taskCode, todayISO } from '@/lib/util';
import { CAPTURE_FAILURE_REPLY, detectProjectUpdate, type ProjectUpdateExtraction } from './projectUpdate';

type Member = Pick<typeof schema.members.$inferSelect, 'id' | 'fullName' | 'division' | 'role'>;
export type Capture = typeof schema.captures.$inferSelect;
export interface CaptureOptions {
  /** Traceable reference of the external message, e.g. telegram:<chatId>:<messageId>. */
  sourceRef?: string | null;
  /** Unique key so the same external message/update is never captured twice. */
  idempotencyKey?: string | null;
}
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rec = z.discriminatedUnion('type', [
  z.object({ type: z.literal('partner_update'), partnerName: z.string().min(2).max(200), summary: z.string().min(2).max(2000), status: z.enum(PARTNER_STATUSES).nullish(), date: isoDate.nullish(), channel: z.string().max(40).nullish(), nextFollowUp: isoDate.nullish(), ownerName: z.string().max(200).nullish(), contact: z.string().max(300).nullish(), address: z.string().max(500).nullish() }),
  z.object({ type: z.literal('activity'), title: z.string().min(3).max(200), date: isoDate.nullish(), status: z.enum(['planned', 'done']).nullish(), notes: z.string().max(2000).nullish() }),
  z.object({ type: z.literal('expense'), amount: z.number().int().positive().max(100_000_000), category: z.enum(CATEGORIES), description: z.string().min(2).max(300), date: isoDate.nullish() }),
  z.object({ type: z.literal('task_status'), taskRef: z.string().min(2).max(200), status: z.enum(['in_progress', 'done', 'blocked']), blocker: z.string().max(500).nullish() }),
  z.object({ type: z.literal('tech_issue'), title: z.string().min(3).max(200), issueType: z.enum(['feature', 'bug', 'chore', 'doc', 'test']).nullish(), priority: z.enum(['low', 'medium', 'high', 'critical']).nullish(), description: z.string().max(2000).nullish() }),
  z.object({ type: z.literal('note'), topic: z.string().min(2).max(120), text: z.string().min(2).max(2000) }),
]);
const parsedSchema = z.object({ intent: z.enum(['info', 'request', 'both', 'chat']), records: z.array(rec).max(8).default([]), request: z.string().max(1500).nullish(), reply: z.string().max(400).nullish(), confidence: z.number().min(0).max(1).nullish() });
export type Parsed = z.infer<typeof parsedSchema>;

/** Obvious instructions skip the classifier: they go straight to an AI employee. */
export function looksLikeRequest(text: string) {
  const t = text.trim().toLowerCase();
  return /^(tolong|buat(kan|in)?|bikin(in)?|cari(kan|in)?|analisis|analisa|ringkas(kan)?|rangkum|siapkan|susun(kan)?|cek(kan)?|hitung(kan)?|bandingkan|jelaskan|kirim(kan)?|tuliskan|tulis(in)?|generate|create|make|please|coba)\b/.test(t) || /\?\s*$/.test(t);
}

async function context(member: Member) {
  const [partners, tasks] = await Promise.all([
    db.select({ id: schema.partners.id, name: schema.partners.name, status: schema.partners.status }).from(schema.partners).orderBy(asc(schema.partners.id)).limit(60),
    db.select({ id: schema.tasks.id, title: schema.tasks.title, status: schema.tasks.status, owner: schema.tasks.ownerMemberId }).from(schema.tasks).where(inArray(schema.tasks.status, ['todo', 'in_progress', 'blocked'])).limit(60),
  ]);
  return { partners, tasks: tasks.filter((t) => t.owner === member.id || member.role === 'ADMIN') };
}

export async function understand(text: string, member: Member): Promise<Parsed> {
  const ctx = await context(member);
  const res = await managedGenerate({
    system: `You read short chat messages from a member of an Indonesian PKM-PI student team (${member.fullName}, ${member.division}) and turn INFORMATION into structured records for the project database. Today is ${todayISO()} (Asia/Jakarta).
Decide the intent: "info" (they report something that happened / a fact to remember), "request" (they ask the AI to do something), "both", or "chat" (greeting, thanks, small talk).
Record types (use only what the message clearly says; never invent names, amounts, dates or statuses):
- partner_update: contact/visit/agreement with a partner business (mitra/UMKM/warung/toko). partnerName = the business name as written, Title Case. status only if clear: contacted (first contact), meeting_scheduled, agreed (mitra setuju/deal), declined. date = when it happened (today if "tadi/udah/barusan"; yesterday if "kemarin"). nextFollowUp only if a follow-up date is stated.
- activity: an operational activity done or planned (survey, kunjungan, rapat) when no partner record fits.
- expense: money spent, amount in rupiah as an integer ("150rb"=150000, "1,2jt"=1200000). category one of ${CATEGORIES.join(', ')}.
- task_status: a task finished/started/blocked. taskRef = TASK code or the task title from the list.
- tech_issue: a bug/feature/test result for the software.
- note: any other fact worth remembering (topic + text).
If intent includes a request, put the instruction in "request". "reply": one short friendly Indonesian sentence (no promises).
Known partners: ${ctx.partners.map((p) => `#${p.id} ${p.name} (${p.status})`).join('; ') || 'none'}.
Open tasks of this member: ${ctx.tasks.map((t) => `${taskCode(t.id)} ${t.title} (${t.status})`).join('; ') || 'none'}.
Return ONLY JSON: {"intent":"info","records":[...],"request":null,"reply":"...","confidence":0.9}`,
    prompt: text.slice(0, 2000), maxTokens: 700, light: true, honesty: false,
  });
  const m = /```json\s*([\s\S]*?)```/i.exec(res.text) ?? /(\{[\s\S]*\})/.exec(res.text);
  if (!m) throw new Error('The AI did not return structured data.');
  const raw = JSON.parse(m[1]);
  // Drop invalid records instead of failing the whole message.
  const records = (Array.isArray(raw.records) ? raw.records : []).map((r: any) => rec.safeParse(cleanNulls(r))).filter((r: any) => r.success).map((r: any) => r.data);
  return parsedSchema.parse({ ...cleanNulls(raw), records });
}
const cleanNulls = (o: any) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== null && v !== ''));

const norm = (s: string) => s.toLowerCase().replace(/^(warung|toko|umkm|cv|pt|ud|kedai|rumah makan|rm)\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();
async function findPartner(name: string) {
  const all = await db.select().from(schema.partners);
  const n = norm(name);
  return all.find((p) => norm(p.name) === n) ?? all.find((p) => n.length >= 4 && (norm(p.name).includes(n) || n.includes(norm(p.name))));
}
async function findTask(ref: string, member: Member) {
  const code = /TASK-0*(\d+)/i.exec(ref);
  if (code) return getTask(Number(code[1])).catch(() => null);
  const open = await db.select().from(schema.tasks).where(inArray(schema.tasks.status, ['todo', 'in_progress', 'blocked']));
  const n = ref.toLowerCase();
  const mine = open.filter((t) => t.ownerMemberId === member.id || member.role === 'ADMIN');
  return mine.find((t) => t.title.toLowerCase() === n) ?? mine.find((t) => t.title.toLowerCase().includes(n) || n.includes(t.title.toLowerCase())) ?? null;
}

type Applied = Capture['applied'][number];
async function applyRecords(cap: Capture, member: Member, records: Parsed['records']): Promise<{ applied: Applied[]; lines: string[]; approval: boolean; failures: string[] }> {
  const actor: Actor = { id: member.id, role: member.role, division: member.division };
  const applied: Applied[] = []; const lines: string[] = []; const failures: string[] = []; let approval = false;
  for (const r of records) {
    try {
      if (r.type === 'partner_update') {
        if (!can(actor, 'partner.write')) {
          const ops = await db.select().from(schema.members).where(eq(schema.members.division, 'OPERATIONS'));
          for (const o of ops) await notify(o.id, `Info mitra dari ${member.fullName}: ${r.partnerName} — ${r.summary}`, '/partners');
          lines.push(`ℹ️ Info mitra "${r.partnerName}" diteruskan ke divisi Operasional (kamu tidak punya akses ubah data mitra).`);
          applied.push({ table: 'note', id: 0, created: false, label: `forwarded partner info ${r.partnerName}` });
          continue;
        }
        let p = await findPartner(r.partnerName);
        if (!p) {
          p = await addPartner(actor, { name: r.partnerName, status: r.status ?? 'contacted', ownerName: r.ownerName ?? '', contact: r.contact ?? '', address: r.address ?? '', notes: `Dicatat otomatis dari pesan ${member.fullName} (CAP-${cap.id}).`, nextFollowUp: r.nextFollowUp ?? null });
          applied.push({ table: 'partners', id: p.id, created: true, label: `mitra baru ${p.name}` });
          lines.push(`🤝 Mitra baru: <b>${p.name}</b> (status: ${p.status})`);
        } else {
          const patch: Record<string, any> = {};
          if (r.status && r.status !== p.status) patch.status = r.status;
          if (r.nextFollowUp) patch.nextFollowUp = r.nextFollowUp;
          if (r.contact && !p.contact) patch.contact = r.contact;
          if (r.ownerName && !p.ownerName) patch.ownerName = r.ownerName;
          if (Object.keys(patch).length) {
            const prev = Object.fromEntries(Object.keys(patch).map((k) => [k, (p as any)[k]]));
            await updatePartner(actor, p.id, patch);
            applied.push({ table: 'partners', id: p.id, created: false, prev, label: `update ${p.name}` });
            lines.push(`🤝 ${p.name}: ${Object.entries(patch).map(([k, v]) => `${k} → ${v}`).join(', ')}`);
          }
        }
        const it = await addInteraction(actor, p.id, { date: r.date ?? todayISO(), channel: r.channel ?? 'offline', summary: r.summary });
        applied.push({ table: 'partner_interactions', id: it.id, created: true, label: `interaksi ${p.name}` });
        lines.push(`📝 Interaksi ${it.date}: ${r.summary}`);
      } else if (r.type === 'activity') {
        if (!can(actor, 'ops.write')) { lines.push(`ℹ️ Kegiatan "${r.title}" disimpan sebagai catatan.`); applied.push({ table: 'note', id: 0, created: false, label: r.title }); continue; }
        const [a] = await db.insert(schema.opsActivities).values({ title: r.title, date: r.date ?? todayISO(), status: r.status ?? 'done', notes: r.notes ?? '', responsibleMemberId: member.id }).returning();
        applied.push({ table: 'ops_activities', id: a.id, created: true, label: a.title });
        lines.push(`📌 Kegiatan: ${a.title} (${a.date}, ${a.status})`);
      } else if (r.type === 'expense') {
        // Money is never written directly: it waits for a finance approval.
        const ap = await createApproval({ requestedBy: `member:${member.id}`, domain: 'finance', actionType: 'add_expense', summary: `Pengeluaran dari pesan ${member.fullName}: Rp${r.amount.toLocaleString('id-ID')} — ${r.description} (${r.category})`, payload: { amount: r.amount, category: r.category, description: r.description, date: r.date ?? todayISO(), source: 'belmawa' } });
        applied.push({ table: 'approvals', id: ap.id, created: true, label: `approval pengeluaran Rp${r.amount}` });
        lines.push(`💸 Pengeluaran Rp${r.amount.toLocaleString('id-ID')} (${r.category}) menunggu persetujuan keuangan #${ap.id} — jangan lupa simpan notanya`);
        approval = true;
      } else if (r.type === 'task_status') {
        const t = await findTask(r.taskRef, member);
        if (!t) { lines.push(`❓ Tugas "${r.taskRef}" tidak ketemu — cek kodenya (TASK-…).`); continue; }
        const prev = { status: t.status, blocker: t.blocker };
        await updateTask(actor, t.id, { status: r.status, blocker: r.status === 'blocked' ? (r.blocker ?? 'disebutkan lewat pesan') : undefined });
        applied.push({ table: 'tasks', id: t.id, created: false, prev, label: `${taskCode(t.id)} → ${r.status}` });
        lines.push(`✅ ${taskCode(t.id)} ${t.title} → ${r.status}`);
      } else if (r.type === 'tech_issue') {
        if (!can(actor, 'tech.write')) { lines.push(`ℹ️ Isu teknis "${r.title}" diteruskan ke divisi Teknis.`); for (const o of await db.select().from(schema.members).where(eq(schema.members.division, 'TECHNICAL'))) await notify(o.id, `Isu teknis dari ${member.fullName}: ${r.title}`, '/tech'); continue; }
        const i = await addIssue(actor, { title: r.title, type: r.issueType ?? 'feature', priority: r.priority ?? 'medium', description: r.description ?? `Dicatat dari pesan (CAP-${cap.id})` });
        applied.push({ table: 'tech_issues', id: i.id, created: true, label: `ISS-${i.id}` });
        lines.push(`🛠 Isu teknis ISS-${i.id}: ${i.title}`);
      } else {
        applied.push({ table: 'note', id: 0, created: false, label: r.topic });
        lines.push(`🗒 Catatan (${r.topic}): ${r.text}`);
      }
    } catch (e: any) { const msg = String(e.message).slice(0, 140); failures.push(`${r.type}: ${msg}`); lines.push(`⚠️ Gagal mencatat ${r.type}: ${msg}`); }
  }
  return { applied, lines, approval, failures };
}

export interface CaptureOutcome { capture: Capture; reply: string; request: string | null; duplicate?: boolean; failed?: boolean }

const SOURCE_LABELS: Record<string, string> = { telegram: 'Telegram', whatsapp: 'WhatsApp', command: '/catat', app: 'Aplikasi' };
const SUCCESS_OPENING: Record<ProjectUpdateExtraction['category'], string> = {
  perkembangan_mitra: 'Siap, informasi perkembangan mitra sudah tercatat di database proyek.',
  informasi_mitra: 'Siap, informasi perkembangan mitra sudah tercatat di database proyek.',
  keputusan_proyek: 'Siap, keputusan proyek sudah tercatat di database proyek.',
  update_tugas: 'Siap, update tugas sudah tercatat di database proyek.',
  kegiatan_proyek: 'Siap, informasi kegiatan proyek sudah tercatat di database proyek.',
  proposal: 'Siap, informasi proposal sudah tercatat di database proyek.',
};

function errorText(e: unknown): string {
  return String((e as any)?.message ?? e).slice(0, 500);
}

function failedOutcome(cap: Capture, error: unknown): CaptureOutcome {
  console.error('[capture] database write failed:', errorText(error));
  const msg = errorText(error);
  return {
    capture: { ...cap, status: 'failed', reply: CAPTURE_FAILURE_REPLY, error: msg, processedAt: new Date() },
    reply: CAPTURE_FAILURE_REPLY,
    request: null,
    failed: true,
  };
}

function existingOutcome(cap: Capture): CaptureOutcome {
  const reply = cap.reply || (cap.status === 'applied' ? 'Siap, informasi sudah tercatat di database proyek.' : CAPTURE_FAILURE_REPLY);
  return { capture: cap, reply, request: null, duplicate: true };
}

function buildProjectUpdateConfirmation(cap: Capture, member: Member, extraction: ProjectUpdateExtraction, sideLines: string[]): string {
  const isPartner = extraction.category === 'perkembangan_mitra' || extraction.category === 'informasi_mitra';
  const unknown = (v: string | null) => v && v.trim() ? v : 'belum diketahui';
  const summary = [
    `• Kategori: ${extraction.categoryLabel}`,
    `• Fakta: ${extraction.facts}`,
    ...(isPartner ? [
      `• Nama resmi mitra: ${unknown(extraction.officialPartnerName)}`,
      `• Lokasi: ${unknown(extraction.location)}`,
      `• Status kerja sama: ${unknown(extraction.cooperationStatus)}`,
    ] : []),
    ...(extraction.dateText ? [`• Waktu disebut: ${extraction.dateText}`] : []),
    ...(extraction.personName ? [`• Orang disebut: ${extraction.personName}`] : []),
    ...(extraction.taskObject ? [`• Objek: ${extraction.taskObject}`] : []),
    ...(extraction.status ? [`• Status: ${extraction.status}`] : []),
    ...(extraction.decision ? [`• Keputusan: ${extraction.decision}`] : []),
    ...(extraction.activity ? [`• Kegiatan: ${extraction.activity}`] : []),
    ...sideLines.map((l) => `• ${l.replace(/<\/?b>/g, '')}`),
    `• Sumber: ${SOURCE_LABELS[cap.source] ?? cap.source}${cap.sourceRef ? ` (${cap.sourceRef})` : ''}`,
    `• Dicatat oleh: ${member.fullName} (${member.id})`,
    `• Referensi catatan: CAP-${cap.id}`,
  ];
  return `${SUCCESS_OPENING[extraction.category]}\n\nRingkasan yang disimpan:\n${summary.join('\n')}\n\nSalah catat? Balas /salah ${cap.id}`;
}

async function applyProjectUpdate(cap: Capture, member: Member, extraction: ProjectUpdateExtraction): Promise<CaptureOutcome> {
  const extraRecords: Parsed['records'] = [];
  // Preserve the existing structured partner pipeline when a concrete business name was explicitly mentioned.
  // Unknown details (official name, owner, address, date, cooperation status) stay empty in the extraction.
  const isPartner = extraction.category === 'perkembangan_mitra' || extraction.category === 'informasi_mitra';
  if (isPartner && extraction.mentionedName) {
    extraRecords.push({
      type: 'partner_update',
      partnerName: extraction.mentionedName,
      summary: extraction.facts,
      status: extraction.cooperationStatus && /(setuju|sepakat|deal)/i.test(extraction.cooperationStatus) ? 'agreed' : undefined,
    });
  }

  let applied: Applied[] = []; let sideLines: string[] = []; let failures: string[] = [];
  if (extraRecords.length) {
    const res = await applyRecords(cap, member, extraRecords);
    applied = res.applied; sideLines = res.lines; failures = res.failures;
  }

  const storedExtraction = {
    ...extraction,
    projectUpdate: extraction,
    extractionSource: 'rules',
  };

  if (failures.length) {
    try {
      const [c] = await db.update(schema.captures).set({
        status: 'failed', intent: 'info', extracted: storedExtraction, applied,
        reply: CAPTURE_FAILURE_REPLY, error: failures.join('; ').slice(0, 500), processedAt: new Date(),
      }).where(eq(schema.captures.id, cap.id)).returning();
      if (!c) return failedOutcome(cap, new Error(failures.join('; ')));
      return { capture: c, reply: CAPTURE_FAILURE_REPLY, request: null, failed: true };
    } catch (e) {
      return failedOutcome(cap, e);
    }
  }

  // The capture row itself is the durable team note/project update; mark it applied only after the write succeeds.
  const appliedWithNote: Applied[] = [...applied, { table: 'captures', id: cap.id, created: true, label: `project update ${extraction.categoryLabel}` }];
  const reply = buildProjectUpdateConfirmation(cap, member, extraction, sideLines);
  try {
    const [c] = await db.update(schema.captures).set({
      status: 'applied', intent: 'info', extracted: storedExtraction, applied: appliedWithNote,
      reply, error: null, processedAt: new Date(),
    }).where(eq(schema.captures.id, cap.id)).returning();
    if (!c) return failedOutcome(cap, new Error('Capture row could not be updated.'));
    await logActivity('member', member.id, 'capture.project_update', `CAP-${cap.id}: ${extraction.categoryLabel} — ${extraction.facts.slice(0, 120)}`).catch(() => {});
    return { capture: c, reply, request: null };
  } catch (e) {
    return failedOutcome(cap, e);
  }
}

/** Store first (nothing is lost), then understand + apply. Idempotent when an idempotencyKey is supplied. */
export async function captureMessage(member: Member, source: string, text: string, opts: CaptureOptions = {}): Promise<CaptureOutcome> {
  const cleanText = text.slice(0, 4000);
  const key = opts.idempotencyKey?.trim() || null;
  const sourceRef = opts.sourceRef?.trim() || null;

  if (key) {
    try {
      const [existing] = await db.select().from(schema.captures).where(eq(schema.captures.idempotencyKey, key));
      if (existing) return existingOutcome(existing);
    } catch (e) {
      return failedOutcome({ id: 0, memberId: member.id, source, text: cleanText, sourceRef, idempotencyKey: key, status: 'failed', intent: null, extracted: null, applied: [], reply: null, error: null, attempts: 0, createdAt: new Date(), processedAt: null }, e);
    }
  }

  let cap: Capture;
  try {
    if (key) {
      const rows = await db.insert(schema.captures).values({ memberId: member.id, source, text: cleanText, sourceRef, idempotencyKey: key })
        .onConflictDoNothing({ target: schema.captures.idempotencyKey }).returning();
      if (!rows.length) {
        const [existing] = await db.select().from(schema.captures).where(eq(schema.captures.idempotencyKey, key));
        if (existing) return existingOutcome(existing);
        throw new Error('Idempotent capture conflict without an existing row.');
      }
      cap = rows[0];
    } else {
      const [row] = await db.insert(schema.captures).values({ memberId: member.id, source, text: cleanText, sourceRef }).returning();
      cap = row;
    }
  } catch (e) {
    return failedOutcome({ id: 0, memberId: member.id, source, text: cleanText, sourceRef, idempotencyKey: key, status: 'failed', intent: null, extracted: null, applied: [], reply: null, error: null, attempts: 0, createdAt: new Date(), processedAt: null }, e);
  }
  return processCapture(cap, member);
}

export async function processCapture(cap: Capture, member?: Member): Promise<CaptureOutcome> {
  member ??= (await db.select().from(schema.members).where(eq(schema.members.id, cap.memberId)))[0];

  // Deterministic project-update detection runs before the LLM so informal Telegram updates are never lost
  // when the AI provider is unavailable or misclassifies them as chat.
  const detected = detectProjectUpdate(cap.text);
  if (detected?.kind === 'chat') {
    try {
      const [c] = await db.update(schema.captures).set({
        status: 'chat', intent: 'chat', extracted: { intent: 'chat', projectUpdate: null }, reply: detected.reply, processedAt: new Date(),
      }).where(eq(schema.captures.id, cap.id)).returning();
      return { capture: c ?? cap, reply: detected.reply, request: null };
    } catch (e) {
      return failedOutcome(cap, e);
    }
  }
  if (detected?.kind === 'ambiguous') {
    try {
      const [c] = await db.update(schema.captures).set({
        status: 'ignored', intent: 'clarify', extracted: { intent: 'clarify', ambiguous: true, projectUpdate: null }, reply: detected.reply, processedAt: new Date(),
      }).where(eq(schema.captures.id, cap.id)).returning();
      return { capture: c ?? cap, reply: detected.reply, request: null };
    } catch (e) {
      return failedOutcome(cap, e);
    }
  }
  if (detected?.kind === 'project_update') return applyProjectUpdate(cap, member, detected.extraction);

  let parsed: Parsed;
  try { parsed = await understand(cap.text, member); }
  catch (e: any) {
    try {
      const [c] = await db.update(schema.captures).set({ status: 'pending', attempts: cap.attempts + 1, error: String(e.message).slice(0, 300) }).where(eq(schema.captures.id, cap.id)).returning();
      return { capture: c, request: null, reply: `📥 Pesanmu aku simpan dulu (CAP-${cap.id}). AI-nya lagi nggak tersedia, nanti diproses otomatis di latar belakang dan kamu dikabari.` };
    } catch (e2) {
      return failedOutcome(cap, e2);
    }
  }
  if (parsed.intent === 'chat' && !parsed.records.length) {
    try {
      const [c] = await db.update(schema.captures).set({ status: 'chat', intent: 'chat', extracted: parsed, processedAt: new Date() }).where(eq(schema.captures.id, cap.id)).returning();
      return { capture: c, request: null, reply: parsed.reply ?? '👍' };
    } catch (e) {
      return failedOutcome(cap, e);
    }
  }
  const { applied, lines, approval, failures } = parsed.records.length
    ? await applyRecords(cap, member, parsed.records)
    : { applied: [] as Applied[], lines: [] as string[], approval: false, failures: [] as string[] };
  if (failures.length && !applied.length) {
    try {
      const [c] = await db.update(schema.captures).set({
        status: 'failed', intent: parsed.intent, extracted: parsed, applied: [],
        reply: CAPTURE_FAILURE_REPLY, error: failures.join('; ').slice(0, 500), processedAt: new Date(),
      }).where(eq(schema.captures.id, cap.id)).returning();
      return { capture: c ?? cap, reply: CAPTURE_FAILURE_REPLY, request: null, failed: true };
    } catch (e) {
      return failedOutcome(cap, e);
    }
  }
  const status = applied.length ? (approval ? 'needs_approval' : 'applied') : parsed.request ? 'request' : 'ignored';
  const reply = lines.length
    ? `📝 Dicatat (CAP-${cap.id}):\n${lines.map((l) => `• ${l.replace(/<\/?b>/g, '')}`).join('\n')}\n\nSalah catat? Balas /salah ${cap.id}`
    : parsed.request ? '' : `Aku nggak yakin ada info yang perlu dicatat dari pesan ini — coba tulis lebih jelas ya (mis. nama mitra, apa yang terjadi, kapan).`;
  try {
    const [c] = await db.update(schema.captures).set({ status, intent: parsed.intent, extracted: parsed, applied, reply, processedAt: new Date(), error: null }).where(eq(schema.captures.id, cap.id)).returning();
    if (applied.length) await logActivity('member', member.id, 'capture.apply', `CAP-${cap.id}: ${applied.map((a) => a.label).join(', ')}`).catch(() => {});
    return { capture: c ?? cap, reply, request: parsed.intent === 'request' || parsed.intent === 'both' ? (parsed.request ?? cap.text) : null };
  } catch (e) {
    return failedOutcome(cap, e);
  }
}

export async function undoCapture(actor: Actor, id: number): Promise<string> {
  const [cap] = await db.select().from(schema.captures).where(eq(schema.captures.id, id));
  if (!cap) return `CAP-${id} tidak ditemukan.`;
  if (cap.memberId !== actor.id && actor.role !== 'ADMIN') return 'Hanya pengirimnya (atau ketua) yang bisa membatalkan.';
  if (cap.status === 'undone') return `CAP-${id} sudah dibatalkan sebelumnya.`;
  const done: string[] = [];
  for (const a of [...cap.applied].reverse()) {
    try {
      if (a.table === 'partner_interactions') { await db.delete(schema.partnerInteractions).where(eq(schema.partnerInteractions.id, a.id)); done.push(a.label); }
      else if (a.table === 'partners' && a.created) {
        const others = await db.select().from(schema.partnerInteractions).where(eq(schema.partnerInteractions.partnerId, a.id));
        if (others.length) done.push(`${a.label} dipertahankan (sudah ada interaksi lain)`); else { await db.delete(schema.partners).where(eq(schema.partners.id, a.id)); done.push(a.label); }
      } else if (a.table === 'partners') { await db.update(schema.partners).set(a.prev).where(eq(schema.partners.id, a.id)); done.push(`${a.label} dikembalikan`); }
      else if (a.table === 'ops_activities') { await db.delete(schema.opsActivities).where(eq(schema.opsActivities.id, a.id)); done.push(a.label); }
      else if (a.table === 'tech_issues') { await db.delete(schema.techIssues).where(eq(schema.techIssues.id, a.id)); done.push(a.label); }
      else if (a.table === 'tasks') { await db.update(schema.tasks).set({ status: a.prev.status, blocker: a.prev.blocker }).where(eq(schema.tasks.id, a.id)); done.push(`${a.label} dikembalikan`); }
      else if (a.table === 'approvals') {
        const [ap] = await db.update(schema.approvals).set({ status: 'rejected', resultNote: `Cancelled by ${actor.id} (/salah CAP-${id})`, decidedAt: new Date(), decidedBy: actor.id }).where(and(eq(schema.approvals.id, a.id), eq(schema.approvals.status, 'pending'))).returning();
        done.push(ap ? `${a.label} dibatalkan` : `${a.label} sudah diputuskan — hapus manual di Finance kalau perlu`);
      }
    } catch (e: any) { done.push(`gagal membatalkan ${a.label}: ${String(e.message).slice(0, 100)}`); }
  }
  await db.update(schema.captures).set({ status: 'undone' }).where(eq(schema.captures.id, id));
  await logActivity('member', actor.id, 'capture.undo', `CAP-${id}`);
  return done.length ? `↩️ CAP-${id} dibatalkan:\n${done.map((d) => `• ${d}`).join('\n')}` : `CAP-${id} tidak mengubah data apa pun.`;
}

/** Background: retry captures that waited for an AI provider. Returns replies to deliver. */
export async function drainCaptures(limit = 10) {
  const rows = await db.select().from(schema.captures).where(and(eq(schema.captures.status, 'pending'), lt(schema.captures.attempts, 6), or(isNull(schema.captures.processedAt), lt(schema.captures.createdAt, new Date())))).orderBy(asc(schema.captures.id)).limit(limit);
  const out: { capture: Capture; reply: string; request: string | null }[] = [];
  for (const c of rows) { const r = await processCapture(c); if (r.capture.status !== 'pending') out.push(r); else break; }
  return out;
}

export async function recentCaptures(memberId?: string, limit = 15) {
  const q = db.select().from(schema.captures);
  return (memberId ? q.where(eq(schema.captures.memberId, memberId)) : q).orderBy(desc(schema.captures.id)).limit(limit);
}
