/**
 * Autonomous execution engine.
 * REQUEST → PLANNING (free LLM proposes a plan from the allowlisted tools; validated; a deterministic playbook is used when the plan is unusable)
 * → EXECUTING (one step at a time, checkpoint after every step, approvals and delegation pause the run)
 * → VERIFYING (every file is re-opened and checked) → COMPLETED / FAILED, with a final report built from what actually happened.
 * Serverless-safe: work runs in short slices with a lease (lockedUntil); an interrupted run resumes from the last finished step.
 */
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { publish } from '@/lib/events';
import { logActivity, notify } from '@/lib/audit';
import { managedGenerate } from '@/lib/llm/managed';
import { anyProviderReady } from '@/lib/llm/health';
import { NoProviderAvailableError, ResourceBudgetError } from '@/lib/llm/types';
import { setAgentStatus } from '@/lib/agents/orchestrator';
import { createApproval } from '@/lib/services/core';
import { artCode } from '@/lib/files';
import { activeGuideline, kbCode } from '@/lib/knowledge/service';
import { TOOLS, canUseTool, toolsFor, type ToolCtx } from './tools';
import { validatePlanReferences } from './planValidation';
import { classifyError, MAX_ATTEMPTS, RETRYABLE, toolTimeout, withTimeout } from './errors';
import { idemScope } from './idem';
import { appUrl } from '@/lib/runtime';

export type Execution = typeof schema.executions.$inferSelect;
export type Step = typeof schema.executionSteps.$inferSelect;
export const execCode = (id: number) => `EXEC-${String(id).padStart(3, '0')}`;
const TERMINAL = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'];
const RUNNABLE = ['QUEUED', 'PLANNING', 'EXECUTING', 'VERIFYING'];
const LEASE_MS = 5 * 60_000;
const MAX_STEPS = 12;

async function event(e: Pick<Execution, 'id' | 'agentId'>, type: string, message: string) {
  await db.insert(schema.agentEvents).values({ jobId: null, agentId: e.agentId, type: `exec_${type}`, message: `${execCode(e.id)} ${message}`.slice(0, 1000) });
  publish({ type: 'exec', executionId: e.id, agentId: e.agentId, event: type, message });
}
async function patch(id: number, v: Partial<Execution>) {
  await db.update(schema.executions).set({ ...v, updatedAt: new Date() }).where(eq(schema.executions.id, id));
  publish({ type: 'data', scope: 'executions' });
}

// ------------------------------------------------------------------ create / control
export async function createExecution(input: { agentId: string; instruction: string; requestedBy: string | null; channel?: string; channelRef?: string | null; parentId?: number | null; workflowId?: string; autonomous?: boolean; priority?: 'security' | 'user_request' | 'urgent_operations' | 'deadline' | 'project_analysis' | 'creative' | 'experiment'; plan?: { goal: string; steps: PlanStep[] } }) {
  const instruction = input.instruction.trim().slice(0, 4000);
  if (instruction.length < 5) throw new Error('The instruction is empty.');
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, input.agentId));
  if (!agent) throw new Error(`Unknown agent "${input.agentId}".`);
  const checkedPlan = input.plan ? validatePlanSteps(input.agentId, input.plan.steps) : null;
  if (checkedPlan?.errors.length) throw new Error(`Invalid execution plan: ${checkedPlan.errors.join('; ')}`);
  const plan = input.plan && checkedPlan ? { ...input.plan, steps: checkedPlan.steps } : undefined;
  const dup = await db.select().from(schema.executions).where(and(eq(schema.executions.agentId, input.agentId), eq(schema.executions.instruction, instruction), inArray(schema.executions.status, RUNNABLE), input.parentId ? eq(schema.executions.parentId, input.parentId) : isNull(schema.executions.parentId)));
  if (dup.length) return { execution: dup[0], duplicate: true };
  const [ex] = await db.insert(schema.executions).values({ agentId: input.agentId, instruction, requestedBy: input.requestedBy, channel: input.channel ?? 'app', channelRef: input.channelRef ?? null, parentId: input.parentId ?? null, workflowId: input.workflowId ?? null }).returning();
  if (plan) {
    await db.insert(schema.executionSteps).values(plan.steps.map((s, k) => ({ executionId: ex.id, idx: k, stepKey: s.id, tool: s.tool, input: s.input, summary: s.why, idempotencyKey: `exec:${ex.id}:r1:${s.id}` })));
    await patch(ex.id, { plan: { goal: plan.goal, source: 'workflow', steps: plan.steps }, status: 'EXECUTING', memory: { _round: 1, ...(input.autonomous ? { _autonomous: true, _priority: input.priority ?? 'project_analysis' } : {}) }, cursor: 0 });
  }
  await event(ex, 'queued', `received from ${input.requestedBy ?? (input.parentId ? execCode(input.parentId) : 'system')} via ${ex.channel}: ${instruction.slice(0, 120)}`);
  await logActivity(input.requestedBy ? 'member' : 'agent', input.requestedBy ?? 'coordinator', 'exec.create', `${execCode(ex.id)} → ${agent.name}: ${instruction.slice(0, 160)}`);
  kick();
  return { execution: ex, duplicate: false };
}

export async function cancelExecution(id: number, by: string) {
  const ex = await getExecution(id);
  if (TERMINAL.includes(ex.status)) throw new Error(`${execCode(id)} is already ${ex.status}.`);
  await patch(id, { status: 'CANCELLED', finishedAt: new Date(), lockedUntil: null, finalReport: (ex.finalReport ?? '') + `\nCancelled by ${by}.` });
  for (const c of await db.select().from(schema.executions).where(eq(schema.executions.parentId, id))) if (!TERMINAL.includes(c.status)) await cancelExecution(c.id, by);
  await event(ex, 'cancelled', `cancelled by ${by}`);
  await settleAgent(ex.agentId);
}

/** Answer to WAITING_INPUT: the instruction is extended and the run re-plans; finished steps and files are kept. */
export async function provideInput(id: number, by: string, text: string) {
  const ex = await getExecution(id);
  if (ex.status !== 'WAITING_INPUT' && ex.status !== 'BLOCKED') throw new Error(`${execCode(id)} is not waiting for input.`);
  const memory = { ...ex.memory, _inputs: [...(ex.memory._inputs ?? []), { by, text: text.slice(0, 2000), at: new Date().toISOString() }] };
  if (ex.workflowId && ex.plan) {
    // Predefined workflow: keep the fixed plan and resume at the step that asked for input.
    await db.update(schema.executionSteps).set({ status: 'pending', error: null, startedAt: null }).where(and(eq(schema.executionSteps.executionId, id), inArray(schema.executionSteps.status, ['failed', 'running'])));
    await patch(id, { status: 'EXECUTING', waitingFor: null, error: null, memory });
    await event(ex, 'input', `input received from ${by}; resuming workflow from the checkpoint`);
    kick();
    return;
  }
  // The old plan is superseded: unfinished steps will not run; finished steps and their files are kept.
  await db.update(schema.executionSteps).set({ status: 'skipped', error: 'superseded by re-plan' }).where(and(eq(schema.executionSteps.executionId, id), inArray(schema.executionSteps.status, ['pending', 'failed', 'running'])));
  await patch(id, { status: 'QUEUED', plan: null, waitingFor: null, error: null, memory });
  await event(ex, 'input', `input received from ${by}; re-planning`);
  kick();
}

