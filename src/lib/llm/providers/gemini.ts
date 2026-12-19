import type { LLMProvider } from '../types';
import { ProviderError } from '../types';
import { fetchJson, errorFromStatus } from '../http';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

export const gemini: LLMProvider = {
  id: 'gemini', label: 'Google Gemini API (free tier)', needsKey: true,
  async health(s, signal) {
    if (!s.apiKey) return { ok: false, message: 'No API key configured.' };
    try {
      const r = await fetchJson(`${BASE}/models?pageSize=200`, { signal: signal ?? AbortSignal.timeout(8000), headers: { 'x-goog-api-key': s.apiKey } });
      if (r.status !== 200) return { ok: false, message: errorFromStatus(r.status, r.body, r.headers, 'Gemini').message };
      const models: string[] = (r.body?.models ?? []).map((m: any) => String(m.name).replace(/^models\//, ''));
      if (s.model && !models.includes(s.model)) return { ok: false, message: `Model "${s.model}" is not available to this key.`, models };
      return { ok: true, message: 'Key accepted. Free-tier eligibility depends on your Google project and cannot be confirmed by the API; keep billing disabled on that project.', models };
    } catch (e: any) { return { ok: false, message: e?.message ?? String(e) }; }
  },
  async generate(s, model, req, signal) {
    if (!s.apiKey) throw new ProviderError('auth', 'Gemini API key missing.');
    const r = await fetchJson(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': s.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
        generationConfig: { temperature: req.temperature ?? 0.4, maxOutputTokens: req.maxTokens ?? 900 },
      }),
    });
    if (r.status !== 200) throw errorFromStatus(r.status, r.body, r.headers, 'Gemini');
    const text = (r.body?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
    if (!text.trim()) throw new ProviderError('bad_request', `Gemini returned no text (${r.body?.candidates?.[0]?.finishReason ?? 'unknown reason'}).`);
    return { text, provider: 'gemini', model, promptTokens: r.body?.usageMetadata?.promptTokenCount, outputTokens: r.body?.usageMetadata?.candidatesTokenCount };
  },
};
