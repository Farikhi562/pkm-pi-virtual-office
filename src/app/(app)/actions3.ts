'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { run, type ActionState } from '@/lib/actionResult';
import { UserError, createApproval } from '@/lib/services/core';
import { can, canUseAgent, type Actor } from '@/lib/rbac';
import { artCode, getArtifact, registerUploadedBlob, saveArtifact } from '@/lib/files';
import * as exec from '@/lib/exec/engine';
import * as kb from '@/lib/knowledge/service';
import * as integ from '@/lib/channels/integrations';
import * as hub from '@/lib/channels/hub';
import { TOOLS } from '@/lib/exec/tools';

const s = (fd: FormData, k: string) => { const v = fd.get(k); return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined; };
const actorOf = (m: { id: string; role: string; division: string }): Actor => ({ id: m.id, role: m.role, division: m.division });
const fileBytes = async (f: FormDataEntryValue | null) => { if (!f || typeof f === 'string' || !f.size) throw new UserError('Choose a file.'); return { bytes: new Uint8Array(await (f as File).arrayBuffer()), name: (f as File).name }; };

// ---------------- Agent Execution Center ----------------
export async function assignWorkAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let id = 0;
  const r = await run(async () => {
    const me = await requireMember();
    const agentId = s(fd, 'agentId') ?? 'coordinator';
    if (!canUseAgent(actorOf(me), agentId)) throw new UserError(`You cannot assign work to the ${agentId} agent.`);
    const { execution, duplicate } = await exec.createExecution({ agentId, instruction: s(fd, 'instruction') ?? '', requestedBy: me.id, channel: 'app' });
    id = execution.id;
    return duplicate ? `Already running as ${exec.execCode(execution.id)}.` : `${exec.execCode(execution.id)} started.`;
  });
  if (r?.ok && id) redirect(`/executions/${id}`);
  return r;
}
export async function startWorkflowAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let id = 0;
  const r = await run(async () => {
    const me = await requireMember();
    const { workflow } = await import('@/lib/exec/workflows');
    const w = workflow(s(fd, 'workflowId') ?? '');
    if (!w) throw new UserError('Unknown workflow.');
    if (w.member !== me.id && me.role !== 'ADMIN') throw new UserError(`This is ${w.member}'s workflow; only they or the team leader can start it.`);
    if (!canUseAgent(actorOf(me), w.agentId) && me.role !== 'ADMIN') throw new UserError(`You cannot assign work to the ${w.agentId} agent.`);
    const artifactId = fd.get('artifactId') ? Number(fd.get('artifactId')) : undefined;
    const { execution, duplicate } = await exec.createExecution({ agentId: w.agentId, instruction: `Workflow: ${w.title}${artifactId ? ` (${artCode(artifactId)})` : ''}`, requestedBy: me.id, channel: 'app', workflowId: w.id, plan: { goal: w.title, steps: w.steps({ artifactId }) } });
    id = execution.id;
    return duplicate ? `Already running as ${exec.execCode(execution.id)}.` : `${exec.execCode(execution.id)} started.`;
  });
  if (r?.ok && id) redirect(`/executions/${id}`);
  return r;
}
export async function execControlAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const id = Number(fd.get('id')); const op = s(fd, 'op');
    const ex = await exec.getExecution(id);
    if (ex.requestedBy !== me.id && me.role !== 'ADMIN') throw new UserError('Only the requester or the team leader can change this run.');
    if (op === 'cancel') await exec.cancelExecution(id, me.id);
    else if (op === 'retry') await exec.retryExecution(id);
    else if (op === 'input') await exec.provideInput(id, me.id, s(fd, 'text') ?? '');
    revalidatePath(`/executions/${id}`);
    return op === 'cancel' ? 'Cancelled.' : op === 'retry' ? 'Retrying from the last checkpoint.' : 'Input sent — re-planning with your answer.';
  });
}

