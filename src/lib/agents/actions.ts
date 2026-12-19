import { z } from 'zod';
import { ilike } from 'drizzle-orm';
import { db, schema } from '@/db';
import { createTask, resolveMember, UserError } from '@/lib/services/core';
import { addInteraction, addIssue, addSocial, createApproval } from '@/lib/services/domains';
import { CATEGORIES, SOURCES } from '@/lib/finance/calc';
import { rupiah, taskCode, parseCode } from '@/lib/util';

/** Text appended to every agent's system prompt describing the actions it may propose. */
export function actionGuide(permissions: string[]) {
  const specs: Record<string, string> = {
    create_task: '{"type":"create_task","title":"...","owner":"<member id or name>","priority":"low|medium|high|critical","dueDate":"YYYY-MM-DD","description":"..."}  (created immediately; low-risk internal action)',
    update_task_status: '{"type":"update_task_status","task":"TASK-001","status":"pending|in_progress|blocked|review|done","blocker":"..."}  (needs human approval)',
    propose_expense: '{"type":"propose_expense","date":"YYYY-MM-DD","category":"materials|rental_services|transport|other|admin","description":"...","amount":150000,"source":"belmawa|university|other"}  (needs Finance approval; only for expenses a human told you about)',
    draft_partner_message: '{"type":"draft_partner_message","partner":"<partner name>","channel":"whatsapp|instagram|email","message":"..."}  (saved as a draft; humans send it)',
    draft_social_content: '{"type":"draft_social_content","title":"...","platform":"instagram|tiktok|youtube","format":"post|reel|story|carousel|video","caption":"...","scheduledAt":"YYYY-MM-DD"}  (saved as draft; publishing needs approval)',
    create_issue: '{"type":"create_issue","title":"...","type_":"feature|bug|chore|doc|test","priority":"low|medium|high|critical","description":"..."}',
  };
  const allowed = permissions.filter((p) => specs[p]);
  if (!allowed.length) return 'You cannot propose actions; answer in text only.';
  return `Optional: to propose actions, end your answer with ONE fenced block exactly like:\n\`\`\`json\n{"actions":[ ... ]}\n\`\`\`\nAllowed action objects (max 5, only when clearly useful and requested):\n${allowed.map((a) => '- ' + specs[a]).join('\n')}\nIf no action is needed, do not include the block.`;
}

