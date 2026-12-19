'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '@/lib/auth';
import { run, type ActionState } from '@/lib/actionResult';
import { UserError } from '@/lib/services/core';
import * as intel from '@/lib/intel/service';
import * as ev from '@/lib/evidence/service';
import { EVIDENCE_CATEGORIES, evCode } from '@/lib/evidence/constants';
import { enqueueJob } from '@/lib/agents/orchestrator';
import { db, schema } from '@/db';
import { eq } from 'drizzle-orm';
import { parseCode } from '@/lib/util';

const s = (fd: FormData, k: string) => { const v = fd.get(k); return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined; };

// ---------- Project Intelligence ----------
export async function saveMilestoneAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    await intel.saveMilestone(me, { title: s(fd, 'title') ?? '', description: s(fd, 'description') ?? '', dueDate: s(fd, 'dueDate') ?? '', status: (s(fd, 'status') as any) ?? 'planned' }, s(fd, 'id') ? Number(s(fd, 'id')) : undefined);
    revalidatePath('/intelligence'); return 'Milestone saved.';
  });
}
export async function setDependenciesAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const deps = (s(fd, 'deps') ?? '').split(/[\s,]+/).filter(Boolean).map((x) => parseCode(x, 'TASK')).filter((x): x is number => !!x);
    const ms = s(fd, 'milestoneId');
    await intel.setDependencies(me, Number(fd.get('taskId')), deps, ms === undefined ? undefined : ms === 'none' ? null : Number(ms));
    revalidatePath('/intelligence'); return 'Dependencies saved.';
  });
}
export async function briefingAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const b = await intel.createBriefing(me, String(fd.get('memberId')), fd.get('ai') === 'on');
    revalidatePath('/intelligence'); return b.jobId ? `Briefing saved. Lumi is writing the AI narrative (JOB-${String(b.jobId).padStart(3, '0')}).` : 'Briefing generated from project records.';
  });
}
export async function refreshNextAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); const id = String(fd.get('memberId'));
    if (id !== me.id && me.role !== 'ADMIN') throw new UserError('You can only refresh your own recommendations.');
    const c = await intel.generateNextActions(id);
    revalidatePath('/intelligence'); return c.length ? 'Recommendations updated from current records.' : 'Nothing needs action right now.';
  });
}
export async function askAiNextAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const r = await intel.askAiForNextActions(me, String(fd.get('memberId')));
    revalidatePath('/intelligence'); return `Nara is reviewing priorities (JOB-${String(r.job.id).padStart(3, '0')}). AI suggestions appear below when done; each must cite real records.`;
  });
}
export async function decideRecAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const action = String(fd.get('action')) as any;
    await intel.decideRecommendation(me, Number(fd.get('id')), action, { title: s(fd, 'title'), reason: s(fd, 'reason'), priority: s(fd, 'priority') as any, suggestedOwner: s(fd, 'owner'), dueDate: s(fd, 'due') ?? null });
    revalidatePath('/intelligence'); revalidatePath('/tasks');
    return action === 'convert' ? 'Converted to a task.' : action === 'edit' ? 'Updated.' : `Marked ${action}ed.`;
  });
}

// ---------- Evidence Vault ----------
export async function createEvidenceAction(_: ActionState, fd: FormData) {
  let id = 0;
  const r = await run(async () => {
    const me = await requireMember();
    const f = fd.get('file');
    const row = await ev.createEvidence(me, { title: s(fd, 'title') ?? '', category: s(fd, 'category') ?? '', source: s(fd, 'source') ?? '', collectedAt: s(fd, 'collectedAt') ?? null, responsibleMemberId: s(fd, 'responsible') ?? me.id, notes: s(fd, 'notes') ?? '', content: String(fd.get('content') ?? '') }, f instanceof File ? f : null);
    const sec = s(fd, 'sectionId'); if (sec) await ev.linkSection(me, row.id, Number(sec), true);
    id = row.id; return `${evCode(row.id)} saved.`;
  });
  if (r?.ok && id) redirect(`/evidence/${id}`);
  return r;
}
export async function updateEvidenceAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); const id = Number(fd.get('id'));
    await ev.updateEvidence(me, id, { title: s(fd, 'title'), category: s(fd, 'category'), source: String(fd.get('source') ?? ''), collectedAt: s(fd, 'collectedAt') ?? null, responsibleMemberId: s(fd, 'responsible') ?? null, notes: String(fd.get('notes') ?? ''), content: String(fd.get('content') ?? '') });
    revalidatePath(`/evidence/${id}`); return 'Saved.';
  });
}
export async function evidenceStatusAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); const id = Number(fd.get('id'));
    await ev.setEvidenceStatus(me, id, String(fd.get('to')) as any, String(fd.get('note') ?? ''));
    revalidatePath(`/evidence/${id}`); revalidatePath('/evidence'); return 'Status updated.';
  });
}
export async function linkEvidenceAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); const id = Number(fd.get('id'));
    await ev.linkSection(me, id, Number(fd.get('sectionId')), fd.get('link') !== 'remove');
    revalidatePath(`/evidence/${id}`); revalidatePath('/evidence'); return 'Links updated.';
  });
}
export async function extractEvidenceAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); const id = Number(fd.get('id'));
    const e = await ev.getEvidence(id);
    if (!ev.canEditEvidence(me, e)) throw new UserError('You cannot analyse this item.');
    if (!e.segments.length) throw new UserError('No readable text yet. Type the content (or a description of a photo) first.');
    if (e.status === 'processing') throw new UserError('AI analysis is already running.');
    const agent = EVIDENCE_CATEGORIES.find((c) => c.id === e.category)?.agent ?? 'coordinator';
    const { job } = await enqueueJob({ agentId: agent, kind: 'EVIDENCE_EXTRACT', requestedBy: me.id, prompt: `Extract facts from ${evCode(id)} "${e.title}"`, payload: { evidenceId: id, prevStatus: e.status } });
    await db.update(schema.evidence).set({ status: 'processing', extractionStatus: 'queued', extractionJobId: job.id, updatedAt: new Date() }).where(eq(schema.evidence.id, id));
    await db.insert(schema.evidenceEvents).values({ evidenceId: id, actor: me.id, action: 'ai_requested', fromStatus: e.status, toStatus: 'processing', note: `JOB-${String(job.id).padStart(3, '0')} (${agent} agent)` });
    revalidatePath(`/evidence/${id}`); return `AI extraction queued (JOB-${String(job.id).padStart(3, '0')}). The ${agent} agent will read the document.`;
  });
}
export async function reextractTextAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); const id = Number(fd.get('id')); await ev.reextract(me, id); revalidatePath(`/evidence/${id}`); return 'Text re-read from the file.'; });
}
export async function researchAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const ids = fd.getAll('evidenceIds').map(Number).filter(Boolean);
    const q = s(fd, 'question'); if (!q) throw new UserError('Write a research question.');
    if (!ids.length) throw new UserError('Select at least one source.');
    const { job } = await enqueueJob({ agentId: 'product', kind: 'RESEARCH_EVIDENCE', requestedBy: me.id, prompt: `Research: ${q}`.slice(0, 300), payload: { evidenceIds: ids, question: q } });
    revalidatePath('/evidence'); return `Research question sent to Nara (JOB-${String(job.id).padStart(3, '0')}). Only your selected sources are used — no internet.`;
  });
}
