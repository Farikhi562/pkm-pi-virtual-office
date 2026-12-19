import type { ProviderSettings } from './types';

/**
 * Default allowlists. These are starting points only: free tiers change, so an administrator
 * must confirm each model ID against the provider's own pricing/limits page and can edit the list
 * in AI Provider Settings. Anything not on the list is refused.
 */
export const DEFAULT_ALLOWLIST: Record<string, string[]> = {
  ollama: [],                                   // local models are free; any installed model is allowed
  gemini: ['gemini-flash-latest', 'gemini-flash-lite-latest'],
  groq: ['llama-3.1-8b-instant', 'openai/gpt-oss-20b'],
  openrouter: [],                               // add only IDs ending in ":free" that you verified
};

export interface FreeCheck { ok: boolean; reason?: string }

const PAID_HINTS = [/(^|[-:/])pro($|[-:])/i, /ultra/i, /opus/i, /gpt-4/i, /gpt-5/i, /imagen/i, /veo/i];

export function checkFreeModel(s: Pick<ProviderSettings, 'id' | 'allowlist' | 'verifiedFree' | 'baseUrl'>, model: string | null | undefined): FreeCheck {
  if (!model || !model.trim()) return { ok: false, reason: 'No model selected.' };
  const m = model.trim();
  switch (s.id) {
    case 'ollama':
      if (/[-:]cloud$/i.test(m) || /:cloud\b/i.test(m)) return { ok: false, reason: 'Ollama cloud models run on a hosted service and may be paid; only local models are allowed.' };
      if (s.baseUrl && /ollama\.com/i.test(s.baseUrl)) return { ok: false, reason: 'Hosted Ollama endpoints are not allowed; use your local server.' };
      return { ok: true };
    case 'gemini':
    case 'groq':
      if (!s.allowlist.includes(m)) return { ok: false, reason: `"${m}" is not on the verified free-model allowlist for ${s.id}.` };
      if (PAID_HINTS.some((r) => r.test(m)) && !s.allowlist.includes(m)) return { ok: false, reason: 'Model looks like a paid model.' };
      return { ok: true };
    case 'openrouter':
      if (!m.endsWith(':free')) return { ok: false, reason: 'OpenRouter models must be ":free" variants.' };
      if (!s.allowlist.includes(m)) return { ok: false, reason: `"${m}" is not on the OpenRouter allowlist.` };
      if (!s.verifiedFree.includes(m)) return { ok: false, reason: `"${m}" has not been verified as $0 yet. Run the health check.` };
      return { ok: true };
    default:
      return { ok: false, reason: 'Unknown provider.' };
  }
}