export function extractActions(text: string): { report: string; actions: any[]; parseError?: string } {
  const re = /```json\s*([\s\S]*?)```/gi;
  let m: RegExpExecArray | null; let last: RegExpExecArray | null = null;
  while ((m = re.exec(text))) if (/"actions"\s*:/.test(m[1])) last = m;
  if (!last) return { report: text.trim(), actions: [] };
  const report = (text.slice(0, last.index) + text.slice(last.index + last[0].length)).trim();
  try {
    const obj = JSON.parse(last[1]);
    return { report, actions: Array.isArray(obj?.actions) ? obj.actions.slice(0, 5) : [] };
  } catch {
    return { report, actions: [], parseError: 'The proposed actions block was not valid JSON and was ignored.' };
  }
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export interface ActionOutcome { type: string; ok: boolean; note: string; approvalId?: number }

export async function applyActions(agentId: string, jobId: number, permissions: string[], actions: any[]): Promise<ActionOutcome[]> {
  const out: ActionOutcome[] = [];
  for (const raw of actions) {
    const type = String(raw?.type ?? '');
    if (!permissions.includes(type)) { out.push({ type, ok: false, note: `Not permitted for this agent; ignored.` }); continue; }
    try {
      switch (type) {
        case 'create_task': {
          const v = z.object({ title: z.string().min(3).max(200), owner: z.string().optional(), priority: z.enum(['low', 'medium', 'high', 'critical']).optional(), dueDate: isoDate.optional(), description: z.string().max(2000).optional() }).parse(raw);
          const owner = v.owner ? await resolveMember(v.owner) : null;
          const t = await createTask({ agent: agentId }, { title: v.title, ownerMemberId: owner?.id ?? null, priority: v.priority, dueDate: v.dueDate ?? null, description: `${v.description ?? ''}\n\n(Proposed by AI agent ${agentId}, job ${jobId})`.trim() });
          out.push({ type, ok: true, note: `Created ${taskCode(t.id)} "${t.title}"${owner ? ` for ${owner.fullName}` : ''}.` }); break;
        }
        case 'update_task_status': {
          const v = z.object({ task: z.string(), status: z.enum(['pending', 'in_progress', 'blocked', 'review', 'done']), blocker: z.string().max(500).optional() }).parse(raw);
          const id = parseCode(v.task, 'TASK'); if (!id) throw new UserError('Invalid task code');
          const a = await createApproval({ agentId, jobId, requestedBy: `agent:${agentId}`, domain: 'project', actionType: 'update_task_status', payload: { taskId: id, status: v.status, blocker: v.blocker }, summary: `Set ${taskCode(id)} to ${v.status}` });
          out.push({ type, ok: true, note: `Waiting for approval #${a.id}: ${a.summary}.`, approvalId: a.id }); break;
        }
        case 'propose_expense': {
          const v = z.object({ date: isoDate, category: z.enum(CATEGORIES), description: z.string().min(2).max(300), amount: z.number().int().positive().max(100_000_000), source: z.enum(SOURCES).default('belmawa') }).parse(raw);
          const a = await createApproval({ agentId, jobId, requestedBy: `agent:${agentId}`, domain: 'finance', actionType: 'add_expense', payload: v, summary: `Record expense ${rupiah(v.amount)} — ${v.description}` });
          out.push({ type, ok: true, note: `Waiting for Finance approval #${a.id}.`, approvalId: a.id }); break;
        }
        case 'draft_partner_message': {
          const v = z.object({ partner: z.string().min(2), channel: z.string().default('whatsapp'), message: z.string().min(5).max(3000) }).parse(raw);
          const [p] = await db.select().from(schema.partners).where(ilike(schema.partners.name, `%${v.partner}%`)).limit(1);
          if (!p) throw new UserError(`Partner "${v.partner}" is not in the partner list.`);
          const i = await addInteraction({ agent: agentId }, p.id, { date: new Date().toISOString().slice(0, 10), channel: v.channel, summary: v.message, isDraft: true });
          const a = await createApproval({ agentId, jobId, requestedBy: `agent:${agentId}`, domain: 'external', actionType: 'mark_partner_message_sent', payload: { interactionId: i.id, partnerId: p.id }, summary: `Message draft to ${p.name} (${v.channel}) ready for review` });
          out.push({ type, ok: true, note: `Draft saved for ${p.name}; approval #${a.id} needed before it is sent by a human.`, approvalId: a.id }); break;
        }
        case 'draft_social_content': {
          const v = z.object({ title: z.string().min(2).max(200), platform: z.enum(['instagram', 'tiktok', 'youtube', 'facebook', 'other']).default('instagram'), format: z.enum(['post', 'reel', 'story', 'carousel', 'video']).default('post'), caption: z.string().max(3000).default(''), scheduledAt: isoDate.optional() }).parse(raw);
          const c = await addSocial({ agent: agentId }, { ...v, status: 'draft', scheduledAt: v.scheduledAt ?? null });
          out.push({ type, ok: true, note: `Social draft #${c.id} "${c.title}" saved (status draft; publishing needs human approval).` }); break;
        }
        case 'create_issue': {
          const v = z.object({ title: z.string().min(3).max(200), type_: z.enum(['feature', 'bug', 'chore', 'doc', 'test']).default('feature'), priority: z.enum(['low', 'medium', 'high', 'critical']).default('medium'), description: z.string().max(3000).default('') }).parse(raw);
          const i = await addIssue({ agent: agentId }, { title: v.title, type: v.type_, priority: v.priority, description: v.description });
          out.push({ type, ok: true, note: `Created ISS-${i.id} "${i.title}".` }); break;
        }
      }
    } catch (e: any) {
      out.push({ type, ok: false, note: e instanceof z.ZodError ? 'Invalid fields: ' + e.issues.map((i) => i.path.join('.')).join(', ') : (e?.message ?? String(e)) });
    }
  }
  return out;
}