// ---------------- Knowledge base ----------------
export async function uploadKnowledgeAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    if (!can(actorOf(me), 'upload')) throw new UserError('You cannot upload files.');
    const files = fd.getAll('file').filter((f) => typeof f !== 'string' && (f as File).size) as File[];
    if (!files.length) throw new UserError('Choose a file.');
    const collection = s(fd, 'collection') ?? 'working';
    if (collection === 'guideline' && me.role !== 'ADMIN') throw new UserError('Only the team leader can upload official guidelines.');
    const out: string[] = [];
    for (const f of files.slice(0, 5)) {
      const d = await kb.addKnowledgeFile(actorOf(me), { bytes: new Uint8Array(await f.arrayBuffer()), fileName: f.name, title: files.length === 1 ? s(fd, 'title') : undefined, collection, versionLabel: s(fd, 'versionLabel') });
      out.push(`${kb.kbCode(d.id)} ${d.status}`);
    }
    revalidatePath('/knowledge');
    return `Processed: ${out.join(', ')}.`;
  });
}
export async function knowledgeAdminAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const id = Number(fd.get('id')); const op = s(fd, 'op');
    if (op === 'activate') await kb.setActiveGuideline(actorOf(me), id);
    else if (op === 'reviewed') await kb.markReviewed(actorOf(me), id);
    else if (op === 'reprocess') { if (me.role !== 'ADMIN') throw new UserError('Leader only.'); await db.update(schema.knowledgeDocs).set({ ocr: {}, status: 'queued' }).where(eq(schema.knowledgeDocs.id, id)); await kb.processKnowledgeDoc(id, { budgetMs: 60_000 }); }
    revalidatePath(`/knowledge/${id}`); revalidatePath('/knowledge');
    return op === 'activate' ? 'This version is now the active guideline. Older versions are kept.' : op === 'reviewed' ? 'Marked as checked by a person.' : 'Re-processed.';
  });
}

// ---------------- Excel workspace ----------------
export async function uploadSheetAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    if (!can(actorOf(me), 'upload')) throw new UserError('You cannot upload files.');
    const { bytes, name } = await fileBytes(fd.get('file'));
    const parent = s(fd, 'parentId') ? Number(s(fd, 'parentId')) : null;
    const a = await saveArtifact(bytes, { title: s(fd, 'title') ?? name, fileName: name, source: 'upload', createdBy: me.id, parentId: parent });
    if (!['xlsx', 'csv', 'xls'].includes(a.kind)) throw new UserError(`${artCode(a.id)} saved, but it is not a spreadsheet (${a.kind}). Use the Knowledge Base for documents.`);
    revalidatePath('/excel');
    return a.kind === 'xls' ? `${artCode(a.id)} saved. Legacy .xls cannot be read — save as .xlsx and upload again.` : `${artCode(a.id)} uploaded (v${a.version}).`;
  });
}
export async function generateSheetAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const template = s(fd, 'template') as any;
    if (template === 'budget' && !can(actorOf(me), 'finance.write') && me.role !== 'ADMIN') throw new UserError('Finance permission needed.');
    const ctx = { executionId: 0, agentId: me.id, requestedBy: me.id, stepKey: 'ui', idempotencyKey: `ui:${Date.now()}`, memory: {} as Record<string, any>, instruction: '' };
    if (template === 'analysis') {
      const id = Number(s(fd, 'artifactId'));
      ctx.memory.a = (await TOOLS['spreadsheet.analyze'].run({ artifactId: id }, ctx)).output;
    }
    const r = await TOOLS['spreadsheet.create'].run({ template, title: s(fd, 'title') ?? 'Workbook', fromStep: template === 'analysis' ? 'a' : undefined }, ctx);
    const art = await getArtifact(r.output.artifactId);
    await db.update(schema.artifacts).set({ agentId: null, createdBy: me.id }).where(eq(schema.artifacts.id, art.id));
    const v = await TOOLS['spreadsheet.verify'].run({ artifactId: art.id }, ctx);
    revalidatePath('/excel');
    return `${r.summary}. ${v.summary}.`;
  });
}
export async function requestImportAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    if (!can(actorOf(me), 'finance.write')) throw new UserError('Finance permission needed.');
    const id = Number(fd.get('artifactId'));
    const ctx = { executionId: 0, agentId: 'finance', requestedBy: me.id, stepKey: 'ui', idempotencyKey: `ui:${id}`, memory: {}, instruction: '' };
    const r = await TOOLS['spreadsheet.import_commit'].run({ artifactId: id, sheet: s(fd, 'sheet') }, ctx);
    if (!r.approval) return r.summary;
    const ap = await createApproval({ agentId: null, jobId: null, requestedBy: `member:${me.id}`, domain: 'finance', actionType: 'import_transactions', summary: r.approval.summary, payload: r.approval.payload });
    revalidatePath('/approvals');
    return `Approval #${ap.id} requested: ${r.approval.summary}. Nothing is written to the ledger until it is approved.`;
  });
}
export async function onedriveAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const { importWorkbook, exportArtifact, syncBack } = await import('@/lib/channels/msgraph');
    if (s(fd, 'op') === 'sync') { const r = await syncBack(actorOf(me), Number(fd.get('artifactId'))); revalidatePath('/excel'); if (!r.ok) throw new UserError(r.message); return r.message; }
    if (s(fd, 'op') === 'import') { const a = await importWorkbook(actorOf(me), String(fd.get('itemId'))); revalidatePath('/excel'); return `Imported as ${artCode(a.id)} (a copy — not live-synced).`; }
    const url = await exportArtifact(actorOf(me), Number(fd.get('artifactId')));
    return `Uploaded to OneDrive: ${url}`;
  });
}

