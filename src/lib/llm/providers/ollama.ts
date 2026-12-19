import type { LLMProvider } from '../types';
import { ProviderError } from '../types';
import { fetchJson, errorFromStatus } from '../http';

const base = (u: string | null) => (u || process.env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(/\/$/, '');

export const ollama: LLMProvider = {
  id: 'ollama', label: 'Ollama (local)', needsKey: false,
  async health(s, signal) {
    try {
      const r = await fetchJson(`${base(s.baseUrl)}/api/tags`, { signal: signal ?? AbortSignal.timeout(4000) });
      if (r.status !== 200) return { ok: false, message: `Ollama answered ${r.status}` };
      const models: string[] = (r.body?.models ?? []).map((m: any) => m.name);
      if (!models.length) return { ok: false, message: 'Ollama is running but no model is installed. Run: ollama pull llama3.2:3b', models };
      if (s.model && !models.includes(s.model)) return { ok: false, message: `Selected model "${s.model}" is not installed. Installed: ${models.join(', ')}`, models };
      return { ok: true, message: `Ollama running, ${models.length} model(s) installed.`, models };
    } catch (e: any) {
      return { ok: false, message: e instanceof ProviderError ? e.message : String(e) };
    }
  },
  async generate(s, model, req, signal) {
    const r = await fetchJson(`${base(s.baseUrl)}/api/chat`, {
      method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model, stream: false,
        messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.prompt }],
        options: { temperature: req.temperature ?? 0.4, num_predict: req.maxTokens ?? 900 },
      }),
    });
    if (r.status !== 200) throw errorFromStatus(r.status, r.body, r.headers, 'Ollama');
    const text: string = r.body?.message?.content ?? '';
    if (!text.trim()) throw new ProviderError('bad_request', 'Ollama returned an empty response.');
    return { text, provider: 'ollama', model, promptTokens: r.body?.prompt_eval_count, outputTokens: r.body?.eval_count };
  },
};
