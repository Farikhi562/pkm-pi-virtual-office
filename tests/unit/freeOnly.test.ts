import { describe, expect, it } from 'vitest';
import { checkFreeModel, DEFAULT_ALLOWLIST } from '@/lib/llm/freeOnly';
import { freeOnlyPolicy } from '@/lib/env';
import { zeroPricedModels } from '@/lib/llm/providers/openaiCompat';

const base = { allowlist: [] as string[], verifiedFree: [] as string[], baseUrl: null };

describe('free-only enforcement', () => {
  it('allows local Ollama models but rejects Ollama cloud models and hosted endpoints', () => {
    expect(checkFreeModel({ ...base, id: 'ollama' }, 'llama3.2:3b').ok).toBe(true);
    expect(checkFreeModel({ ...base, id: 'ollama' }, 'gpt-oss:120b-cloud').ok).toBe(false);
    expect(checkFreeModel({ ...base, id: 'ollama', baseUrl: 'https://ollama.com' }, 'llama3.2:3b').ok).toBe(false);
  });
  it('rejects Gemini/Groq models that are not on the allowlist (unknown = potentially paid)', () => {
    expect(checkFreeModel({ ...base, id: 'gemini', allowlist: DEFAULT_ALLOWLIST.gemini }, 'gemini-flash-lite-latest').ok).toBe(true);
    expect(checkFreeModel({ ...base, id: 'gemini', allowlist: DEFAULT_ALLOWLIST.gemini }, 'gemini-2.5-pro').ok).toBe(false);
    expect(checkFreeModel({ ...base, id: 'groq', allowlist: DEFAULT_ALLOWLIST.groq }, 'some-paid-model').ok).toBe(false);
    expect(checkFreeModel({ ...base, id: 'groq', allowlist: [] }, null).ok).toBe(false);
  });
  it('requires OpenRouter models to be :free, allowlisted and verified at $0', () => {
    const s = { ...base, id: 'openrouter' as const, allowlist: ['meta/x:free'] };
    expect(checkFreeModel(s, 'meta/x').ok).toBe(false);
    expect(checkFreeModel(s, 'meta/x:free').ok).toBe(false);
    expect(checkFreeModel({ ...s, verifiedFree: ['meta/x:free'] }, 'meta/x:free').ok).toBe(true);
  });
  it('verifies $0 pricing from the OpenRouter model list', () => {
    const body = { data: [
      { id: 'a:free', pricing: { prompt: '0', completion: '0' } },
      { id: 'b:free', pricing: { prompt: '0.000001', completion: '0' } },
      { id: 'c', pricing: { prompt: '0', completion: '0' } },
    ] };
    expect(zeroPricedModels(body)).toEqual(['a:free']);
  });
  it('refuses to run with paid providers or auto-billing enabled', () => {
    const old = { ...process.env };
    process.env.LLM_FREE_ONLY = 'true'; process.env.ALLOW_PAID_PROVIDERS = 'false'; process.env.ALLOW_AUTOBILLING = 'false';
    expect(freeOnlyPolicy().ok).toBe(true);
    process.env.ALLOW_PAID_PROVIDERS = 'true';
    expect(freeOnlyPolicy().ok).toBe(false);
    process.env = old;
  });
});
