import type { LLMProvider, ProviderId } from '../types';
import { ProviderError } from '../types';
import { fetchJson, errorFromStatus } from '../http';

export function openAICompatible(id: ProviderId, label: string, base: string, extraHeaders: Record<string, string> = {}): LLMProvider {
  return {
    id, label, needsKey: true,
    async health(s, signal) {
      if (!s.apiKey) return { ok: false, message: 'No API key configured.' };
      try {
        const r = await fetchJson(`${base}/models`, { signal: signal ?? AbortSignal.timeout(8000), headers: { authorization: `Bearer ${s.apiKey}`, ...extraHeaders } });
        if (r.status !== 200) return { ok: false, message: errorFromStatus(r.status, r.body, r.headers, label).message };
        const models: string[] = (r.body?.data ?? []).map((m: any) => m.id);
        if (s.model && !models.includes(s.model)) return { ok: false, message: `Model "${s.model}" is not listed for this key.`, models };
        return { ok: true, message: 'Key accepted.', models, ...(id === 'openrouter' ? { raw: r.body } : {}) } as any;
      } catch (e: any) { return { ok: false, message: e?.message ?? String(e) }; }
    },
    async generate(s, model, req, signal) {
      if (!s.apiKey) throw new ProviderError('auth', `${label} API key missing.`);
      const r = await fetchJson(`${base}/chat/completions`, {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${s.apiKey}`, ...extraHeaders },
        body: JSON.stringify({
          model, temperature: req.temperature ?? 0.4, max_tokens: req.maxTokens ?? 900,
          messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.prompt }],
        }),
      });
      if (r.status !== 200) throw errorFromStatus(r.status, r.body, r.headers, label);
      const text: string = r.body?.choices?.[0]?.message?.content ?? '';
      if (!text.trim()) throw new ProviderError('bad_request', `${label} returned an empty response.`);
      return { text, provider: id, model, promptTokens: r.body?.usage?.prompt_tokens, outputTokens: r.body?.usage?.completion_tokens };
    },
  };
}

export const groq = openAICompatible('groq', 'Groq (free plan)', 'https://api.groq.com/openai/v1');
export const openrouter = openAICompatible('openrouter', 'OpenRouter (free models only)', 'https://openrouter.ai/api/v1', { 'X-Title': 'PKM-PI Virtual Office' });

/** Returns the subset of model IDs whose prompt and completion price are both exactly zero. */
export function zeroPricedModels(modelsBody: any): string[] {
  return (modelsBody?.data ?? [])
    .filter((m: any) => String(m.id).endsWith(':free') && Number(m?.pricing?.prompt) === 0 && Number(m?.pricing?.completion) === 0
      && (m?.pricing?.request === undefined || Number(m.pricing.request) === 0))
    .map((m: any) => m.id);
}