// ---------------- Integrations ----------------
export async function configureIntegrationAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const id = s(fd, 'id') as integ.IntegrationId;
    const values: Record<string, string | undefined> = {};
    for (const f of integ.FIELDS[id]) values[f.key] = s(fd, f.key);
    const flags: Record<string, boolean> = {};
    if (id === 'whatsapp') flags.allowTemplates = fd.get('allowTemplates') === 'on';
    await integ.configureIntegration(actorOf(me), id, values, flags);
    const st = await integ.loadIntegration(id);
    revalidatePath('/integrations');
    return `${id}: ${st.status.replace(/_/g, ' ')} — ${st.statusDetail}`;
  });
}
export async function integrationOpAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const id = s(fd, 'id') as integ.IntegrationId; const op = s(fd, 'op');
    if (op === 'check') { if (me.role !== 'ADMIN') throw new UserError('Leader only.'); const st = await integ.checkIntegration(id); revalidatePath('/integrations'); return `${st.status.replace(/_/g, ' ')} — ${st.statusDetail}`; }
    if (op === 'disconnect') { await integ.disconnectIntegration(actorOf(me), id); revalidatePath('/integrations'); return 'Disconnected; stored credentials deleted.'; }
    if (op === 'test') { if (me.role !== 'ADMIN') throw new UserError('Leader only.'); const m = await integ.safeTest(id, me.id); revalidatePath('/integrations'); return m; }
    if (op === 'insights') { const { fetchInsights } = await import('@/lib/channels/instagram'); const r = await fetchInsights(); revalidatePath('/integrations'); return `Followers ${r.followers}, posts ${r.media}.`; }
    throw new UserError('Unknown operation.');
  });
}
export async function linkChannelAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const channel = s(fd, 'channel') as 'telegram' | 'whatsapp';
    const phone = s(fd, 'phone');
    if (channel === 'whatsapp' && !phone) throw new UserError('Enter your WhatsApp number first.');
    const code = await hub.createLinkCode(me.id, channel, phone);
    const tgc = await integ.loadIntegration('telegram'); const wac = await integ.loadIntegration('whatsapp');
    return channel === 'telegram'
      ? `Kode: ${code} (berlaku 15 menit). Buka Telegram, cari @${tgc.publicConfig.botUsername ?? 'bot tim'} lalu kirim: /link ${code}`
      : `Kode: ${code} (berlaku 15 menit). Dari nomor ${phone}, kirim WhatsApp ke ${wac.publicConfig.displayPhone ?? 'nomor bisnis tim'}: LINK ${code}`;
  });
}

