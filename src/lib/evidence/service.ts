import { z } from 'zod';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { logActivity } from '@/lib/audit';
import { publish } from '@/lib/events';
import { can, ForbiddenError, type Actor } from '@/lib/rbac';
import { UserError, zParse } from '@/lib/services/core';
import { saveUpload, readUploadBuffer } from '@/lib/uploads';
import { CATEGORY_IDS, EVIDENCE_CATEGORIES, EVIDENCE_STATUSES, evCode } from './constants';
import { segmentsFromDocx, segmentsFromPdf, segmentsFromText, type Segment } from './extract';
import { sectionCoverage } from '@/lib/intel/risk';

type Evidence = typeof schema.evidence.$inferSelect;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const evidenceInput = z.object({
  title: z.string().trim().min(3).max(200),
  category: z.enum(CATEGORY_IDS as [string, ...string[]]),
  source: z.string().max(300).default(''),
  collectedAt: isoDate.nullable().optional(),
  responsibleMemberId: z.string().nullable().optional(),
  taskId: z.number().int().nullable().optional(),
  notes: z.string().max(5000).default(''),
  content: z.string().max(100_000).default(''),
});

async function audit(evidenceId: number, actor: string, action: string, fromStatus: string | null, toStatus: string | null, note = '') {
  await db.insert(schema.evidenceEvents).values({ evidenceId, actor, action, fromStatus, toStatus, note: note.slice(0, 1000) });
}

/** Who may change an evidence item: team leader, the responsible member, or the member whose division owns the category. */
export function canEditEvidence(actor: Actor, e: Pick<Evidence, 'responsibleMemberId' | 'division' | 'createdBy'>) {
  return actor.role === 'ADMIN' || e.responsibleMemberId === actor.id || e.createdBy === actor.id || e.division === actor.division;
}

async function buildSegments(text: string, file: { mime: string; buf: Uint8Array } | null): Promise<Segment[]> {
  const out: Segment[] = [];
  if (text.trim()) out.push(...segmentsFromText(text, 'note ¶'));
  if (file) {
    try {
      if (file.mime === 'application/pdf') out.push(...await segmentsFromPdf(file.buf));
      else if (file.mime.includes('wordprocessingml')) out.push(...await segmentsFromDocx(file.buf));
    } catch (e: any) { console.error('[evidence] text extraction failed', e?.message); }
  }
  return out.slice(0, 400);
}

export async function createEvidence(actor: Actor, input: z.input<typeof evidenceInput>, file?: File | null) {
  if (!can(actor, 'upload')) throw new ForbiddenError();
  const v = zParse(evidenceInput, input);
  const cat = EVIDENCE_CATEGORIES.find((c) => c.id === v.category)!;
  let documentId: number | null = null; let fileInfo: { mime: string; buf: Uint8Array } | null = null;
  if (file && file.size > 0) {
    const doc = await saveUpload(file, { title: v.title, division: cat.division, by: actor.id }, { allowDocx: true });
    documentId = doc.id;
    fileInfo = { mime: doc.mimeType, buf: new Uint8Array(await file.arrayBuffer()) };
  }
  if (!documentId && !v.content.trim()) throw new UserError('Attach a file or type the content (notes, transcript, message).');
  const segments = await buildSegments(v.content, fileInfo);
  const [row] = await db.insert(schema.evidence).values({ ...v, division: cat.division, documentId, segments, createdBy: actor.id, responsibleMemberId: v.responsibleMemberId ?? actor.id }).returning();
  await audit(row.id, actor.id, 'created', null, 'uploaded', `${segments.length} text segment(s)${fileInfo && !segments.some((s) => !s.ref.startsWith('note')) ? '; no machine-readable text in the file (images need a typed description)' : ''}`);
  await logActivity('member', actor.id, 'evidence.create', `${evCode(row.id)} ${row.title}`);
  publish({ type: 'data', scope: 'evidence' });
  return row;
}

