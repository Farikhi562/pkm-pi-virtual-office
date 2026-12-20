import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { UserError } from '@/lib/services/core';
import { logActivity, notify } from '@/lib/audit';
import { publish } from '@/lib/events';
import type { Actor } from '@/lib/rbac';
import { detectKind, getArtifact, readArtifactBytes, saveArtifact, type FileKind } from '@/lib/files';
import { combine, diffRules, extractPages, toSearchQuery, type OcrMap, type Rule } from './extract';

export type KnowledgeDoc = typeof schema.knowledgeDocs.$inferSelect;
export const COLLECTIONS = { guideline: 'Official guideline', internal: 'University / internal guide', working: 'Team working document' } as const;
export const kbCode = (id: number) => `KB-${id}`;
const isLeader = (a: Actor) => a.role === 'ADMIN';

/** Upload → store original → extract → index. ZIP archives are expanded into one document per supported file. */
const ZIP_MAX_ENTRIES = 50, ZIP_MAX_TOTAL = 150 * 1024 * 1024, ZIP_MAX_RATIO = 120;

export async function addKnowledgeFile(actor: Actor | { system: string }, input: { bytes: Uint8Array; fileName: string; title?: string; collection?: string; versionLabel?: string; source?: 'upload' | 'telegram'; artifactId?: number; inlineBudgetMs?: number }) {
  const by = 'system' in actor ? actor.system : actor.id;
  const kind = detectKind(input.bytes, input.fileName);
  if (!kind) throw new UserError('Unsupported file type. Accepted: PDF, DOCX, DOC, XLSX, XLS, CSV, TXT, PPTX, images, ZIP.');
  const collection = (input.collection && input.collection in COLLECTIONS ? input.collection : 'working') as keyof typeof COLLECTIONS;
  if (kind === 'zip') {
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(input.bytes);
    // ZIP-bomb protection: limit entries, total uncompressed size and compression ratio before inflating anything.
    const entries = Object.values(zip.files).filter((f) => !f.dir);
    const sizes = entries.map((f: any) => Number(f._data?.uncompressedSize ?? 0));
    const total = sizes.reduce((a, b) => a + b, 0);
    if (entries.length > ZIP_MAX_ENTRIES) throw new UserError(`ZIP has ${entries.length} files (limit ${ZIP_MAX_ENTRIES}).`);
    if (total > ZIP_MAX_TOTAL || total / Math.max(1, input.bytes.byteLength) > ZIP_MAX_RATIO) throw new UserError('ZIP expands to an unsafe size; it was rejected.');
    const out: KnowledgeDoc[] = []; const skipped: string[] = [];
    for (const f of Object.values(zip.files)) {
      if (f.dir || f.name.startsWith('__MACOSX') || out.length >= 20) continue;
      const b = new Uint8Array(await f.async('uint8array'));
      const k = detectKind(b, f.name);
      if (!k || k === 'zip') { skipped.push(f.name); continue; }
      out.push(await addKnowledgeFile(actor, { bytes: b, fileName: f.name.split('/').pop()!, collection, versionLabel: input.versionLabel, source: input.source }) as KnowledgeDoc);
    }
    if (!out.length) throw new UserError(`The ZIP contained no supported files${skipped.length ? ` (skipped: ${skipped.slice(0, 5).join(', ')})` : ''}.`);
    return out[0];
  }
  const art = input.artifactId ? await getArtifact(input.artifactId) : await saveArtifact(input.bytes, { title: input.title || input.fileName, fileName: input.fileName, source: input.source ?? 'upload', createdBy: 'system' in actor ? null : actor.id, kind });
  const [doc] = await db.insert(schema.knowledgeDocs).values({
    title: (input.title || input.fileName.replace(/\.[^.]+$/, '')).slice(0, 200), collection, versionLabel: (input.versionLabel ?? '').slice(0, 60),
    artifactId: art.id, status: 'queued', uploadedBy: by,
  }).returning();
  await logActivity('system' in actor ? 'system' : 'member', by, 'knowledge.upload', `${kbCode(doc.id)} ${doc.title}`);
  // Small/digital files finish inline; scanned documents continue in the background queue (page-level checkpoints).
  return processKnowledgeDoc(doc.id, { bytes: input.bytes, kind, budgetMs: input.inlineBudgetMs ?? 60_000 });
}