export async function retryExecution(id: number) {
  const ex = await getExecution(id);
  if (!['FAILED', 'PARTIAL', 'BLOCKED'].includes(ex.status)) throw new Error(`${execCode(id)} is ${ex.status}; only failed, partial or blocked runs can be retried.`);
  await db.update(schema.executionSteps).set({ status: 'pending', error: null, errorClass: null, attempts: 0 }).where(and(eq(schema.executionSteps.executionId, id), eq(schema.executionSteps.status, 'failed')));
  await db.update(schema.executionSteps).set({ status: 'pending', error: null }).where(and(eq(schema.executionSteps.executionId, id), eq(schema.executionSteps.status, 'skipped'), sql`${schema.executionSteps.error} like 'depends on failed step%'`));
  await patch(id, { status: ex.plan ? 'EXECUTING' : 'QUEUED', error: null, waitingFor: null, finishedAt: null });
  kick();
}

export async function getExecution(id: number) {
  const [ex] = await db.select().from(schema.executions).where(eq(schema.executions.id, id));
  if (!ex) throw new Error(`${execCode(id)} not found.`);
  return ex;
}
export async function executionDetail(id: number) {
  const ex = await getExecution(id);
  const [steps, artifacts, children, approvals] = await Promise.all([
    db.select().from(schema.executionSteps).where(eq(schema.executionSteps.executionId, id)).orderBy(asc(schema.executionSteps.idx)),
    db.select().from(schema.artifacts).where(eq(schema.artifacts.executionId, id)).orderBy(asc(schema.artifacts.id)),
    db.select().from(schema.executions).where(eq(schema.executions.parentId, id)).orderBy(asc(schema.executions.id)),
    db.select().from(schema.approvals).where(and(eq(schema.approvals.actionType, 'exec_step'), sql`(${schema.approvals.payload}->>'executionId')::int = ${id}`)),
  ]);
  return { ex, steps, artifacts, children, approvals };
}
export async function listExecutions(limit = 60) { return db.select().from(schema.executions).orderBy(desc(schema.executions.id)).limit(limit); }

// ------------------------------------------------------------------ planning
export interface PlanStep { id: string; tool: string; input: any; why: string }
const has = (s: string, ...w: RegExp[]) => w.some((r) => r.test(s));