export async function getEvidence(id: number) {
  const [e] = await db.select().from(schema.evidence).where(eq(schema.evidence.id, id));
  if (!e) throw new UserError(`${evCode(id)} not found.`);
  return e;
}

export async function updateEvidence(actor: Actor, id: number, patch: Partial<z.input<typeof evidenceInput>>) {
  const e = await getEvidence(id);
  if (!canEditEvidence(actor, e)) throw new ForbiddenError('You cannot edit this evidence item.');
  const v = zParse(evidenceInput.partial(), patch);
  const set: any = { ...v, updatedAt: new Date() };
  if (v.content !== undefined && v.content !== e.content) {
    const fileSegs = e.segments.filter((s) => !s.ref.startsWith('note'));
    set.segments = [...segmentsFromText(v.content, 'note ¶'), ...fileSegs];
    if (e.status === 'verified') set.status = 'awaiting_review';       // changed content must be reviewed again
  }
  if (v.category) set.division = EVIDENCE_CATEGORIES.find((c) => c.id === v.category)!.division;
  const [row] = await db.update(schema.evidence).set(set).where(eq(schema.evidence.id, id)).returning();
  await audit(id, actor.id, 'edited', e.status, row.status, Object.keys(v).join(', '));
  publish({ type: 'data', scope: 'evidence' });
  return row;
}

const TRANSITIONS: Record<string, string[]> = {
  uploaded: ['awaiting_review', 'archived'], processing: [], extracted: ['awaiting_review', 'archived'],
  awaiting_review: ['verified', 'rejected', 'archived'], verified: ['awaiting_review', 'archived'], rejected: ['awaiting_review', 'archived'], archived: ['awaiting_review'],
};

/** Human verification workflow. Only people change verification status; AI never marks anything verified. */
export async function setEvidenceStatus(actor: Actor, id: number, to: (typeof EVIDENCE_STATUSES)[number], note = '') {
  const e = await getEvidence(id);
  if (!TRANSITIONS[e.status]?.includes(to)) throw new UserError(`${evCode(id)} cannot go from ${e.status} to ${to}.`);
  if ((to === 'verified' || to === 'rejected')) {
    if (!(actor.role === 'ADMIN' || e.division === actor.division || e.responsibleMemberId === actor.id)) throw new ForbiddenError('Only the team leader or the responsible division can verify or reject evidence.');
    if (to === 'rejected' && !note.trim()) throw new UserError('Give a reason when rejecting evidence.');
  } else if (!canEditEvidence(actor, e)) throw new ForbiddenError();
  const [row] = await db.update(schema.evidence).set({ status: to, updatedAt: new Date() }).where(eq(schema.evidence.id, id)).returning();
  await audit(id, actor.id, to === 'verified' ? 'verified' : to === 'rejected' ? 'rejected' : 'status', e.status, to, note);
  await logActivity('member', actor.id, `evidence.${to}`, `${evCode(id)} ${e.title}${note ? ' — ' + note : ''}`);
  publish({ type: 'data', scope: 'evidence' });
  return row;
}

export async function linkSection(actor: Actor, evidenceId: number, sectionId: number, link: boolean) {
  const e = await getEvidence(evidenceId);
  const [s] = await db.select().from(schema.proposalSections).where(eq(schema.proposalSections.id, sectionId));
  if (!s) throw new UserError('Proposal section not found.');
  if (!(canEditEvidence(actor, e) || s.ownerMemberId === actor.id || actor.role === 'ADMIN')) throw new ForbiddenError();
  if (link) {
    const exists = await db.select().from(schema.evidenceLinks).where(and(eq(schema.evidenceLinks.evidenceId, evidenceId), eq(schema.evidenceLinks.sectionId, sectionId)));
    if (!exists.length) await db.insert(schema.evidenceLinks).values({ evidenceId, sectionId, linkedBy: actor.id });
  } else await db.delete(schema.evidenceLinks).where(and(eq(schema.evidenceLinks.evidenceId, evidenceId), eq(schema.evidenceLinks.sectionId, sectionId)));
  await audit(evidenceId, actor.id, link ? 'linked' : 'unlinked', null, null, `section ${s.code}`);
  await logActivity('member', actor.id, link ? 'evidence.link' : 'evidence.unlink', `${evCode(evidenceId)} ↔ ${s.code}`);
  publish({ type: 'data', scope: 'evidence' });
}

