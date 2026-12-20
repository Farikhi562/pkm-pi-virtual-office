'use server';
import { revalidatePath } from 'next/cache';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { run, type ActionState } from '@/lib/actionResult';
import * as core from '@/lib/services/core';
import * as dom from '@/lib/services/domains';
import { saveUpload } from '@/lib/uploads';
import { assertCan, can } from '@/lib/rbac';
import { encryptSecret, randomToken, sha256 } from '@/lib/crypto';
import { runHealthCheck } from '@/lib/llm/health';
import { checkFreeModel } from '@/lib/llm/freeOnly';
import { logActivity } from '@/lib/audit';
import { enqueueJob, retryJob } from '@/lib/agents/orchestrator';
import type { ProviderId } from '@/lib/llm/types';
import { appUrl } from '@/lib/runtime';
import { PROVIDER_IDS } from '@/lib/llm/types';
import { saveResourceLimits, type ResourceLimits } from '@/lib/llm/resourceBudget';
import { saveNotificationPreference, type NotificationFrequency } from '@/lib/autonomous/state';

const s = (fd: FormData, k: string) => { const v = fd.get(k); return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined; };
const n = (fd: FormData, k: string) => { const v = s(fd, k); return v === undefined ? undefined : Number(v.replace(/[^\d.-]/g, '')); };

// ---------- tasks ----------
export async function createTaskAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const t = await core.createTask(me, { title: s(fd, 'title') ?? '', description: s(fd, 'description') ?? '', ownerMemberId: s(fd, 'owner') ?? null, priority: (s(fd, 'priority') as any) ?? 'medium', dueDate: s(fd, 'due') ?? null, sectionId: n(fd, 'sectionId') ?? null });
    revalidatePath('/tasks'); return `Created TASK-${String(t.id).padStart(3, '0')}.`;
  });
}
export async function updateTaskAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const patch: any = {};
    for (const k of ['status', 'priority', 'blocker', 'title']) if (s(fd, k) !== undefined) patch[k] = s(fd, k);
    if (fd.has('due')) patch.dueDate = s(fd, 'due') ?? null;
    if (fd.has('owner')) patch.ownerMemberId = s(fd, 'owner') ?? null;
    await core.updateTask(me, Number(fd.get('id')), patch);
    revalidatePath('/tasks'); return 'Task updated.';
  });
}

// ---------- proposal ----------
export async function saveSectionAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const patch: any = { content: String(fd.get('content') ?? ''), notes: String(fd.get('notes') ?? ''), status: s(fd, 'status') };
    if (fd.has('owner') && can(me, 'proposal.edit.any')) patch.ownerMemberId = s(fd, 'owner') ?? null;
    await core.updateSection(me, Number(fd.get('id')), patch);
    revalidatePath('/proposal'); return 'Section saved. The previous text is kept in the version history.';
  });
}
export async function restoreVersionAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); await core.restoreVersion(me, Number(fd.get('versionId'))); revalidatePath('/proposal'); return 'Version restored.'; });
}