/** Deterministic plans for the team's most common requests (used when the AI plan is unusable, and shown to the AI as a recommendation). */
export function playbook(agentId: string, instruction: string): { goal: string; steps: PlanStep[] } | null {
  const t = instruction.toLowerCase();
  const babM = /bab\s*([1-4])/i.exec(instruction);
  const wantsSheet = has(t, /excel|xlsx|spreadsheet|sheet|tabel pelacakan|tracking|lembar kerja|workbook/);
  if (agentId === 'coordinator' && has(t, /operasional|operational|mingguan|weekly|review.*(minggu|week)|laporan lengkap|semua divisi|all divisions/)) {
    return { goal: 'Cross-division operational review', steps: [
      { id: 's1', tool: 'project.report', input: {}, why: 'Current project status from records' },
      { id: 's2', tool: 'agent.delegate', input: { agentId: 'operations', instruction: 'Ringkas kegiatan operasional & mitra minggu ini dari data aplikasi: tugas divisi operasional, rapat, tindak lanjut mitra, hambatan.' }, why: 'Operations input' },
      { id: 's3', tool: 'agent.delegate', input: { agentId: 'finance', instruction: 'Ringkas kondisi keuangan minggu ini dari data aplikasi: realisasi vs RAB, pelanggaran aturan anggaran, bukti yang belum ada.' }, why: 'Finance input' },
      { id: 's4', tool: 'agent.delegate', input: { agentId: 'technical', instruction: 'Ringkas progres teknis minggu ini dari data aplikasi: tugas teknis, bug, hambatan.' }, why: 'Technical input' },
      { id: 's5', tool: 'agent.delegate', input: { agentId: 'product', instruction: 'Ringkas progres proposal minggu ini dari data aplikasi: bagian yang selesai/kosong, cakupan bukti, prioritas berikutnya.' }, why: 'Product input' },
      { id: 's6', tool: 'document.write', input: { title: 'Tinjauan Operasional Mingguan', brief: 'Gabungkan laporan semua divisi menjadi satu tinjauan: ringkasan, per divisi, risiko & hambatan, keputusan yang dibutuhkan, tugas minggu depan. Sebutkan bila ada divisi yang laporannya gagal/kosong.', use: ['s1', 's2', 's3', 's4', 's5'] }, why: 'Consolidate verified reports' },
      { id: 's7', tool: 'document.create', input: { fromStep: 's6', format: 'docx' }, why: 'Deliverable file' },
      { id: 's8', tool: 'document.verify', input: { fromStep: 's7' }, why: 'Check the file' },
    ] };
  }
  if (has(t, /internet|online|\bweb\b|google|browsing|searching|cari(kan)? (di|info|tahu)|berita|news|terbaru|terkini|harga pasar|tren\b/)) {
    const q = instruction.replace(/\b(tolong|coba|please|cari(kan)?|di internet|di google|internet|online)\b/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    return { goal: 'Internet research', steps: [
      { id: 's1', tool: 'web.search', input: { query: q || instruction.slice(0, 300) }, why: 'Search the internet' },
      { id: 's2', tool: 'web.read', input: { ref: 'WEB-1' }, why: 'Read the top result in full' },
      { id: 's3', tool: 'knowledge.search', input: { query: q.slice(0, 200) || instruction.slice(0, 200) }, why: 'Check the official guideline / team documents too' },
      { id: 's4', tool: 'document.write', input: { title: 'Hasil Riset Internet', brief: `Jawab permintaan ini: "${instruction.slice(0, 500)}". Pakai hasil internet [WEB-n] dan dokumen tim/panduan [KB-…]. Bedakan fakta dari sumber dan saran. Jika sumber tidak cukup atau saling bertentangan, katakan tidak yakin. Akhiri dengan daftar Sumber internet.`, use: ['s1', 's2', 's3'] }, why: 'Answer with citations' },
      { id: 's5', tool: 'document.create', input: { fromStep: 's4', format: 'docx' }, why: 'Save' },
      { id: 's6', tool: 'document.verify', input: { fromStep: 's5' }, why: 'Verify' },
    ] };
  }
  if (has(t, /panduan|guideline|pedoman|guide/) && has(t, /gap|kesenjangan|bandingkan|compare|review|tinjau|kekurangan|missing|periksa|cek|analis/)) {
    const topic = babM ? `BAB ${babM[1]}` : 'Sistematika Penulisan Isi Utama Proposal';
    const steps: PlanStep[] = [
      { id: 's1', tool: 'knowledge.retrieve', input: { topic }, why: `Guideline requirements for ${topic}` },
      { id: 's2', tool: 'knowledge.rules', input: { kinds: ['content', 'format', 'disqualification', 'evaluation'] }, why: 'Rules and evaluation criteria' },
      { id: 's3', tool: 'proposal.read', input: {}, why: 'Current proposal content' },
      { id: 's4', tool: 'proposal.review', input: {}, why: 'Deterministic structure and evidence check' },
      { id: 's5', tool: 'evidence.coverage', input: {}, why: 'Supporting evidence per section' },
    ];
    if (wantsSheet) steps.push({ id: 's6', tool: 'spreadsheet.create', input: { template: 'evidence_tracking', title: 'Pelacakan bukti proposal PKM-PI' }, why: 'Tracking workbook' }, { id: 's7', tool: 'spreadsheet.verify', input: { fromStep: 's6' }, why: 'Verify formulas' });
    const n = steps.length;
    steps.push(
      { id: `s${n + 1}`, tool: 'document.write', input: { title: babM ? `Analisis Kesenjangan BAB ${babM[1]} terhadap Panduan PKM-PI` : 'Tinjauan Proposal terhadap Panduan PKM-PI', brief: `Untuk ${babM ? `BAB ${babM[1]}` : 'seluruh proposal'}: daftar setiap persyaratan panduan (dengan rujukan halaman), bandingkan dengan isi proposal kita, tandai Terpenuhi / Sebagian / Belum, sebutkan bukti yang hilang, lalu langkah perbaikan yang konkret dan siapa yang mengerjakan.`, use: steps.map((s) => s.id) }, why: 'Structured analysis' },
      { id: `s${n + 2}`, tool: 'document.create', input: { fromStep: `s${n + 1}`, format: 'docx' }, why: 'Downloadable document' },
      { id: `s${n + 3}`, tool: 'document.verify', input: { fromStep: `s${n + 2}` }, why: 'Verify the document' },
    );
    return { goal: `Guideline gap analysis${babM ? ` for BAB ${babM[1]}` : ''}`, steps };
  }
  if (has(t, /keuangan|financial|finance|anggaran|rab|budget|realisasi|pengeluaran/) && (agentId === 'finance' || agentId === 'coordinator')) {
    const usesUpload = has(t, /excel|xlsx|upload|unggah|file|catatan|records|csv/);
    const steps: PlanStep[] = [];
    if (usesUpload) steps.push({ id: 's1', tool: 'spreadsheet.read', input: {}, why: 'Read the uploaded financial records' }, { id: 's2', tool: 'spreadsheet.analyze', input: {}, why: 'Validate columns, missing values, duplicates, unusual values' }, { id: 's3', tool: 'spreadsheet.import_preview', input: {}, why: 'Map to ledger and check against existing records' });
    const k = steps.length;
    steps.push(
      { id: `s${k + 1}`, tool: 'finance.summary', input: {}, why: 'Budget vs realisation, rule checks (deterministic)' },
      { id: `s${k + 2}`, tool: 'knowledge.rules', input: { kinds: ['budget'] }, why: 'Budget rules from the guideline' },
      { id: `s${k + 3}`, tool: 'spreadsheet.create', input: { template: 'budget', title: 'Analisis Anggaran PKM-PI' }, why: 'Excel analysis workbook' },
      { id: `s${k + 4}`, tool: 'spreadsheet.verify', input: { fromStep: `s${k + 3}` }, why: 'Recompute formulas' },
    );
    if (usesUpload) steps.push({ id: `s${k + 5}`, tool: 'spreadsheet.create', input: { template: 'analysis', title: 'Validasi data unggahan', fromStep: 's2' }, why: 'Validation workbook' }, { id: `s${k + 6}`, tool: 'spreadsheet.verify', input: { fromStep: `s${k + 5}` }, why: 'Verify' });
    const m = steps.length;
    steps.push(
      { id: `s${m + 1}`, tool: 'document.write', input: { title: 'Laporan Analisis Keuangan', brief: 'Ringkasan keuangan: anggaran vs realisasi per kategori, pelanggaran aturan (dengan rujukan panduan), ketidakwajaran data, data yang hilang, rekomendasi. Semua angka harus disalin dari sumber; jangan menghitung sendiri.', use: steps.map((s) => s.id) }, why: 'Summary report' },
      { id: `s${m + 2}`, tool: 'document.create', input: { fromStep: `s${m + 1}`, format: 'docx' }, why: 'Deliverable' },
      { id: `s${m + 3}`, tool: 'document.verify', input: { fromStep: `s${m + 2}` }, why: 'Verify' },
    );
    return { goal: 'Financial analysis', steps };
  }
  if (wantsSheet && has(t, /bukti|evidence/)) return { goal: 'Evidence tracking workbook', steps: [
    { id: 's1', tool: 'evidence.coverage', input: {}, why: 'Coverage per section' },
    { id: 's2', tool: 'spreadsheet.create', input: { template: 'evidence_tracking', title: 'Pelacakan bukti proposal PKM-PI' }, why: 'Workbook' },
    { id: 's3', tool: 'spreadsheet.verify', input: { fromStep: 's2' }, why: 'Verify' },
  ] };
  if (wantsSheet && has(t, /tugas|task/)) return { goal: 'Task tracker workbook', steps: [
    { id: 's1', tool: 'spreadsheet.create', input: { template: 'task_tracker', title: 'Pelacak tugas PKM-PI' }, why: 'Workbook' },
    { id: 's2', tool: 'spreadsheet.verify', input: { fromStep: 's1' }, why: 'Verify' },
  ] };
  if (has(t, /progress|progres|status|kondisi|laporan|report|ringkas|briefing/)) return { goal: 'Project status report', steps: [
    { id: 's1', tool: 'project.report', input: {}, why: 'Status from records' },
    { id: 's2', tool: 'evidence.coverage', input: {}, why: 'Evidence status' },
    { id: 's3', tool: 'document.write', input: { title: 'Laporan Progres Proyek', brief: `Jawab permintaan: "${instruction.slice(0, 300)}". Ringkas kondisi, risiko, hambatan, dan 3 prioritas berikutnya berdasarkan data.`, use: ['s1', 's2'] }, why: 'Answer' },
  ] };
  return null;
}

async function makePlan(ex: Execution): Promise<{ goal: string; source: 'ai' | 'playbook'; steps: PlanStep[] } | { missing: string }> {
  const tools = toolsFor(ex.agentId);
  const pb = playbook(ex.agentId, ex.instruction);
  const inputs: any[] = ex.memory._inputs ?? [];
  const done = await db.select().from(schema.executionSteps).where(and(eq(schema.executionSteps.executionId, ex.id), eq(schema.executionSteps.status, 'done')));
  const guide = await activeGuideline();
  const files = await db.select({ id: schema.artifacts.id, fileName: schema.artifacts.fileName, kind: schema.artifacts.kind, source: schema.artifacts.source }).from(schema.artifacts).orderBy(desc(schema.artifacts.id)).limit(12);
  const catalog = tools.map((t) => `- ${t.name}: ${t.description} Example input: ${JSON.stringify(t.example)}`).join('\n');
  try {
    const res = await managedGenerate({
      system: `You are the planner of the AI employee "${ex.agentId}" in a PKM-PI student team. Turn the request into a short executable plan using ONLY these tools. Do not answer the request yourself. Never invent data; when an essential input is missing (e.g. no file uploaded, unclear target), return "missing" with one clear question instead of steps. Steps run in order; references must point to earlier step IDs and the producer must return the required output type. For every media.image, media.carousel, or media.video step, include an earlier social.compose and set fromStep to that step's ID. For social.draft, set fromStep to social.compose and mediaFromStep to a compatible image/carousel/video output; include media.verify for attached media first. Do not infer IDs from the step's position. Give every step a unique descriptive ID. Always finish with verification steps for files you create. Max ${MAX_STEPS} steps.\n\nTOOLS:\n${catalog}`,
      prompt: `REQUEST: ${ex.instruction}\n${inputs.length ? `ADDITIONAL INPUT FROM THE TEAM: ${inputs.map((x) => x.text).join(' | ')}\n` : ''}${done.length ? `ALREADY DONE (do not repeat): ${done.map((d) => `${d.stepKey} ${d.tool}: ${d.summary}`).join(' | ')}\n` : ''}CONTEXT: (team.notes has the latest facts members reported in chat) active guideline: ${guide ? `${kbCode(guide.id)} "${guide.title}"` : 'NONE uploaded'}; files: ${files.map((f) => `${artCode(f.id)} ${f.fileName} (${f.kind}, ${f.source})`).join(', ') || 'none'}.\n${pb ? `RECOMMENDED PLAN (adapt if needed): ${JSON.stringify(pb.steps)}\n` : ''}\nReturn ONLY JSON:\n\`\`\`json\n{"goal":"...","steps":[{"id":"s1","tool":"tool.name","input":{},"why":"..."}],"missing":null}\n\`\`\``,
      maxTokens: 1400, honesty: false,
    }, { priority: ex.memory?._autonomous ? (ex.memory?._priority ?? 'project_analysis') : 'user_request' });
    const j = parseJson(res.text);
    if (j?.missing && (!Array.isArray(j.steps) || !j.steps.length)) return { missing: String(j.missing).slice(0, 600) };
    if (Array.isArray(j?.steps) && j.steps.length) {
      const checked = validatePlanSteps(ex.agentId, j.steps);
      if (checked.errors.length) return { missing: `Plan preflight failed before running tools: ${checked.errors.slice(0, 5).join('; ')}`.slice(0, 600) };
      if (checked.steps.length) return { goal: String(j.goal ?? pb?.goal ?? 'Task').slice(0, 200), source: 'ai', steps: checked.steps };
    }
  } catch (e) {
    if (e instanceof ResourceBudgetError) throw e;
    if (e instanceof NoProviderAvailableError && !pb) throw e;
  }
  if (pb) {
    const checked = validatePlanSteps(ex.agentId, pb.steps);
    if (checked.errors.length) return { missing: `Saved workflow failed preflight: ${checked.errors.slice(0, 5).join('; ')}`.slice(0, 600) };
    return { ...pb, source: 'playbook', steps: checked.steps };
  }
  return { missing: 'I could not turn this request into executable steps with my tools. Please describe the deliverable you need (e.g. "a Word report of …" or "an Excel sheet with …").' };
}

export function validateSteps(agentId: string, raw: any): PlanStep[] {
  const checked = validatePlanSteps(agentId, raw);
  return checked.errors.length ? [] : checked.steps;
}

export function validatePlanSteps(agentId: string, raw: any): { steps: PlanStep[]; errors: string[] } {
  if (!Array.isArray(raw)) return { steps: [], errors: ['steps must be an array'] };
  const steps: PlanStep[] = [];
  const errors: string[] = [];
  for (const [index, candidate] of raw.slice(0, MAX_STEPS).entries()) {
    const tool = String(candidate?.tool ?? '');
    if (!canUseTool(agentId, tool)) { errors.push(`step ${index + 1} uses unknown or disallowed tool "${tool}"`); continue; }
    const parsed = TOOLS[tool].schema.safeParse(candidate.input ?? {});
    if (!parsed.success) { errors.push(`step ${index + 1} ${tool} has invalid input: ${parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`); continue; }
    const id = String(candidate.id ?? `s${index + 1}`).replace(/[^\w-]/g, '').slice(0, 32) || `s${index + 1}`;
    steps.push({ id, tool, input: parsed.data, why: String(candidate.why ?? '').slice(0, 200) });
  }
  if (raw.length > MAX_STEPS) errors.push(`plan exceeds the ${MAX_STEPS}-step limit`);
  const refs = validatePlanReferences(steps);
  return { steps: refs.steps.map((step) => ({ ...step, why: step.why ?? '' })), errors: [...new Set([...errors, ...refs.errors])] };
}
function parseJson(text: string): any | null {
  const m = /```json\s*([\s\S]*?)```/i.exec(text) ?? /(\{[\s\S]*\})/.exec(text);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

// ------------------------------------------------------------------ running
async function claim(id: number): Promise<Execution | null> {
  const [ex] = await db.update(schema.executions).set({ lockedUntil: new Date(Date.now() + LEASE_MS), attempts: sql`${schema.executions.attempts} + 1` })
    .where(and(eq(schema.executions.id, id), inArray(schema.executions.status, RUNNABLE), or(isNull(schema.executions.lockedUntil), lt(schema.executions.lockedUntil, new Date())))).returning();
  return ex ?? null;
}
const release = (id: number) => db.update(schema.executions).set({ lockedUntil: null }).where(eq(schema.executions.id, id));

/** Runs one execution for up to budgetMs. Returns when it is done, paused, or out of time (it will resume later). */
export async function runSlice(id: number, budgetMs = 200_000) {
  const t0 = Date.now();
  const claimed = await claim(id);
  if (!claimed) return;
  let ex = claimed;
  try {
    if (!ex.startedAt) await patch(ex.id, { startedAt: new Date() });
    const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, ex.agentId));
    // ---- planning
    if (!ex.plan) {
      await patch(ex.id, { status: 'PLANNING' });
      await setAgentStatus(agent.id, 'WORKING', `${execCode(ex.id)} planning`, null);
      await event(ex, 'planning', 'understanding the request and planning');
      const pre = await anyProviderReady();
      if (!pre.ready && !playbook(ex.agentId, ex.instruction)) return await blockOnProvider(ex, pre.reason);
      let p;
      try { p = await makePlan(ex); } catch (e: any) { if (e instanceof ResourceBudgetError) return await blockOnProvider(ex, e.message, 'budget'); if (e instanceof NoProviderAvailableError) return await blockOnProvider(ex, e.message); throw e; }
      if ('missing' in p) {
        await patch(ex.id, { status: 'WAITING_INPUT', waitingFor: p.missing });
        await event(ex, 'waiting_input', p.missing);
        await setAgentStatus(agent.id, 'BLOCKED', `Needs input: ${p.missing.slice(0, 120)}`, null);
        await tellRequester(ex, `${agent.name} needs more information for ${execCode(ex.id)}: ${p.missing}`);
        return;
      }
      const round = (ex.memory._round ?? 0) + 1;
      const prevCount = (await db.select({ c: sql<number>`count(*)` }).from(schema.executionSteps).where(eq(schema.executionSteps.executionId, ex.id)))[0]?.c ?? 0;
      const steps = p.steps.map((s, k) => ({ executionId: ex.id, idx: Number(prevCount) + k, stepKey: s.id, tool: s.tool, input: s.input, summary: s.why, idempotencyKey: `exec:${ex.id}:r${round}:${s.id}` }));
      await db.insert(schema.executionSteps).values(steps).onConflictDoNothing();
      await patch(ex.id, { plan: { goal: p.goal, source: p.source, steps: p.steps }, status: 'EXECUTING', memory: { ...ex.memory, _round: round }, cursor: Number(prevCount) });
      await event(ex, 'planned', `${p.source === 'ai' ? 'AI' : 'playbook'} plan with ${p.steps.length} step(s): ${p.steps.map((s) => s.tool).join(' → ')}`);
      ex = await getExecution(ex.id);
    }
    // Re-check persisted plans before the first side effect, including older or resumed executions.
    if (ex.plan && ['EXECUTING', 'QUEUED'].includes(ex.status)) {
      const checked = validatePlanSteps(ex.agentId, ex.plan.steps);
      if (checked.errors.length) {
        const message = `Plan validation failed before tools ran: ${checked.errors.slice(0, 5).join('; ')}`.slice(0, 900);
        await patch(ex.id, { status: 'FAILED', finishedAt: new Date(), error: message });
        await event(ex, 'plan_invalid', message);
        await setAgentStatus(agent.id, 'BLOCKED', `${execCode(ex.id)}: plan needs correction`, null);
        await tellRequester(ex, `${agent.name} stopped ${execCode(ex.id)} before running tools because the execution plan has invalid step references.`);
        return;
      }
      const byId = new Map(checked.steps.map((step) => [step.id, step]));
      for (const step of await db.select().from(schema.executionSteps).where(eq(schema.executionSteps.executionId, ex.id))) {
        const normalized = byId.get(step.stepKey);
        if (step.status === 'pending' && normalized && JSON.stringify(step.input) !== JSON.stringify(normalized.input)) {
          await db.update(schema.executionSteps).set({ input: normalized.input }).where(eq(schema.executionSteps.id, step.id));
        }
      }
      if (JSON.stringify(ex.plan.steps) !== JSON.stringify(checked.steps)) {
        await patch(ex.id, { plan: { ...ex.plan, steps: checked.steps } });
        ex = await getExecution(ex.id);
      }
    }

    // ---- executing
    if (ex.status === 'EXECUTING' || ex.status === 'QUEUED') {
      for (;;) {
        if (Date.now() - t0 > budgetMs) { await event(ex, 'checkpoint', 'time slice used; will resume from the next step'); return; }
        const steps = await db.select().from(schema.executionSteps).where(eq(schema.executionSteps.executionId, ex.id)).orderBy(asc(schema.executionSteps.idx));
        const next = steps.find((s) => !['done', 'skipped', 'failed'].includes(s.status));
        if (!next) break;
        if (next.status === 'waiting_approval') { await waitState(ex, agent, 'WAITING_APPROVAL', `approval #${next.approvalId} for ${next.tool}`); return; }
        if (next.status === 'waiting_child') {
          const [child] = await db.select().from(schema.executions).where(eq(schema.executions.id, next.childExecutionId!));
          if (!child || !TERMINAL.includes(child.status)) { await patch(ex.id, { waitingFor: `${execCode(next.childExecutionId!)} (${child?.agentId})` }); await setAgentStatus(agent.id, 'WORKING', `${execCode(ex.id)} waiting for ${child?.agentId} (${execCode(next.childExecutionId!)})`, null); return; }
          const files = await db.select().from(schema.artifacts).where(eq(schema.artifacts.executionId, child.id));
          const ok = child.status === 'COMPLETED';
          await finishStep(ex, next, ok ? 'done' : 'failed', { agentId: child.agentId, status: child.status, report: child.finalReport, files: files.map((f) => ({ code: artCode(f.id), name: f.fileName, verified: f.verified })) }, `${child.agentId} ${child.status.toLowerCase()} ${execCode(child.id)}${files.length ? ` with ${files.length} file(s)` : ''}`, ok ? null : `delegated run ${child.status}`);
          ex = await getExecution(ex.id);
          continue;
        }
        const tool = TOOLS[next.tool];
        const total = steps.length;
        await db.update(schema.executionSteps).set({ status: 'running', startedAt: new Date() }).where(eq(schema.executionSteps.id, next.id));
        await setAgentStatus(agent.id, /^(knowledge|research|spreadsheet\.(read|analyze))/.test(next.tool) ? 'RESEARCHING' : 'WORKING', `${execCode(ex.id)} · step ${next.idx + 1}/${total} ${next.tool}`, null);
        await event(ex, 'step', `step ${next.idx + 1}/${total} ${next.tool} started`);
        const ctx: ToolCtx = { executionId: ex.id, agentId: ex.agentId, requestedBy: ex.requestedBy, stepKey: next.stepKey, idempotencyKey: next.idempotencyKey, memory: ex.memory, stepTypes: Object.fromEntries(steps.map((step) => [step.stepKey, step.tool])), instruction: [ex.instruction, ...(ex.memory._inputs ?? []).map((x: any) => `Tambahan dari ${x.by}: ${x.text}`)].join('\n') };
        try {
          if (!tool || !canUseTool(ex.agentId, next.tool)) throw new Error(`Tool ${next.tool} is not allowed for ${ex.agentId}.`);
          const input = tool.schema.parse(resolveRefs(next.input, ex.memory));
          const r = await idemScope.run({ key: next.idempotencyKey, n: 0 }, () => withTimeout(tool.run(input, ctx), toolTimeout(next.tool), next.tool));
          if (r.delegate) {
            const { execution: child } = await createExecution({ agentId: r.delegate.agentId, instruction: r.delegate.instruction, requestedBy: ex.requestedBy, parentId: ex.id, channel: 'internal' });
            await db.update(schema.executionSteps).set({ status: 'waiting_child', childExecutionId: child.id, summary: `delegated to ${r.delegate.agentId} as ${execCode(child.id)}` }).where(eq(schema.executionSteps.id, next.id));
            await event(ex, 'delegated', `→ ${r.delegate.agentId} ${execCode(child.id)}: ${r.delegate.instruction.slice(0, 100)}`);
            continue;
          }
          if (r.approval) {
            const ap = await createApproval({ agentId: ex.agentId, jobId: null, requestedBy: `agent:${ex.agentId}`, domain: r.approval.domain, actionType: 'exec_step', summary: `${execCode(ex.id)}: ${r.approval.summary}`, payload: { executionId: ex.id, stepId: next.id, tool: next.tool, data: r.approval.payload } });
            await db.update(schema.executionSteps).set({ status: 'waiting_approval', approvalId: ap.id, summary: r.summary, output: r.output }).where(eq(schema.executionSteps.id, next.id));
            await waitState(ex, agent, 'WAITING_APPROVAL', `approval #${ap.id}: ${r.approval.summary}`);
            await tellRequester(ex, `${agent.name} needs approval #${ap.id} for ${execCode(ex.id)}: ${r.approval.summary}`, '/approvals');
            return;
          }
          if (r.waitingInput) {
            await finishStep(ex, next, 'failed', r.output, r.summary, r.waitingInput);
            await patch(ex.id, { status: 'WAITING_INPUT', waitingFor: r.waitingInput });
            await event(ex, 'waiting_input', r.waitingInput);
            await setAgentStatus(agent.id, 'BLOCKED', `Needs input: ${r.waitingInput.slice(0, 120)}`, null);
            await tellRequester(ex, `${agent.name} paused ${execCode(ex.id)}: ${r.waitingInput}`);
            return;
          }
          await finishStep(ex, next, 'done', r.output, r.summary, null);
          ex = await getExecution(ex.id);
        } catch (e: any) {
          if (e instanceof ResourceBudgetError) {
            await db.update(schema.executionSteps).set({ status: 'pending', startedAt: null }).where(eq(schema.executionSteps.id, next.id));
            return await blockOnProvider(ex, e.message, 'budget');
          }
          if (e instanceof NoProviderAvailableError) {
            await db.update(schema.executionSteps).set({ status: 'pending', startedAt: null }).where(eq(schema.executionSteps.id, next.id));
            return await blockOnProvider(ex, e.message);
          }
          const msg = e?.issues ? `invalid input: ${e.issues.map((x: any) => x.message).join('; ')}` : (e?.message ?? String(e));
          const cls = classifyError(e);
          const attempts = (next.attempts ?? 0) + 1;
          if (RETRYABLE.includes(cls) && attempts < MAX_ATTEMPTS) {
            // Transient problem: keep the checkpoint, retry the same step (same idempotency key → no duplicate files/messages).
            await db.update(schema.executionSteps).set({ status: 'pending', attempts, errorClass: cls, error: `attempt ${attempts} failed (${cls}): ${msg}`.slice(0, 900), startedAt: null }).where(eq(schema.executionSteps.id, next.id));
            await event(ex, 'retry', `${next.tool} ${cls} error, retry ${attempts}/${MAX_ATTEMPTS - 1}: ${msg.slice(0, 160)}`);
            const wait = (cls === 'rate_limited' ? 10_000 : 2_000) * attempts;
            if (Date.now() - t0 + wait > budgetMs) return;
            await new Promise((res) => setTimeout(res, wait));
            continue;
          }
          await db.update(schema.executionSteps).set({ attempts, errorClass: cls }).where(eq(schema.executionSteps.id, next.id));
          await finishStep(ex, next, 'failed', null, `failed (${cls}): ${msg}`, msg);
          const skipped = await skipDependents(ex.id, next.stepKey);
          await event(ex, 'step_failed', `${next.tool} failed (${cls}): ${msg}${skipped.length ? `; skipped dependent step(s) ${skipped.join(', ')}` : ''}; independent steps continue`);
          ex = await getExecution(ex.id);
          continue;
        }
      }
      await patch(ex.id, { status: 'VERIFYING' });
      ex = await getExecution(ex.id);
    }
    // ---- verifying
    if (ex.status === 'VERIFYING') {
      await setAgentStatus(agent.id, 'WORKING', `${execCode(ex.id)} verifying results`, null);
      await event(ex, 'verifying', 'checking all deliverables');
      const v = await verifyExecution(ex);
      await patch(ex.id, { verification: v as any });
      const all = await db.select().from(schema.executionSteps).where(eq(schema.executionSteps.executionId, ex.id));
      const done = all.filter((x) => x.status === 'done').length;
      // PARTIAL only when something usable was delivered: at least one verified file, or (for runs without files) completed steps.
      // A run whose files all fail verification is FAILED, never "partially completed".
      const status = v.ok ? 'COMPLETED' : (v.files.some((f) => f.verified) || (!v.files.length && done > 0)) ? 'PARTIAL' : 'FAILED';
      await patch(ex.id, { status, finishedAt: new Date(), error: v.ok ? null : v.problems.join('; ').slice(0, 900) });
      await report(await getExecution(ex.id), v.ok);
    }
  } finally {
    await release(id);
  }
}