const LEASE_MS = 5 * 60_000;

/** Processes a document within a time budget. OCR results are saved page by page, so a long scan resumes where it stopped. */
export async function processKnowledgeDoc(docId: number, opts: { bytes?: Uint8Array; kind?: FileKind; budgetMs?: number } = {}) {
  const deadline = Date.now() + (opts.budgetMs ?? 230_000);
  const [claimed] = await db.update(schema.knowledgeDocs).set({ lockedUntil: new Date(Date.now() + LEASE_MS), status: 'processing' })
    .where(and(eq(schema.knowledgeDocs.id, docId), or(isNull(schema.knowledgeDocs.lockedUntil), lt(schema.knowledgeDocs.lockedUntil, new Date())))).returning();
  if (!claimed) return getKnowledge(docId);   // another invocation is working on it
  const doc = claimed;
  try {
    const art = await getArtifact(doc.artifactId);
    const buf = opts.bytes ?? await readArtifactBytes(art);
    const kind = (opts.kind ?? art.kind) as FileKind;
    const ex = await extractPages(kind, buf);
    const ocr: OcrMap = { ...(doc.ocr as OcrMap) };
    const pending = ex.ocrJobs.filter((j) => !ocr[String(j.page)]);
    if (pending.length) {
      const { ocrImage, renderPdfPage } = await import('./ocr');
      for (const j of pending) {
        if (Date.now() > deadline - 12_000) {
          await db.update(schema.knowledgeDocs).set({ ocr, progress: { done: Object.keys(ocr).length, total: ex.ocrJobs.length, stage: 'ocr' }, lockedUntil: null }).where(eq(schema.knowledgeDocs.id, doc.id));
          publish({ type: 'data', scope: 'knowledge' });
          return getKnowledge(doc.id);   // resumes in the background queue
        }
        let r: { text: string; confidence: number; ms: number };
        try { r = await ocrImage(j.bytes ?? await renderPdfPage(buf, j.pdfPage!, 2)); }
        catch (e: any) { r = { text: '', confidence: 0, ms: 0 }; console.error('[ocr]', e?.message); }
        ocr[String(j.page)] = { text: r.text, confidence: r.confidence, ms: r.ms };
        await db.update(schema.knowledgeDocs).set({ ocr, progress: { done: Object.keys(ocr).length, total: ex.ocrJobs.length, stage: 'ocr' } }).where(eq(schema.knowledgeDocs.id, doc.id));
      }
    }
    const r = combine(ex, ocr);
    await db.delete(schema.knowledgeChunks).where(eq(schema.knowledgeChunks.docId, doc.id));
    for (let i = 0; i < r.chunks.length; i += 200) {
      await db.insert(schema.knowledgeChunks).values(r.chunks.slice(i, i + 200).map((c) => ({ docId: doc.id, page: c.page, printed: c.printed, section: c.section.slice(0, 300), kind: c.kind, text: c.text })));
    }
    const status = !r.chunks.length ? 'failed' : r.blocking ? 'needs_review' : 'ready';
    let diff: any = null;
    if (doc.collection === 'guideline') {
      const [active] = await db.select().from(schema.knowledgeDocs).where(and(eq(schema.knowledgeDocs.collection, 'guideline'), eq(schema.knowledgeDocs.active, true)));
      if (active && active.id !== doc.id) { const d = diffRules(active.rules as Rule[], r.rules); diff = { against: active.id, added: d.added.slice(0, 80), removed: d.removed.slice(0, 80), changed: d.changed.slice(0, 80), unchanged: d.unchanged }; }
    }
    await db.update(schema.knowledgeDocs).set({ status, pageCount: Math.max(r.pages.length, ...r.pages.map((p) => p.page), 0), headings: r.headings, rules: r.rules, issues: r.issues, diff, processedAt: new Date(), lockedUntil: null, progress: { done: ex.ocrJobs.length, total: ex.ocrJobs.length, stage: 'done' } }).where(eq(schema.knowledgeDocs.id, doc.id));
    if (doc.collection === 'guideline' && status !== 'failed') {
      const anyActive = await db.select({ id: schema.knowledgeDocs.id }).from(schema.knowledgeDocs).where(and(eq(schema.knowledgeDocs.collection, 'guideline'), eq(schema.knowledgeDocs.active, true)));
      if (!anyActive.length) await db.update(schema.knowledgeDocs).set({ active: true }).where(eq(schema.knowledgeDocs.id, doc.id));
      else { const [lead] = await db.select().from(schema.members).where(eq(schema.members.role, 'ADMIN')); if (lead) await notify(lead.id, `New guideline version ${kbCode(doc.id)} "${doc.title}" uploaded — review the changes before making it active.`, `/knowledge/${doc.id}`); }
    }
  } catch (e: any) {
    await db.update(schema.knowledgeDocs).set({ status: 'failed', issues: [{ page: null, issue: `Extraction failed: ${e?.message ?? e}` }], processedAt: new Date(), lockedUntil: null }).where(eq(schema.knowledgeDocs.id, doc.id));
  }
  publish({ type: 'data', scope: 'knowledge' });
  return getKnowledge(doc.id);
}

