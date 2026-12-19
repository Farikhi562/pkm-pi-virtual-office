import { eq, desc } from 'drizzle-orm';
import { db, schema } from '@/db';
import { decryptSecret } from '@/lib/crypto';
import { publish } from '@/lib/events';
import type { ProviderId, ProviderSettings } from './types';
import type { ProviderStore } from './manager';

const ENV_KEYS: Record<string, string> = { gemini: 'GEMINI_API_KEY', groq: 'GROQ_API_KEY', openrouter: 'OPENROUTER_API_KEY' };

export function apiKeyFor(row: typeof schema.providerConfigs.$inferSelect): string | null {
  const envKey = ENV_KEYS[row.id] ? process.env[ENV_KEYS[row.id]] : undefined;
  if (envKey && envKey.trim()) return envKey.trim();
  if (row.apiKeyEnc) { try { return decryptSecret(row.apiKeyEnc); } catch { return null; } }
  return null;
}

export function keySource(row: typeof schema.providerConfigs.$inferSelect): 'env' | 'saved' | 'none' {
  const envKey = ENV_KEYS[row.id] ? process.env[ENV_KEYS[row.id]] : undefined;
  if (envKey && envKey.trim()) return 'env';
  return row.apiKeyEnc ? 'saved' : 'none';
}

export const dbProviderStore: ProviderStore = {
  async list(): Promise<ProviderSettings[]> {
    const rows = await db.select().from(schema.providerConfigs);
    return rows.map((r) => ({
      id: r.id as ProviderId, enabled: r.enabled, priority: r.priority, baseUrl: r.baseUrl, model: r.model,
      lightModel: r.lightModel, apiKey: apiKeyFor(r), allowlist: r.allowlist, verifiedFree: r.verifiedFree,
      rateLimitedUntil: r.rateLimitedUntil,
    }));
  },
  async markRateLimited(id, until, message) {
    await db.update(schema.providerConfigs).set({ rateLimitedUntil: until, lastError: message }).where(eq(schema.providerConfigs.id, id));
  },
  async recordRequest(id, ok, note) {
    const today = new Date().toISOString().slice(0, 10);
    const [row] = await db.select().from(schema.providerConfigs).where(eq(schema.providerConfigs.id, id));
    if (!row) return;
    await db.update(schema.providerConfigs).set({
      lastRequestAt: new Date(), lastRequestOk: ok, lastRequestNote: note.slice(0, 300),
      requestsToday: row.countDate === today ? row.requestsToday + 1 : 1, countDate: today,
      ...(ok ? { lastError: null } : { lastError: note.slice(0, 300) }),
    }).where(eq(schema.providerConfigs.id, id));
  },
  async event(id, type, message) {
    await db.insert(schema.providerEvents).values({ providerId: id, type, message: message.slice(0, 500) });
    publish({ type: 'provider', providerId: id, event: type, message });
  },
};

export async function recentProviderEvents(limit = 30) {
  return db.select().from(schema.providerEvents).orderBy(desc(schema.providerEvents.id)).limit(limit);
}