/** Marks every not-yet-run step that (directly or indirectly) uses the failed step's output as skipped. */
async function skipDependents(executionId: number, failedKey: string) {
  const steps = await db.select().from(schema.executionSteps).where(eq(schema.executionSteps.executionId, executionId)).orderBy(asc(schema.executionSteps.idx));
  const bad = new Set([failedKey]); const out: string[] = [];
  for (const st of steps) {
    if (st.status !== 'pending') continue;
    const j = JSON.stringify(st.input ?? {});
    const uses = [...bad].some((k) => j.includes(`"$${k}.`) || j.includes(`"fromStep":"${k}"`) || new RegExp(`"use":\\[[^\\]]*"${k}"`).test(j));
    if (!uses) continue;
    bad.add(st.stepKey); out.push(st.stepKey);
    await db.update(schema.executionSteps).set({ status: 'skipped', error: `depends on failed step ${failedKey}`, finishedAt: new Date() }).where(eq(schema.executionSteps.id, st.id));
  }
  return out;
}
async function finishStep(ex: Execution, step: Step, status: 'done' | 'failed' | 'skipped', output: any, summary: string, error: string | null) {
  await db.update(schema.executionSteps).set({ status, output, summary: summary.slice(0, 1000), error, finishedAt: new Date() }).where(eq(schema.executionSteps.id, step.id));
  if (status === 'done' || output) {
    const fresh = await getExecution(ex.id);
    await patch(ex.id, { memory: { ...fresh.memory, [step.stepKey]: output }, cursor: step.idx + 1 });
  }
  await event(ex, status === 'done' ? 'step_done' : 'step_failed', `${step.tool}: ${summary}`);
}
async function waitState(ex: Execution, agent: { id: string }, status: 'WAITING_APPROVAL', why: string) {
  await patch(ex.id, { status, waitingFor: why });
  await setAgentStatus(agent.id, 'WAITING_APPROVAL', `${execCode(ex.id)}: ${why}`.slice(0, 280), null);
}
async function blockOnProvider(ex: Execution, reason: string, waitFor: 'provider' | 'budget' = 'provider') {
  await patch(ex.id, { status: 'BLOCKED', waitingFor: waitFor, error: `${waitFor === 'budget' ? 'AI budget limit' : 'AI provider unavailable'} — progress saved; execution will resume when available. ${reason}`.slice(0, 900) });
  await event(ex, waitFor === 'budget' ? 'waiting_budget' : 'waiting_provider', `${waitFor === 'budget' ? 'AI resource budget reached' : 'no free AI provider available'}; checkpoint saved`);
  await setAgentStatus(ex.agentId, 'IDLE', waitFor === 'budget' ? 'AI budget restricted — work saved' : 'AI provider unavailable — work saved', null);
}

