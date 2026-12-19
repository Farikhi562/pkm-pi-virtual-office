/**
 * Specialised agent jobs used by Project Intelligence and Evidence Vault.
 * Each builds a prompt from real records and post-processes the model output with deterministic validation:
 * every citation must point to a record/segment that was actually given to the model.
 */
import { eq, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { publish } from '@/lib/events';
import { taskCode, parseCode } from '@/lib/util';
import { evCode } from '@/lib/evidence/constants';
import { labelledSegments } from '@/lib/evidence/service';
import { validateRefs } from '@/lib/intel/risk';

export const SPECIAL_KINDS = ['BRIEFING', 'NEXT_ACTIONS', 'EVIDENCE_EXTRACT', 'RESEARCH_EVIDENCE'] as const;
export const isSpecial = (k: string) => (SPECIAL_KINDS as readonly string[]).includes(k);

type Job = typeof schema.agentJobs.$inferSelect;
export interface SpecialPlan { system: string; prompt: string; maxTokens: number; post: (text: string, meta: { provider: string; model: string }) => Promise<string> }

const NO_INVENT = 'Use ONLY the data provided. Never invent numbers, dates, quotations, names, respondents or sources. If something is not in the data, say it is missing.';
const lang = () => ((process.env.AGENT_LANGUAGE ?? 'id') === 'en' ? 'Write in English.' : 'Tulis dalam Bahasa Indonesia.');

function parseJson(text: string): any | null {
  const m = /```json\s*([\s\S]*?)```/i.exec(text) ?? /(\{[\s\S]*\})/.exec(text);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

async function evidenceAudit(evidenceId: number, actor: string, action: string, from: string | null, to: string | null, note: string) {
  await db.insert(schema.evidenceEvents).values({ evidenceId, actor, action, fromStatus: from, toStatus: to, note: note.slice(0, 1000) });
}

export async function planSpecial(job: Job): Promise<SpecialPlan> {
  const p: any = job.payload ?? {};
  switch (job.kind) {
    case 'BRIEFING': {
      const [b] = await db.select().from(schema.briefings).where(eq(schema.briefings.id, Number(p.briefingId)));
      if (!b) throw new Error('Briefing record not found.');
      return {
        system: `You write a short executive daily briefing for a PKM-PI student team member. ${NO_INVENT} Every point must mention the record reference it comes from (e.g. TASK-003, EV-002, section 1.3, milestone title). ${lang()}`,
        prompt: `FACTS (computed by the application on ${b.day}):\n${JSON.stringify(b.facts).slice(0, 12000)}\n\nWrite: 1) overall condition in 2 sentences, 2) top 3 priorities for today with reasons, 3) risks to watch. Max 250 words.`,
        maxTokens: 700,
        post: async (text) => { await db.update(schema.briefings).set({ aiSummary: text }).where(eq(schema.briefings.id, b.id)); publish({ type: 'data', scope: 'intel' }); return text; },
      };
    }
    case 'NEXT_ACTIONS': {
      const allowed = new Set<string>();
      for (const c of p.candidates ?? []) for (const e of c.evidence ?? []) allowed.add(String(e));
      const tasks = await db.select({ id: schema.tasks.id }).from(schema.tasks);
      tasks.forEach((t) => allowed.add(taskCode(t.id)));
      const secs = await db.select({ code: schema.proposalSections.code }).from(schema.proposalSections);
      secs.forEach((s) => allowed.add(s.code));
      const evs = await db.select({ id: schema.evidence.id }).from(schema.evidence);
      evs.forEach((e) => allowed.add(evCode(e.id)));
      return {
        system: `You are Nara, the Product Management agent. Recommend the three most useful next actions for one team member. ${NO_INVENT} Only reference these record IDs: task codes TASK-xxx, evidence codes EV-xxx, proposal section codes like 1.3. ${lang()}`,
        prompt: `MEMBER: ${p.memberId}\nFACTS:\n${JSON.stringify(p.facts).slice(0, 9000)}\n\nRULE-BASED CANDIDATES:\n${JSON.stringify(p.candidates)}\n\nReturn ONLY a JSON block:\n\`\`\`json\n{"recommendations":[{"title":"...","reason":"...","priority":"low|medium|high|critical","refs":["TASK-001","1.3"],"suggestedOwner":"member id"}]}\n\`\`\``,
        maxTokens: 900,
        post: async (text, meta) => {
          const j = parseJson(text);
          const recs: any[] = Array.isArray(j?.recommendations) ? j.recommendations.slice(0, 3) : [];
          const kept: string[] = []; const dropped: string[] = [];
          for (const r of recs) {
            const v = validateRefs(r.refs, allowed);
            const good = v.refs.filter((x) => allowed.has(x));
            if (!r.title || !good.length) { dropped.push(String(r.title ?? '(untitled)')); continue; }
            const taskIds = good.filter((x) => /^TASK-\d+$/i.test(x)).map((x) => parseCode(x, 'TASK')!).filter(Boolean);
            await db.insert(schema.recommendations).values({ memberId: String(p.memberId), title: String(r.title).slice(0, 200), reason: `${String(r.reason ?? '').slice(0, 1500)}${v.valid ? '' : ' (some references could not be verified and were removed)'}`, priority: ['low', 'medium', 'high', 'critical'].includes(r.priority) ? r.priority : 'medium', relatedTaskIds: taskIds, evidence: good, suggestedOwner: r.suggestedOwner ? String(r.suggestedOwner) : null, source: 'ai', jobId: job.id });
            kept.push(String(r.title));
          }
          publish({ type: 'data', scope: 'intel' });
          return `AI recommendations (${meta.provider}/${meta.model}) — saved ${kept.length}, discarded ${dropped.length} without verifiable references.\n${kept.map((k) => '• ' + k).join('\n')}${dropped.length ? `\nDiscarded: ${dropped.join('; ')}` : ''}\n\n---\n${text}`;
        },
      };
    }
    case 'EVIDENCE_EXTRACT': {
      const [e] = await db.select().from(schema.evidence).where(eq(schema.evidence.id, Number(p.evidenceId)));
      if (!e) throw new Error('Evidence not found.');
      const seg = labelledSegments(e);
      if (!seg.labels.size) throw new Error(`${evCode(e.id)} has no readable text. Type the content or a description first.`);
      const sections = await db.select({ code: schema.proposalSections.code, title: schema.proposalSections.title }).from(schema.proposalSections);
      return {
        system: `You extract facts from one evidence document for a PKM-PI proposal. ${NO_INVENT} Every fact must cite one or more segment labels exactly as written in square brackets (e.g. "${[...seg.labels][0]}"). Quotations must be copied word for word from the segment, or not used at all. ${lang()}`,
        prompt: `EVIDENCE ${evCode(e.id)} — "${e.title}" (category ${e.category}, source: ${e.source || 'not stated'}, collected ${e.collectedAt ?? 'date not stated'})\n${seg.truncated ? '(Only the first part of the document is included.)\n' : ''}SEGMENTS:\n${seg.text}\n\nPROPOSAL SECTIONS: ${sections.map((s) => `${s.code} ${s.title}`).join('; ')}\n\nReturn ONLY:\n\`\`\`json\n{"summary":"...","facts":[{"type":"fact|date|quantity|problem|statement","text":"...","refs":["${[...seg.labels][0]}"]}],"contradictions":[{"text":"...","refs":["..."]}],"missing":["information a proposal would need that this document does not contain"],"suggestedSections":["1.3"]}\n\`\`\``,
        maxTokens: 1400,
        post: async (text, meta) => {
          const j = parseJson(text);
          const prev = String(p.prevStatus ?? 'uploaded');
          if (!j) {
            await db.update(schema.evidence).set({ status: prev, extractionStatus: 'failed', updatedAt: new Date() }).where(eq(schema.evidence.id, e.id));
            await evidenceAudit(e.id, `agent:${job.agentId}`, 'extraction_failed', 'processing', prev, 'AI output was not valid JSON; nothing was saved.');
            return `The AI answer could not be read as structured data, so nothing was saved.\n\n${text}`;
          }
          const facts = (Array.isArray(j.facts) ? j.facts : []).slice(0, 40).map((f: any) => { const v = validateRefs(f.refs, seg.labels); return { text: `${f.type && f.type !== 'fact' ? `[${f.type}] ` : ''}${String(f.text ?? '').slice(0, 600)}`, refs: v.refs, valid: v.valid }; });
          const contradictions = (Array.isArray(j.contradictions) ? j.contradictions : []).slice(0, 10).map((f: any) => { const v = validateRefs(f.refs, seg.labels); return { text: '[contradiction] ' + String(f.text ?? '').slice(0, 600), refs: v.refs, valid: v.valid }; });
          const codes = new Set(sections.map((s) => s.code));
          const extraction = { summary: String(j.summary ?? '').slice(0, 2000), facts: [...facts, ...contradictions], missing: (Array.isArray(j.missing) ? j.missing : []).map(String).slice(0, 15), suggestedSections: (Array.isArray(j.suggestedSections) ? j.suggestedSections : []).map(String).filter((c: string) => codes.has(c)), provider: meta.provider, model: meta.model };
          await db.update(schema.evidence).set({ extraction: extraction as any, extractionStatus: 'done', status: 'extracted', updatedAt: new Date() }).where(eq(schema.evidence.id, e.id));
          const bad = extraction.facts.filter((f) => !f.valid).length;
          await evidenceAudit(e.id, `agent:${job.agentId}`, 'ai_extracted', 'processing', 'extracted', `${extraction.facts.length} item(s), ${bad} without a valid citation; unverified until a person reviews it`);
          publish({ type: 'data', scope: 'evidence' });
          return `Extraction saved for ${evCode(e.id)} (${extraction.facts.length} item(s); ${bad} flagged for missing/invalid citations). Status: extracted — needs human review.\n\n${extraction.summary}`;
        },
      };
    }
    case 'RESEARCH_EVIDENCE': {
      const ids: number[] = (p.evidenceIds ?? []).map(Number).slice(0, 6);
      const evs = ids.length ? await db.select().from(schema.evidence).where(inArray(schema.evidence.id, ids)) : [];
      if (!evs.length) throw new Error('Select at least one evidence item.');
      const budget = Math.floor(11000 / evs.length);
      const labels = new Set<string>(); const blocks: string[] = [];
      for (const e of evs) { const s = labelledSegments(e, budget); s.labels.forEach((l) => labels.add(l)); blocks.push(`### ${evCode(e.id)} "${e.title}" (${e.category}, ${e.status})\n${s.text || '(no readable text)'}`); }
      return {
        system: `You are a research assistant for a student PKM-PI team. You have NO internet access: work only with the sources below. ${NO_INVENT} Cite every sentence that uses a source with its label in square brackets, e.g. [${[...labels][0] ?? 'EV-001 ¶1'}]. Put ideas that are not in the sources under a separate heading "Saran (bukan dari sumber)". ${lang()}`,
        prompt: `QUESTION: ${String(p.question ?? '').slice(0, 1500)}\n\nSOURCES:\n${blocks.join('\n\n')}`,
        maxTokens: 1400,
        post: async (text) => {
          const cited = [...text.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].trim());
          const invalid = [...new Set(cited.filter((c) => /^EV-\d+/.test(c) && !labels.has(c)))];
          const used = [...new Set(cited.filter((c) => labels.has(c)))];
          return `${text}\n\n---\nCitation check (automatic): ${used.length} valid source reference(s)${invalid.length ? `; ${invalid.length} reference(s) do NOT exist in the sources and must be ignored: ${invalid.join(', ')}` : '; no invented references found'}. Sources given: ${evs.map((e) => evCode(e.id)).join(', ')}. Unverified until reviewed by a team member.`;
        },
      };
    }
  }
  throw new Error(`Unknown special job kind ${job.kind}`);
}

/** Called when a special job ends without a model answer, so records don't stay stuck in "processing". */
export async function specialFailed(job: Job, reason: string) {
  if (job.kind !== 'EVIDENCE_EXTRACT') return;
  const p: any = job.payload ?? {};
  const prev = String(p.prevStatus ?? 'uploaded');
  await db.update(schema.evidence).set({ status: prev, extractionStatus: 'failed', updatedAt: new Date() }).where(eq(schema.evidence.id, Number(p.evidenceId)));
  await evidenceAudit(Number(p.evidenceId), `agent:${job.agentId}`, 'extraction_failed', 'processing', prev, reason.slice(0, 300));
}