// ---------- finance ----------
export async function addBudgetItemAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    await dom.addBudgetItem(me, { category: s(fd, 'category') as any, name: s(fd, 'name') ?? '', qty: n(fd, 'qty') ?? 1, unit: s(fd, 'unit') ?? 'unit', unitPrice: n(fd, 'unitPrice') ?? 0, source: (s(fd, 'source') as any) ?? 'belmawa', isSocialAds: fd.get('isSocialAds') === 'on', notes: s(fd, 'notes') ?? '' });
    revalidatePath('/finance'); return 'RAB item added.';
  });
}
export async function deleteBudgetItemAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); await dom.deleteBudgetItem(me, Number(fd.get('id'))); revalidatePath('/finance'); return 'RAB item deleted.'; });
}
export async function addTransactionAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    assertCan(me, 'finance.write');
    let evidencePath: string | null = null;
    const file = fd.get('evidence');
    if (file instanceof File && file.size > 0) { const doc = await saveUpload(file, { title: `Evidence: ${s(fd, 'description') ?? ''}`, division: 'FINANCE', by: me.id }); evidencePath = doc.storedName; }
    await dom.addTransaction(me, { kind: (s(fd, 'kind') as any) ?? 'expense', date: s(fd, 'date') ?? '', category: s(fd, 'category') ?? '', description: s(fd, 'description') ?? '', amount: n(fd, 'amount') ?? 0, source: (s(fd, 'source') as any) ?? 'belmawa', evidencePath });
    revalidatePath('/finance'); return 'Transaction recorded.';
  });
}
export async function deleteTransactionAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); await dom.deleteTransaction(me, Number(fd.get('id'))); revalidatePath('/finance'); return 'Transaction deleted.'; });
}
export async function updateBudgetConfigAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    for (const [k, v] of fd.entries()) if (k.startsWith('cfg_') && typeof v === 'string' && v !== '') await dom.updateBudgetConfig(me, k.slice(4), Number(v.replace(/[^\d]/g, '')));
    revalidatePath('/finance'); return 'Budget rules saved.';
  });
}

// ---------- partners ----------
export async function addPartnerAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    await dom.addPartner(me, { name: s(fd, 'name') ?? '', ownerName: s(fd, 'ownerName') ?? '', contact: s(fd, 'contact') ?? '', address: s(fd, 'address') ?? '', businessProfile: s(fd, 'businessProfile') ?? '', status: (s(fd, 'status') as any) ?? 'prospect', nextFollowUp: s(fd, 'nextFollowUp') ?? null, notes: s(fd, 'notes') ?? '' });
    revalidatePath('/partners'); return 'Partner added.';
  });
}
export async function updatePartnerAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    await dom.updatePartner(me, Number(fd.get('id')), { status: s(fd, 'status') as any, nextFollowUp: s(fd, 'nextFollowUp') ?? null, notes: String(fd.get('notes') ?? ''), contact: s(fd, 'contact') ?? '', businessProfile: String(fd.get('businessProfile') ?? '') });
    revalidatePath('/partners'); return 'Partner updated.';
  });
}
export async function addInteractionAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    await dom.addInteraction(me, Number(fd.get('partnerId')), { date: s(fd, 'date') ?? '', channel: s(fd, 'channel') ?? 'note', summary: s(fd, 'summary') ?? '' });
    revalidatePath('/partners'); return 'Interaction logged.';
  });
}

// ---------- operations ----------
export async function addMeetingAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    await dom.addMeeting(me, { title: s(fd, 'title') ?? '', topic: s(fd, 'topic') ?? '', startAt: new Date(s(fd, 'start') ?? ''), endAt: new Date(s(fd, 'end') ?? ''), location: s(fd, 'location') ?? 'Online', agentIds: fd.getAll('agents').map(String), memberIds: fd.getAll('members').map(String) });
    revalidatePath('/operations'); return 'Meeting scheduled.';
  });
}
export async function meetingNotesAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); await dom.updateMeetingNotes(me, Number(fd.get('id')), String(fd.get('notes') ?? '')); revalidatePath('/operations'); return 'Notes saved.'; });
}
export async function addOpsActivityAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); await dom.addOpsActivity(me, { title: s(fd, 'title') ?? '', date: s(fd, 'date') ?? '', responsibleMemberId: s(fd, 'responsible') ?? null, notes: s(fd, 'notes') ?? '' }); revalidatePath('/operations'); return 'Activity added.'; });
}
export async function opsStatusAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); await dom.setOpsActivityStatus(me, Number(fd.get('id')), s(fd, 'status') as any); revalidatePath('/operations'); return 'Updated.'; });
}