function resolveRefs(input: any, memory: Record<string, any>): any {
  if (typeof input === 'string') {
    const m = /^\$(\w+)\.([\w.]+)$/.exec(input);
    if (m) return m[2].split('.').reduce((o: any, k) => o?.[k], memory[m[1]]) ?? input;
    return input;
  }
  if (Array.isArray(input)) return input.map((x) => resolveRefs(x, memory));
  if (input && typeof input === 'object') return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, resolveRefs(v, memory)]));
  return input;
}

/** Every generated file is re-opened and checked; unverified files are verified now. */
async function verifyExecution(ex: Execution) {
  const problems: string[] = [];
  const steps = await db.select().from(schema.executionSteps).where(eq(schema.executionSteps.executionId, ex.id));
  const failed = steps.filter((s) => s.status === 'failed');
  if (failed.length) problems.push(`${failed.length} step(s) failed: ${failed.map((s) => s.tool).join(', ')}`);
  const files = await db.select().from(schema.artifacts).where(eq(schema.artifacts.executionId, ex.id));
  for (const f of files) {
    if (f.verified) continue;
    const t = f.kind === 'xlsx' ? TOOLS['spreadsheet.verify'] : f.kind === 'jpg' || f.kind === 'mp4' ? TOOLS['media.verify'] : f.kind === 'docx' || f.kind === 'md' || f.kind === 'pdf' ? TOOLS['document.verify'] : null;
    if (!t) continue;
    const r = await t.run({ artifactId: f.id }, { executionId: ex.id, agentId: ex.agentId, requestedBy: ex.requestedBy, stepKey: 'verify', idempotencyKey: `exec:${ex.id}:verify:${f.id}`, memory: ex.memory, instruction: ex.instruction });
    if (!r.output?.ok) problems.push(r.summary);
  }
  const again = await db.select().from(schema.artifacts).where(eq(schema.artifacts.executionId, ex.id));
  return { ok: problems.length === 0, problems, files: again.map((f) => ({ code: artCode(f.id), name: f.fileName, verified: f.verified })) };
}