export async function listEvidence(f: { category?: string; status?: string; q?: string } = {}) {
  const rows = await db.select().from(schema.evidence).orderBy(desc(schema.evidence.id));
  return rows.filter((e) => (!f.category || e.category === f.category) && (!f.status || e.status === f.status) && (!f.q || (e.title + ' ' + e.source + ' ' + e.notes).toLowerCase().includes(f.q.toLowerCase())));
}

export async function evidenceDetail(id: number) {
  const e = await getEvidence(id);
  const [links, events, doc] = await Promise.all([
    db.select({ sectionId: schema.evidenceLinks.sectionId, code: schema.proposalSections.code, title: schema.proposalSections.title })
      .from(schema.evidenceLinks).innerJoin(schema.proposalSections, eq(schema.evidenceLinks.sectionId, schema.proposalSections.id)).where(eq(schema.evidenceLinks.evidenceId, id)),
    db.select().from(schema.evidenceEvents).where(eq(schema.evidenceEvents.evidenceId, id)).orderBy(desc(schema.evidenceEvents.id)),
    e.documentId ? db.select().from(schema.documents).where(eq(schema.documents.id, e.documentId)).then((r) => r[0] ?? null) : Promise.resolve(null),
  ]);
  return { e, links, events, doc };
}

export async function coverage() {
  const [sections, links, ev] = await Promise.all([
    db.select({ id: schema.proposalSections.id, code: schema.proposalSections.code, title: schema.proposalSections.title, ownerMemberId: schema.proposalSections.ownerMemberId, status: schema.proposalSections.status }).from(schema.proposalSections).orderBy(schema.proposalSections.order),
    db.select().from(schema.evidenceLinks),
    db.select({ id: schema.evidence.id, status: schema.evidence.status, category: schema.evidence.category, title: schema.evidence.title }).from(schema.evidence),
  ]);
  const cov = sectionCoverage(sections, links, ev);
  return sections.map((s) => ({ ...s, ...cov.find((c) => c.sectionId === s.id)!, evidence: links.filter((l) => l.sectionId === s.id).map((l) => ev.find((x) => x.id === l.evidenceId)!).filter(Boolean) }));
}

/** Labelled text for the AI, capped to keep free-tier prompts small. */
export function labelledSegments(e: Evidence, budget = 9000) {
  const lines: string[] = []; const labels = new Set<string>(); let used = 0;
  for (const s of e.segments) {
    const label = `${evCode(e.id)} ${s.ref}`;
    const line = `[${label}] ${s.text}`;
    if (used + line.length > budget) break;
    lines.push(line); labels.add(label); used += line.length;
  }
  return { text: lines.join('\n'), labels, truncated: lines.length < e.segments.length };
}

export async function evidenceByIds(ids: number[]) {
  return ids.length ? db.select().from(schema.evidence).where(inArray(schema.evidence.id, ids)) : [];
}

export async function reextract(actor: Actor, id: number) {
  const e = await getEvidence(id);
  if (!canEditEvidence(actor, e) || !e.documentId) throw new UserError('Nothing to re-read.');
  const [doc] = await db.select().from(schema.documents).where(eq(schema.documents.id, e.documentId));
  const buf = await readUploadBuffer(doc.storedName);
  const segs = await buildSegments(e.content, { mime: doc.mimeType, buf });
  await db.update(schema.evidence).set({ segments: segs, updatedAt: new Date() }).where(eq(schema.evidence.id, id));
  await audit(id, actor.id, 'text_extracted', e.status, e.status, `${segs.length} segment(s)`);
}