// ---------- social ----------
export async function addSocialAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    await dom.addSocial(me, { title: s(fd, 'title') ?? '', platform: (s(fd, 'platform') as any) ?? 'instagram', format: (s(fd, 'format') as any) ?? 'post', caption: s(fd, 'caption') ?? '', status: (s(fd, 'status') as any) ?? 'idea', scheduledAt: s(fd, 'scheduledAt') ?? null });
    revalidatePath('/social'); return 'Content added.';
  });
}
export async function socialStatusAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); await dom.setSocialStatus(me, Number(fd.get('id')), s(fd, 'status') as any, s(fd, 'url')); revalidatePath('/social'); return 'Status updated.'; });
}

// ---------- technical ----------
export async function addIssueAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    await dom.addIssue(me, { title: s(fd, 'title') ?? '', description: s(fd, 'description') ?? '', type: (s(fd, 'type') as any) ?? 'feature', priority: (s(fd, 'priority') as any) ?? 'medium', assigneeMemberId: s(fd, 'assignee') ?? null });
    revalidatePath('/tech'); return 'Issue created.';
  });
}
export async function updateIssueAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); await dom.updateIssue(me, Number(fd.get('id')), { status: s(fd, 'status'), priority: s(fd, 'priority'), testResult: s(fd, 'testResult') }); revalidatePath('/tech'); return 'Issue updated.'; });
}
export async function addDeploymentAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); await dom.addDeployment(me, { version: s(fd, 'version') ?? '', environment: s(fd, 'environment') ?? '', date: s(fd, 'date') ?? '', notes: s(fd, 'notes') ?? '' }); revalidatePath('/tech'); return 'Deployment recorded.'; });
}
export async function uploadDocAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); assertCan(me, 'upload');
    const f = fd.get('file'); if (!(f instanceof File)) throw new core.UserError('Choose a file.');
    await saveUpload(f, { title: s(fd, 'title') ?? f.name, division: s(fd, 'division') ?? me.division, by: me.id });
    revalidatePath('/tech'); revalidatePath('/operations'); return 'File uploaded.';
  });
}

// ---------- approvals & agents ----------
export async function decideApprovalAction(_: ActionState, fd: FormData) {
  return run(async () => { const me = await requireMember(); const r = await dom.decideApproval(me, Number(fd.get('id')), fd.get('decision') === 'approve'); revalidatePath('/approvals'); return `${r.status}. ${r.resultNote}`; });
}
export async function askAgentAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); const id = String(fd.get('agentId'));
    if (!can(me, `agent.use.${id}` as any)) throw new core.UserError('Your role cannot use this agent.');
    const r = await enqueueJob({ agentId: id, prompt: s(fd, 'prompt') ?? '', kind: (s(fd, 'kind') as any) ?? 'DELEGATE', requestedBy: me.id });
    revalidatePath('/agents'); return r.duplicate ? 'The same request is already queued.' : `JOB-${String(r.job.id).padStart(3, '0')} queued.`;
  });
}
export async function retryJobAction(_: ActionState, fd: FormData) {
  return run(async () => { await requireMember(); await retryJob(Number(fd.get('jobId'))); revalidatePath('/agents'); return 'Re-queued.'; });
}

// ---------- team ----------
export async function inviteAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); assertCan(me, 'team.manage');
    const id = String(fd.get('memberId'));
    const token = randomToken();
    const [m] = await db.update(schema.members).set({ inviteTokenHash: sha256(token), inviteExpiresAt: new Date(Date.now() + 7 * 864e5) }).where(eq(schema.members.id, id)).returning();
    if (!m) throw new core.UserError('Member not found.');
    await logActivity('member', me.id, 'team.invite', m.fullName);
    revalidatePath('/team');
    return `Invitation link for ${m.fullName} (valid 7 days, shown once — copy it now):\n${appUrl()}/activate?token=${token}`;
  });
}
export async function deactivateAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); assertCan(me, 'team.manage');
    const id = String(fd.get('memberId')); if (id === me.id) throw new core.UserError('You cannot deactivate yourself.');
    await db.update(schema.members).set({ active: false }).where(eq(schema.members.id, id));
    await db.delete(schema.sessions).where(eq(schema.sessions.memberId, id));
    await logActivity('member', me.id, 'team.deactivate', id); revalidatePath('/team'); return 'Account deactivated.';
  });
}

