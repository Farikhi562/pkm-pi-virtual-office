import { describe, expect, it } from 'vitest';
import { generate, usableProviders, type ProviderStore } from '@/lib/llm/manager';
import { NoProviderAvailableError, ProviderError, ResourceBudgetError, type LLMProvider, type ProviderSettings } from '@/lib/llm/types';

function settings(id: any, priority: number, extra: Partial<ProviderSettings> = {}): ProviderSettings {
  return { id, enabled: true, priority, baseUrl: null, model: id === 'ollama' ? 'llama3.2:3b' : id === 'gemini' ? 'gemini-flash-latest' : 'llama-3.1-8b-instant', lightModel: null, apiKey: 'k', allowlist: ['gemini-flash-latest', 'llama-3.1-8b-instant'], verifiedFree: [], rateLimitedUntil: null, ...extra };
}
function memStore(list: ProviderSettings[]) {
  const events: [string, string, string][] = []; const limited: Record<string, Date> = {};
  const store: ProviderStore = {
    list: async () => list.map((s) => ({ ...s, rateLimitedUntil: limited[s.id] ?? s.rateLimitedUntil })),
    markRateLimited: async (id, until) => { limited[id] = until; },
    recordRequest: async () => {},
    event: async (id, type, msg) => { events.push([id, type, msg]); },
  };
  return { store, events, limited };
}
const ok = (id: any, text: string): LLMProvider => ({ id, label: id, needsKey: false, health: async () => ({ ok: true, message: '' }), generate: async (_s, model) => ({ text, provider: id, model }) });
const fail = (id: any, err: ProviderError): LLMProvider => ({ ...ok(id, ''), generate: async () => { throw err; } });

describe('provider manager', () => {
  it('uses providers in priority order', async () => {
    const { store } = memStore([settings('gemini', 2), settings('ollama', 1)]);
    const r = await generate({ system: 's', prompt: 'p' }, { store, providers: { ollama: ok('ollama', 'from ollama'), gemini: ok('gemini', 'from gemini') } as any });
    expect(r.provider).toBe('ollama'); expect(r.text).toBe('from ollama');
  });
  it('detects quota errors, marks provider rate-limited, records fallback and uses the next free provider', async () => {
    const { store, events, limited } = memStore([settings('gemini', 1), settings('groq', 2)]);
    const r = await generate({ system: 's', prompt: 'p' }, { store, providers: { gemini: fail('gemini', new ProviderError('quota', 'daily quota', 3600)), groq: ok('groq', 'groq answer') } as any });
    expect(r.provider).toBe('groq');
    expect(limited.gemini.getTime()).toBeGreaterThan(Date.now() + 3500e3);
    expect(events.some((e) => e[0] === 'gemini' && e[1] === 'fallback')).toBe(true);
    expect(r.fallbacks[0].provider).toBe('gemini');
  });
  it('retries once after a short 429 (rate-limit-aware retry)', async () => {
    const { store } = memStore([settings('groq', 1)]);
    let calls = 0; const slept: number[] = [];
    const p: LLMProvider = { ...ok('groq', ''), generate: async (_s, model) => { if (calls++ === 0) throw new ProviderError('rate_limit', '429', 2); return { text: 'second try', provider: 'groq', model }; } };
    const r = await generate({ system: 's', prompt: 'p' }, { store, providers: { groq: p } as any, sleep: async (ms) => { slept.push(ms); } });
    expect(r.text).toBe('second try'); expect(slept).toEqual([2000]);
  });
  it('stops a repeated provider failure at the configured retry count', async () => {
    const { store } = memStore([settings('groq', 1)]);
    let calls = 0;
    const p: LLMProvider = { ...ok('groq', ''), generate: async () => { calls++; throw new ProviderError('rate_limit', '429', 1); } };
    await expect(generate({ system: 's', prompt: 'p' }, { store, providers: { groq: p } as any, maxRetries: 2, sleep: async () => {} })).rejects.toBeInstanceOf(NoProviderAvailableError);
    expect(calls).toBe(3); // initial provider call + at most two retries
  });
  it('does not call a provider when the resource budget rejects the reservation', async () => {
    const { store } = memStore([settings('groq', 1)]);
    let calls = 0;
    const p: LLMProvider = { ...ok('groq', ''), generate: async () => { calls++; return { text: 'unexpected', provider: 'groq', model: 'x' }; } };
    await expect(generate({ system: 's', prompt: 'p' }, {
      store, providers: { groq: p } as any,
      budget: { reserve: async () => { throw new ResourceBudgetError('exhausted', 'cap reached', Date.now() + 60_000); }, settle: async () => {} },
    })).rejects.toBeInstanceOf(ResourceBudgetError);
    expect(calls).toBe(0);
  });
  it('throws NoProviderAvailableError (no fake output) when every provider fails', async () => {
    const { store } = memStore([settings('ollama', 1), settings('groq', 2)]);
    await expect(generate({ system: 's', prompt: 'p' }, { store, providers: { ollama: fail('ollama', new ProviderError('unavailable', 'down')), groq: fail('groq', new ProviderError('rate_limit', '429', 60)) } as any })).rejects.toBeInstanceOf(NoProviderAvailableError);
  });
  it('skips disabled, keyless, rate-limited and non-free configurations', () => {
    const list = usableProviders([
      settings('ollama', 1, { enabled: false }), settings('gemini', 2, { model: 'gemini-2.5-pro' }),
      settings('groq', 3, { rateLimitedUntil: new Date(Date.now() + 60000) }), settings('openrouter', 4, { model: 'x:free' }),
    ], new Date(), { ollama: ok('ollama', ''), gemini: { ...ok('gemini', ''), needsKey: true }, groq: { ...ok('groq', ''), needsKey: true }, openrouter: { ...ok('openrouter', ''), needsKey: true } } as any);
    expect(list.map((x) => x.s.id)).toEqual(['gemini', 'groq', 'openrouter']);
    expect(list.every((x) => x.skip)).toBe(true);
    expect(list[0].skip).toMatch(/free-only/);
  });
  it('never sends a request to a model that fails the free-only check (even as light model)', async () => {
    const { store } = memStore([settings('groq', 1, { lightModel: 'paid-big-model' })]);
    const seen: string[] = [];
    const p: LLMProvider = { ...ok('groq', ''), generate: async (_s, model) => { seen.push(model); return { text: 'x', provider: 'groq', model }; } };
    await generate({ system: 's', prompt: 'p', light: true }, { store, providers: { groq: p } as any });
    expect(seen).toEqual(['llama-3.1-8b-instant']);
  });
});