// ---------------- Omnichannel ----------------
export async function sendMessageAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    if (!can(actorOf(me), 'ops.write') && me.role !== 'ADMIN') throw new UserError('Operations permission needed to message contacts.');
    const r: any = await hub.requestSend(actorOf(me), Number(fd.get('conversationId')), s(fd, 'body') ?? '', { draftId: s(fd, 'draftId') ? Number(s(fd, 'draftId')) : undefined });
    revalidatePath('/omnichannel');
    return r.status === 'pending_approval' ? `Waiting for approval #${r.approvalId} before sending.` : `Sent (id ${r.externalId ?? 'n/a'}).`;
  });
}
export async function conversationOpAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const id = Number(fd.get('conversationId')); const op = s(fd, 'op');
    if (op === 'draft') { await hub.draftReply(id); revalidatePath('/omnichannel'); return 'Draft prepared by Raka — edit and send/approve.'; }
    if (op === 'assign') { await db.update(schema.conversations).set({ assignedAgent: s(fd, 'agent') ?? null, ownerMemberId: s(fd, 'owner') ?? null, status: s(fd, 'status') ?? 'open' }).where(eq(schema.conversations.id, id)); revalidatePath('/omnichannel'); return 'Updated.'; }
    if (op === 'task') {
      const { createTask } = await import('@/lib/services/core');
      const [c] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, id));
      const t = await createTask(actorOf(me), { title: `Tindak lanjut ${c.channel}: ${c.contactName || c.contactExternalId}`.slice(0, 200), description: `Percakapan #${c.id} (${c.topic})`, ownerMemberId: c.ownerMemberId ?? me.id, priority: 'medium' });
      revalidatePath('/omnichannel'); return `Task TASK-${String(t.id).padStart(3, '0')} created.`;
    }
    throw new UserError('Unknown operation.');
  });
}
export async function socialMediaAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const id = Number(fd.get('contentId'));
    if (s(fd, 'op') === 'attach') {
      const files = fd.getAll('file').filter((f) => typeof f !== 'string' && (f as File).size) as File[];
      if (!files.length) throw new UserError('Choose image (JPEG) or video (MP4) file(s).');
      const savedIds: number[] = [];
      for (const f of files.slice(0, 10)) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const a = await saveArtifact(bytes, { title: f.name, fileName: f.name, source: 'upload', createdBy: me.id, maxBytes: 30 * 1024 * 1024 });
        if (!['jpg', 'png', 'webp', 'mp4'].includes(a.kind)) throw new UserError('Attach JPEG image(s) for post/carousel or MP4 video for Reels.');
        savedIds.push(a.id);
      }
      await db.update(schema.socialContents).set({ mediaArtifactId: savedIds[0], mediaArtifactIds: savedIds.length >= 2 ? savedIds : [], ...(savedIds.length >= 2 ? { format: 'carousel' } : {}) }).where(eq(schema.socialContents.id, id));
      revalidatePath('/social'); return `${savedIds.length} media file(s) attached (${savedIds.map(artCode).join(', ')}).`;
    }
    const { requestPublish } = await import('@/lib/channels/instagram');
    const ap = await requestPublish(actorOf(me), id);
    revalidatePath('/social'); return `Publishing needs approval #${ap.id}. After approval the app publishes through the official API and checks the result.`;
  });
}