// ---------- providers ----------
export async function saveProviderAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); assertCan(me, 'provider.manage');
    const id = String(fd.get('id')) as ProviderId; if (!PROVIDER_IDS.includes(id)) throw new core.UserError('Unknown provider.');
    const [row] = await db.select().from(schema.providerConfigs).where(eq(schema.providerConfigs.id, id));
    const allowlist = fd.has('allowlist') ? String(fd.get('allowlist')).split(/[\s,]+/).map((x) => x.trim()).filter(Boolean) : row.allowlist;
    const model = s(fd, 'model') ?? null; const lightModel = s(fd, 'lightModel') ?? null;
    const enabled = fd.get('enabled') === 'on';
    const probe = { id, allowlist, verifiedFree: row.verifiedFree, baseUrl: s(fd, 'baseUrl') ?? row.baseUrl };
    if (enabled) {
      const fc = checkFreeModel(probe, model);
      if (!fc.ok && !(id === 'openrouter' && fc.reason?.includes('not been verified'))) throw new core.UserError(`Free-only policy rejected this configuration: ${fc.reason}`);
      if (lightModel) { const lc = checkFreeModel(probe, lightModel); if (!lc.ok) throw new core.UserError(`Light model rejected: ${lc.reason}`); }
    }
    const patch: any = { enabled, priority: n(fd, 'priority') ?? row.priority, model, lightModel, allowlist, baseUrl: id === 'ollama' ? (s(fd, 'baseUrl') ?? row.baseUrl) : row.baseUrl, rateLimitedUntil: null };
    const key = s(fd, 'apiKey');
    if (key) patch.apiKeyEnc = encryptSecret(key);
    if (fd.get('clearKey') === 'on') patch.apiKeyEnc = null;
    await db.update(schema.providerConfigs).set(patch).where(eq(schema.providerConfigs.id, id));
    await logActivity('member', me.id, 'provider.config', `${id}: enabled=${enabled} model=${model ?? '-'}${key ? ' (key updated)' : ''}`);
    revalidatePath('/settings/providers'); return `${id} saved.`;
  });
}
export async function healthCheckAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); assertCan(me, 'provider.manage');
    const r = await runHealthCheck(String(fd.get('id')) as ProviderId);
    revalidatePath('/settings/providers'); return `${r.ok ? '✓' : '✗'} ${r.message}${r.models.length ? `\nModels: ${r.models.slice(0, 40).join(', ')}${r.models.length > 40 ? '…' : ''}` : ''}`;
  });
}
export async function saveResourceLimitsAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); assertCan(me, 'provider.manage');
    const patch: Partial<ResourceLimits> = {};
    const keys: (keyof ResourceLimits)[] = ['dailyCalls', 'weeklyCalls', 'monthlyCalls', 'dailyInputTokens', 'weeklyInputTokens', 'monthlyInputTokens', 'dailyOutputTokens', 'weeklyOutputTokens', 'monthlyOutputTokens', 'maxConcurrentCalls', 'maxRetries'];
    for (const key of keys) {
      const value = n(fd, key);
      if (value !== undefined) patch[key] = value;
    }
    const duration = n(fd, 'maxDurationSeconds');
    if (duration !== undefined) patch.maxDurationMs = duration * 1000;
    await saveResourceLimits(patch);
    await logActivity('member', me.id, 'ai.budget.configure', 'AI resource caps updated (free-provider policy unchanged)');
    revalidatePath('/settings/providers'); revalidatePath('/agents');
    return 'AI resource limits saved. The free-provider-only policy remains enabled.';
  });
}
export async function saveAutonomousNotificationPreferenceAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember();
    const raw = String(fd.get('frequency') ?? 'daily');
    if (!['urgent', 'daily', 'weekly', 'off'].includes(raw)) throw new core.UserError('Unknown notification frequency.');
    await saveNotificationPreference(me.id, { frequency: raw as NotificationFrequency, telegram: fd.get('telegram') === 'on' });
    revalidatePath('/agents');
    return 'Your autonomous notification preferences were saved.';
  });
}
export async function markNotificationsRead() {
  const me = await requireMember();
  await db.update(schema.notifications).set({ read: true }).where(eq(schema.notifications.memberId, me.id));
  revalidatePath('/notifications');
}