/** Final report: built from recorded steps, not written by the AI, so it cannot claim work that did not happen. */
async function report(ex: Execution, ok: boolean) {
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, ex.agentId));
  const steps = await db.select().from(schema.executionSteps).where(eq(schema.executionSteps.executionId, ex.id)).orderBy(asc(schema.executionSteps.idx));
  const files = await db.select().from(schema.artifacts).where(eq(schema.artifacts.executionId, ex.id));
  const writeStep = [...steps].reverse().find((s) => s.tool === 'document.write' && s.status === 'done');
  const pendingHuman: string[] = [];
  for (const s of steps) {
    const o: any = s.output;
    if (s.tool === 'proposal.review' && o?.findings) pendingHuman.push(...o.findings.filter((f: any) => f.severity === 'high').slice(0, 6).map((f: any) => `${f.text}${f.cite ? ` [${f.cite}]` : ''}`));
    if (s.tool === 'evidence.coverage' && o?.sections) { const miss = o.sections.filter((x: any) => x.state === 'missing').map((x: any) => x.code); if (miss.length) pendingHuman.push(`Evidence missing for section(s): ${miss.join(', ')}`); }
    if (s.tool === 'spreadsheet.import_preview' && o?.problems?.length) pendingHuman.push(`${o.problems.length} spreadsheet row(s) need correction before import`);
    if (s.status === 'skipped' && s.error !== 'superseded by re-plan') pendingHuman.push(`Not done: ${s.tool} (${s.error ?? 'skipped'})`);
  }
  const label: Record<string, string> = { COMPLETED: 'Completed (selesai & terverifikasi)', PARTIAL: 'Partially completed (sebagian selesai)', WAITING_APPROVAL: 'Waiting approval', WAITING_INPUT: 'Waiting input', BLOCKED: 'Blocked', FAILED: 'Failed (tidak selesai)', CANCELLED: 'Cancelled' };
  const icon: Record<string, string> = { COMPLETED: '✅', PARTIAL: '🟡', FAILED: '❌', BLOCKED: '⛔', CANCELLED: '⏹' };
  const base = appUrl().replace(/\/$/, '');
  const fileLine = (f: typeof files[number]) => `• ${artCode(f.id)} ${f.fileName} — ${f.verified ? 'terverifikasi' : 'BELUM terverifikasi'}${(f.verification as any)?.problems?.length ? ` (${(f.verification as any).problems.join('; ')})` : ''}\n  ${base}/api/artifacts/${f.id}`;
  const group = (st: string[]) => steps.filter((x) => st.includes(x.status) && x.error !== 'superseded by re-plan');
  const line = (x: Step) => `• ${x.tool} — ${x.summary ?? ''}${x.error && x.status !== 'done' ? ` (${x.errorClass ? `${x.errorClass}: ` : ''}${x.error})` : ''}${x.attempts && x.attempts > 1 ? ` [${x.attempts} attempts]` : ''}`;
  // Evidence/source references actually present in the step outputs (never invented).
  const refs = new Set<string>();
  for (const x of steps) if (x.status === 'done') { const j = JSON.stringify(x.output ?? ''); for (const m of j.matchAll(/\b(?:EV|TASK|KB)-\d+(?: p\.\d+(?: \(hal\. [^)]+\))?)?/g)) { refs.add(m[0]); if (refs.size >= 15) break; } }
  // External messages: "accepted by the API" is not "delivered".
  const msgs = await db.select({ id: schema.messages.id, status: schema.messages.status, error: schema.messages.error, channel: schema.conversations.channel }).from(schema.messages).innerJoin(schema.conversations, eq(schema.conversations.id, schema.messages.conversationId)).where(and(eq(schema.messages.executionId, ex.id), eq(schema.messages.direction, 'out')));
  const webSrc: { ref: string; title: string; url: string }[] = [];
  for (const x of steps) for (const r of ((x.status === 'done' && (x.output as any)?.results) || [])) if (r?.ref?.startsWith?.('WEB-') && !webSrc.some((w) => w.url === r.url)) webSrc.push({ ref: r.ref, title: String(r.title).slice(0, 90), url: r.url });
  const unsure = steps.flatMap((x) => (x.status === 'done' && (x.output as any)?.unsure) || []).slice(0, 10) as string[];
  const done = group(['done']), waiting = group(['waiting_approval', 'waiting_child']), failed = group(['failed']), skipped = group(['skipped']);
  const lines = [
    `${icon[ex.status] ?? '⚠️'} ${execCode(ex.id)} · ${agent.name} · ${label[ex.status] ?? ex.status}`,
    `Permintaan: ${ex.instruction}`,
    `Detail: ${base}/executions/${ex.id}`,
    ...(done.length ? ['', `Selesai (${done.length}):`, ...done.map(line)] : []),
    ...(waiting.length ? ['', `Menunggu persetujuan/agen lain (${waiting.length}):`, ...waiting.map(line)] : []),
    ...(failed.length ? ['', `Gagal (${failed.length}):`, ...failed.map(line)] : []),
    ...(skipped.length ? ['', `Tidak dijalankan (${skipped.length}):`, ...skipped.map(line)] : []),
    '',
    files.length ? 'File:' : 'File: (tidak ada)',
    ...files.map(fileLine),
    ...(msgs.length ? ['', 'Pesan keluar:', ...msgs.map((m) => `• ${m.channel} #${m.id}: ${m.status === 'delivered' || m.status === 'read' ? `terkirim & diterima (${m.status}, dilaporkan penyedia)` : m.status === 'sent' ? 'diterima API penyedia — status pengiriman belum dikonfirmasi' : m.status === 'failed' ? `gagal: ${m.error ?? ''}` : `${m.status} (belum dikirim)`}`)] : []),
    ...(refs.size ? ['', `Rujukan bukti/sumber: ${[...refs].join(', ')}`] : []),
    ...(webSrc.length ? ['', 'Sumber internet (cek sendiri sebelum dipakai):', ...webSrc.map((w) => `• ${w.ref} ${w.title} — ${w.url}`)] : []),
    ...(unsure.length ? ['', '⚠️ Agen TIDAK YAKIN pada poin berikut — coba cek sendiri ya:', ...unsure.map((u) => `• ${u}`)] : []),
    ...(pendingHuman.length ? ['', 'Masih perlu tindakan manusia:', ...pendingHuman.slice(0, 12).map((x) => `• ${x}`)] : []),
    ...(ex.error ? ['', `Masalah: ${ex.error}`] : []),
    '',
    'Catatan: hasil AI adalah draf dan perlu ditinjau tim; ini bukan penilaian resmi.',
  ];
  const finalReport = lines.join('\n');
  await patch(ex.id, { finalReport });
  await event(ex, ok ? 'completed' : ex.status === 'PARTIAL' ? 'partial' : 'failed', ok ? `completed with ${files.length} file(s)` : `ended ${ex.status.toLowerCase()}: ${ex.error ?? ''}`.slice(0, 400));
  await logActivity('agent', ex.agentId, ok ? 'exec.completed' : ex.status === 'PARTIAL' ? 'exec.partial' : 'exec.failed', `${execCode(ex.id)} ${ex.instruction.slice(0, 120)}`);
  await setAgentStatus(ex.agentId, ok ? 'COMPLETED' : 'BLOCKED', ok ? `${execCode(ex.id)} done` : `${execCode(ex.id)}: ${ex.error ?? 'failed'}`.slice(0, 280), null);
  await tellRequester(ex, `${agent.name} ${ok ? 'finished' : ex.status === 'PARTIAL' ? 'partially finished' : 'could not finish'} ${execCode(ex.id)}`, `/executions/${ex.id}`, { report: finalReport, answer: (writeStep?.output as any)?.markdown ?? null, fileIds: files.map((f) => f.id) });
  if (ex.parentId) kick();
}

