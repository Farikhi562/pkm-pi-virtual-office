import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { PROVIDERS } from './manager';
import { dbProviderStore } from './store';
import { zeroPricedModels } from './providers/openaiCompat';
import { fetchJson } from './http';
import type { ProviderId } from './types';
import { checkFreeModel } from './freeOnly';

export async function runHealthCheck(id: ProviderId) {
  const all = await dbProviderStore.list();
  const s = all.find((x) => x.id === id);
  if (!s) throw new Error('Unknown provider');
  const res = await PROVIDERS[id].health(s);
  const patch: Partial<typeof schema.providerConfigs.$inferInsert> = { lastHealthAt: new Date(), lastHealthOk: res.ok, lastError: res.ok ? null : res.message };
  let message = res.message;
  if (id === 'openrouter' && s.apiKey) {
    // Verify $0 pricing from OpenRouter's public model list before allowing any model.
    try {
      const r = await fetchJson('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(10000) });
      const free = zeroPricedModels(r.body);
      patch.verifiedFree = s.allowlist.filter((m) => free.includes(m));
      message += ` Verified $0: ${patch.verifiedFree.length ? patch.verifiedFree.join(', ') : 'none of the allowlisted models'}.`;
    } catch (e: any) { message += ` Could not verify pricing: ${e?.message}`; patch.verifiedFree = []; }
  }
  if (res.ok && s.model) {
    const fc = checkFreeModel({ ...s, verifiedFree: patch.verifiedFree ?? s.verifiedFree }, s.model);
    if (!fc.ok) { patch.lastHealthOk = false; message += ` Free-only policy: ${fc.reason}`; }
  }
  await db.update(schema.providerConfigs).set(patch).where(eq(schema.providerConfigs.id, id));
  await dbProviderStore.event(id, 'health', message);
  return { ok: !!patch.lastHealthOk, message, models: res.models ?? [] };
}

/** Quick preflight used before an agent is shown as working: is any provider usable right now? */
export async function anyProviderReady(): Promise<{ ready: boolean; reason: string }> {
  const all = await dbProviderStore.list();
  const enabled = all.filter((s) => s.enabled).sort((a, b) => a.priority - b.priority);
  if (!enabled.length) return { ready: false, reason: 'No AI provider is enabled. Open AI Provider Settings.' };
  const reasons: string[] = [];
  for (const s of enabled) {
    if (s.rateLimitedUntil && s.rateLimitedUntil > new Date()) { reasons.push(`${s.id} rate-limited`); continue; }
    if (PROVIDERS[s.id].needsKey && !s.apiKey) { reasons.push(`${s.id} has no key`); continue; }
    const fc = checkFreeModel(s, s.model);
    if (!fc.ok) { reasons.push(`${s.id}: ${fc.reason}`); continue; }
    if (s.id === 'ollama') {
      const h = await PROVIDERS.ollama.health(s, AbortSignal.timeout(2500));
      if (!h.ok) { reasons.push(`ollama: ${h.message}`); continue; }
    }
    return { ready: true, reason: s.id };
  }
  return { ready: false, reason: reasons.join('; ') };
}