/** Background queue: continues documents that are still queued or mid-OCR (called by the request-scoped worker). */
export async function drainKnowledge(budgetMs = 200_000) {
  const t0 = Date.now();
  const seen = new Set<number>();
  while (Date.now() - t0 < budgetMs - 20_000) {
    const [d] = await db.select().from(schema.knowledgeDocs).where(and(inArray(schema.knowledgeDocs.status, ['queued', 'processing']), or(isNull(schema.knowledgeDocs.lockedUntil), lt(schema.knowledgeDocs.lockedUntil, new Date())))).orderBy(asc(schema.knowledgeDocs.id)).limit(1);
    if (!d || seen.has(d.id)) return;
    seen.add(d.id);
    await processKnowledgeDoc(d.id, { budgetMs: budgetMs - (Date.now() - t0) });
  }
}
export async function knowledgePending() {
  const rows = await db.select({ id: schema.knowledgeDocs.id }).from(schema.knowledgeDocs).where(and(inArray(schema.knowledgeDocs.status, ['queued', 'processing']), or(isNull(schema.knowledgeDocs.lockedUntil), lt(schema.knowledgeDocs.lockedUntil, new Date())))).limit(1);
  return rows.length > 0;
}

export async function setActiveGuideline(actor: Actor, docId: number) {
  if (!isLeader(actor)) throw new UserError('Only the team leader can change the active guideline.');
  const [doc] = await db.select().from(schema.knowledgeDocs).where(eq(schema.knowledgeDocs.id, docId));
  if (!doc || doc.collection !== 'guideline') throw new UserError('Only an official guideline can be made active.');
  if (doc.status === 'failed') throw new UserError('This document could not be read; it cannot be active.');
  await db.update(schema.knowledgeDocs).set({ active: false }).where(eq(schema.knowledgeDocs.collection, 'guideline'));
  await db.update(schema.knowledgeDocs).set({ active: true }).where(eq(schema.knowledgeDocs.id, docId));
  await logActivity('member', actor.id, 'knowledge.activate', `${kbCode(docId)} ${doc.title} is now the active guideline (previous versions are kept)`);
}
export async function markReviewed(actor: Actor, docId: number) {
  if (!isLeader(actor)) throw new UserError('Only the team leader can confirm an extraction review.');
  await db.update(schema.knowledgeDocs).set({ status: 'ready' }).where(and(eq(schema.knowledgeDocs.id, docId), eq(schema.knowledgeDocs.status, 'needs_review')));
  await logActivity('member', actor.id, 'knowledge.reviewed', `${kbCode(docId)} extraction checked against the original by a person`);
}