// ---------------- Direct (large) uploads ----------------
export async function registerUploadAction(input: { pathname: string; fileName: string; sha256: string; size: number; purpose: string; extra: Record<string, string> }): Promise<{ ok: boolean; message: string }> {
  const r = await run(async () => {
    const me = await requireMember();
    if (!can(actorOf(me), 'upload')) throw new UserError('You cannot upload files.');
    const { artifact, bytes } = await registerUploadedBlob({ pathname: input.pathname, fileName: input.fileName, sha256: input.sha256, size: input.size, createdBy: me.id, title: input.extra.title });
    if (input.purpose === 'excel') {
      if (!['xlsx', 'csv', 'xls'].includes(artifact.kind)) throw new UserError(`${artCode(artifact.id)} saved, but it is not a spreadsheet.`);
      revalidatePath('/excel');
      return `${artCode(artifact.id)} ${artifact.fileName} uploaded and verified (SHA-256 match).`;
    }
    const collection = input.extra.collection ?? 'working';
    if (collection === 'guideline' && me.role !== 'ADMIN') throw new UserError('Only the team leader can upload official guidelines.');
    const d = await kb.addKnowledgeFile(actorOf(me), { bytes, fileName: artifact.fileName, title: input.extra.title, collection, versionLabel: input.extra.versionLabel, artifactId: artifact.id, inlineBudgetMs: 40_000 });
    if (d.status === 'queued' || d.status === 'processing') { const { kickWorker } = await import('@/lib/agents/orchestrator'); kickWorker(); }
    revalidatePath('/knowledge');
    return `${kb.kbCode(d.id)} ${d.status === 'processing' || d.status === 'queued' ? `processing in the background (OCR ${d.progress.done}/${d.progress.total} pages so far)` : d.status}.`;
  });
  return r ?? { ok: false, message: 'Unknown error' };
}
export async function convertXlsAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const a = await getArtifact(Number(fd.get('artifactId')));
    if (a.kind !== 'xls') throw new UserError('Only legacy .xls files need converting.');
    const { readArtifactBytes } = await import('@/lib/files');
    const { convertXls } = await import('@/lib/excel/workbook');
    const out = await saveArtifact(await convertXls(await readArtifactBytes(a)), { title: a.title, fileName: a.fileName.replace(/\.xls$/i, '') + '.xlsx', source: 'upload', createdBy: me.id, parentId: a.id, kind: 'xlsx', meta: { convertedFrom: a.id, note: 'Converted from .xls: values kept, formatting not carried over.' } });
    revalidatePath('/excel');
    return `Converted to ${artCode(out.id)} (.xlsx, values only). The original .xls is kept.`;
  });
}
export async function summarizeSheetAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const r = await TOOLS['spreadsheet.summarize'].run({ artifactId: Number(fd.get('artifactId')), sheet: s(fd, 'sheet'), groupBy: s(fd, 'groupBy') ?? '', sum: [s(fd, 'sum') ?? ''], chart: (s(fd, 'chart') as any) ?? 'column' }, { executionId: 0, agentId: me.id, requestedBy: me.id, stepKey: 'ui', idempotencyKey: `ui:${Date.now()}`, memory: {}, instruction: '' });
    await TOOLS['spreadsheet.verify'].run({ artifactId: r.output.artifactId }, { executionId: 0, agentId: me.id, requestedBy: me.id, stepKey: 'ui', idempotencyKey: 'v', memory: {}, instruction: '' });
    revalidatePath('/excel');
    return r.summary;
  });
}

// ---------------- Quick capture ----------------
export async function captureAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const text = String(fd.get('text') ?? '').trim();
    if (text.length < 3) throw new UserError('Tulis infonya dulu.');
    const { captureMessage, looksLikeRequest } = await import('@/lib/capture/service');
    if (looksLikeRequest(text)) throw new UserError('Ini terdengar seperti permintaan kerja — kirim lewat Agent Execution Center. Di sini untuk mencatat info/kabar.');
    const r = await captureMessage(me as any, 'app', text);
    revalidatePath('/dashboard');
    return r.reply.replace(/\n+/g, ' ');
  });
}
export async function undoCaptureAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const { undoCapture } = await import('@/lib/capture/service');
    const r = await undoCapture(actorOf(me), Number(fd.get('id')));
    revalidatePath('/dashboard');
    return r.replace(/\n+/g, ' ');
  });
}