async function tellRequester(ex: Execution, message: string, link = `/executions/${ex.id}`, full?: { report: string; answer: string | null; fileIds: number[] }) {
  if (ex.requestedBy && !ex.parentId) await notify(ex.requestedBy, message, link);
  if (ex.channel === 'telegram' || ex.channel === 'whatsapp') {
    const { deliverExecutionUpdate } = await import('@/lib/channels/deliver');
    await deliverExecutionUpdate(ex, message, full).catch((e) => console.error('[exec] channel delivery', e));
  }
}

async function settleAgent(agentId: string) {
  const active = await db.select().from(schema.executions).where(and(eq(schema.executions.agentId, agentId), inArray(schema.executions.status, ['PLANNING', 'EXECUTING', 'VERIFYING'])));
  if (!active.length) await setAgentStatus(agentId, 'IDLE', '', null);
}

// ------------------------------------------------------------------ approvals hook (called from decideApproval)
export async function onExecApproval(approval: typeof schema.approvals.$inferSelect, approved: boolean, decidedBy: string): Promise<string> {
  const p: any = approval.payload;
  const [step] = await db.select().from(schema.executionSteps).where(eq(schema.executionSteps.id, Number(p.stepId)));
  if (!step || step.status !== 'waiting_approval') return 'Step is no longer waiting.';
  const ex = await getExecution(Number(p.executionId));
  let note: string;
  if (approved) {
    const tool = TOOLS[step.tool];
    if (!tool?.applyApproved) throw new Error(`Tool ${step.tool} cannot apply approvals.`);
    const r = await tool.applyApproved(p.data, { executionId: ex.id, decidedBy });
    await finishStep(ex, step, 'done', r.output, r.summary, null);
    note = r.summary;
  } else {
    await finishStep(ex, step, 'skipped', step.output, `rejected by ${decidedBy}: ${step.summary ?? ''}`, `rejected by ${decidedBy}`);
    note = 'Step skipped (rejected).';
  }
  if (ex.status === 'WAITING_APPROVAL') await patch(ex.id, { status: 'EXECUTING', waitingFor: null });
  kick();
  return note;
}