// ---------------- AI image service for Instagram media (Cloudflare Workers AI, free plan) ----------------
export async function imageGenSettingsAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); assertCan(me, 'provider.manage');
    const { saveImageGenSettings, generateAiBackground, imageGenStatus } = await import('@/lib/media/imagegen');
    const op = String(fd.get('op') ?? 'save');
    if (op === 'test') {
      try { const r = await generateAiBackground('calm blue gradient with soft geometric shapes'); revalidatePath('/settings/providers'); return `Works: ${r.model} returned an image (${Math.round(r.bytes.byteLength / 1024)} kB). It counted as 1 of today's AI images.`; }
      catch (e: any) { revalidatePath('/settings/providers'); throw new core.UserError(`Test failed: ${e.message}`); }
    }
    const token = String(fd.get('apiToken') ?? '').trim(); const remove = fd.get('removeToken') === 'on';
    const accountId = String(fd.get('accountId') ?? '').trim();
    const limit = Number(fd.get('dailyLimit') ?? 0);
    try { await saveImageGenSettings({ enabled: fd.get('enabled') === 'on', ...(accountId ? { accountId } : {}), ...(remove ? { apiToken: null } : token ? { apiToken: token } : {}), ...(limit ? { dailyLimit: limit } : {}) }); }
    catch (e: any) { throw new core.UserError(e.message); }
    await logActivity('member', me.id, 'imagegen.configure', `AI image service ${fd.get('enabled') === 'on' ? 'on' : 'off'}${accountId ? ', Account ID updated' : ''}${token ? ', API token updated (value not logged)' : remove ? ', API token removed' : ''}`);
    revalidatePath('/settings/providers');
    const st = await imageGenStatus();
    return st.configured ? 'Saved. Credentials are stored encrypted.' : 'Saved. Add both Account ID and API token to turn AI images on; until then agents use the canvas templates.';
  });
}

// ---------------- Internet search (free Tavily API) ----------------
export async function webSearchSettingsAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await requireMember(); assertCan(me, 'provider.manage');
    const { saveWebSettings, webSearch } = await import('@/lib/web/search');
    const op = String(fd.get('op') ?? 'save');
    if (op === 'test') {
      const r = await webSearch('Program Kreativitas Mahasiswa PKM-PI', 3);
      revalidatePath('/settings/providers');
      if (!r.results.length) throw new core.UserError(`No results. ${r.note ?? ''}`);
      return `Works via ${r.provider}: ${r.results.map((x) => x.title).slice(0, 2).join(' · ')}${r.note ? ` — ${r.note}` : ''}`;
    }
    const key = String(fd.get('tavilyKey') ?? '').trim();
    const remove = fd.get('removeKey') === 'on';
    await saveWebSettings({ enabled: fd.get('enabled') === 'on', ...(remove ? { tavilyKey: null } : key ? { tavilyKey: key } : {}) });
    await logActivity('member', me.id, 'websearch.configure', `internet search ${fd.get('enabled') === 'on' ? 'on' : 'off'}${key ? ', Tavily key updated (value not logged)' : remove ? ', Tavily key removed' : ''}`);
    revalidatePath('/settings/providers');
    return 'Saved.';
  });
}