export async function listKnowledge() { return db.select().from(schema.knowledgeDocs).orderBy(desc(schema.knowledgeDocs.id)); }
export async function getKnowledge(id: number) {
  const [d] = await db.select().from(schema.knowledgeDocs).where(eq(schema.knowledgeDocs.id, id));
  if (!d) throw new UserError(`${kbCode(id)} not found.`);
  return d;
}
export async function activeGuideline() {
  const [d] = await db.select().from(schema.knowledgeDocs).where(and(eq(schema.knowledgeDocs.collection, 'guideline'), eq(schema.knowledgeDocs.active, true)));
  return d ?? null;
}

export interface Hit { docId: number; doc: string; version: string; collection: string; active: boolean; page: number; printed: string | null; section: string; text: string; score: number; cite: string }
export const citeOf = (h: { docId: number; page: number; printed: string | null; section: string }) => `${kbCode(h.docId)} p.${h.page}${h.printed && h.printed !== String(h.page) ? ` (hal. ${h.printed})` : ''}`;

/** Full-text search. By default: the active guideline plus internal/working documents (never superseded guideline versions). */
export async function searchKnowledge(q: string, opt: { limit?: number; docIds?: number[]; guidelineOnly?: boolean; includeInactive?: boolean } = {}): Promise<Hit[]> {
  const tsq = toSearchQuery(q);
  if (!tsq) return [];
  const docs = await db.select().from(schema.knowledgeDocs).where(inArray(schema.knowledgeDocs.status, ['ready', 'needs_review']));
  const allowed = docs.filter((d) => (opt.docIds ? opt.docIds.includes(d.id) : opt.guidelineOnly ? d.collection === 'guideline' && d.active : opt.includeInactive || d.collection !== 'guideline' || d.active));
  if (!allowed.length) return [];
  const rows = await db.execute(sql`
    select c.id, c."docId", c.page, c.printed, c.section, c.text,
      ts_rank_cd(to_tsvector('simple', c.text || ' ' || c.section), to_tsquery('simple', ${tsq})) as score
    from knowledge_chunks c
    where c."docId" in (${sql.join(allowed.map((d) => sql`${d.id}`), sql`, `)})
      and to_tsvector('simple', c.text || ' ' || c.section) @@ to_tsquery('simple', ${tsq})
    order by score desc limit ${Math.min(opt.limit ?? 8, 30)}`);
  const byId = new Map(allowed.map((d) => [d.id, d]));
  return (rows.rows as any[]).map((r) => { const d = byId.get(Number(r.docId))!; const h = { docId: d.id, doc: d.title, version: d.versionLabel, collection: d.collection, active: d.active, page: Number(r.page), printed: r.printed, section: r.section, text: r.text, score: Number(r.score) }; return { ...h, cite: citeOf(h) }; });
}

/** Chunks of the active guideline whose section heading matches a topic (e.g. "BAB 1", "Anggaran Biaya"). */
export async function guidelineSection(topic: string, docId?: number) {
  const doc = docId ? await getKnowledge(docId) : await activeGuideline();
  if (!doc) return { doc: null, chunks: [] as Hit[] };
  const t = `%${topic.replace(/[%_]/g, '')}%`;
  const rows = await db.select().from(schema.knowledgeChunks).where(and(eq(schema.knowledgeChunks.docId, doc.id), sql`(${schema.knowledgeChunks.section} ilike ${t})`)).orderBy(schema.knowledgeChunks.page, schema.knowledgeChunks.id).limit(30);
  return { doc, chunks: rows.map((c) => ({ docId: doc.id, doc: doc.title, version: doc.versionLabel, collection: doc.collection, active: doc.active, page: c.page, printed: c.printed, section: c.section, text: c.text, score: 1, cite: citeOf({ docId: doc.id, page: c.page, printed: c.printed, section: c.section }) })) };
}

export function validCites(text: string, allowed: Set<string>) {
  const found = [...text.matchAll(/\[(KB-\d+ p\.\d+(?: \(hal\. [^)]+\))?)\]/g)].map((m) => m[1]);
  return { used: [...new Set(found.filter((f) => allowed.has(f)))], invalid: [...new Set(found.filter((f) => !allowed.has(f)))] };
}