// ------------------------------------------------------------------ scheduling
/** Picks runnable executions (parents whose children finished included) and runs them within the time budget. */
/**
 * Runs queued executions. Several AI employees work AT THE SAME TIME (one execution per agent, up to EXEC_CONCURRENCY
 * lanes, default 3), so e.g. Raka, Sena and Bima can each finish their part of a delegated job in parallel.
 * Each execution is still claimed with a lease, so two invocations can never run the same one.
 */
export async function drainExecutions(budgetMs = 230_000) {
  const t0 = Date.now();
  const tried = new Set<number>();
  const busyAgents = new Set<string>();
  const lanes = Math.max(1, Math.min(5, Number(process.env.EXEC_CONCURRENCY ?? 3)));
  const pick = async (): Promise<Execution | undefined> => {
    const now = new Date();
    const cands = await db.select().from(schema.executions).where(and(inArray(schema.executions.status, RUNNABLE), or(isNull(schema.executions.lockedUntil), lt(schema.executions.lockedUntil, now)))).orderBy(asc(schema.executions.id)).limit(20);
    for (const c of cands) {
      if (tried.has(c.id) || busyAgents.has(c.agentId)) continue;
      const waiting = await db.select().from(schema.executionSteps).where(and(eq(schema.executionSteps.executionId, c.id), eq(schema.executionSteps.status, 'waiting_child')));
      if (waiting.length) {
        const kids = await db.select().from(schema.executions).where(inArray(schema.executions.id, waiting.map((w) => w.childExecutionId!)));
        if (!kids.some((k) => TERMINAL.includes(k.status))) { tried.add(c.id); continue; }
      }
      tried.add(c.id); busyAgents.add(c.agentId);   // reserve synchronously before the next await
      return c;
    }
    return undefined;
  };
  let picking = Promise.resolve();
  let active = 0;
  const lane = async () => {
    while (Date.now() - t0 < budgetMs - 5000) {
      let next: Execution | undefined;
      // Serialise picking so two lanes never take the same execution or agent.
      const p = picking.then(async () => { next = await pick(); }); picking = p.catch(() => {}); await p;
      if (!next) {
        if (active === 0) return;
        // Another lane is still working and may create sub-tasks (delegation) — wait briefly, then look again.
        await new Promise((r) => setTimeout(r, 1500)); continue;
      }
      active++;
      try { await runSlice(next.id, Math.max(20_000, budgetMs - (Date.now() - t0) - 5000)); }
      catch (e) { console.error('[exec] slice', e); }
      finally { busyAgents.delete(next.agentId); active--; }
      // A finished child may unblock its parent: let it be considered again.
      if (next.parentId) tried.delete(next.parentId);
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
}

/** Called by housekeeping: resume runs blocked only by the AI provider once one is available again. */
export async function execHousekeeping() {
  const { budgetCanStart } = await import('@/lib/llm/resourceBudget');
  const budgetBlocked = await db.select().from(schema.executions).where(and(eq(schema.executions.status, 'BLOCKED'), eq(schema.executions.waitingFor, 'budget'))).limit(10);
  for (const b of budgetBlocked) {
    const priority = (b.memory?._priority ?? (b.memory?._autonomous ? 'project_analysis' : 'user_request')) as any;
    if ((await budgetCanStart(priority)).allowed) { await patch(b.id, { status: b.plan ? 'EXECUTING' : 'QUEUED', waitingFor: null, error: null }); await event(b, 'resumed', 'AI budget permits this job again; resuming from checkpoint'); }
  }
  const blocked = await db.select().from(schema.executions).where(and(eq(schema.executions.status, 'BLOCKED'), eq(schema.executions.waitingFor, 'provider'))).limit(10);
  if (blocked.length && (await anyProviderReady()).ready) {
    for (const b of blocked) { await patch(b.id, { status: b.plan ? 'EXECUTING' : 'QUEUED', waitingFor: null, error: null }); await event(b, 'resumed', 'a free provider is available again; resuming from checkpoint'); }
  }
  const runnable = await db.select({ id: schema.executions.id }).from(schema.executions).where(and(inArray(schema.executions.status, RUNNABLE), or(isNull(schema.executions.lockedUntil), lt(schema.executions.lockedUntil, new Date())))).limit(1);
  return { runnable: runnable.length > 0 };
}

export function kick() {
  void (async () => {
    const { kickWorker } = await import('@/lib/agents/orchestrator');
    kickWorker();
  })();
}
