import { UNSURE_RULE } from './honesty';
import type { LLMProvider, LLMRequest, LLMResult, ProviderId, ProviderSettings } from './types';
import { NoProviderAvailableError, ProviderError } from './types';
import { checkFreeModel } from './freeOnly';
import { ollama } from './providers/ollama';
import { gemini } from './providers/gemini';
import { groq, openrouter } from './providers/openaiCompat';

export const PROVIDERS: Record<ProviderId, LLMProvider> = { ollama, gemini, groq, openrouter };

/** Persistence used by the manager; the database implementation lives in store.ts (kept separate for tests). */
export interface ProviderStore {
  list(): Promise<ProviderSettings[]>;
  markRateLimited(id: ProviderId, until: Date, message: string): Promise<void>;
  recordRequest(id: ProviderId, ok: boolean, note: string): Promise<void>;
  event(id: ProviderId, type: string, message: string): Promise<void>;
}

export interface GenerateOptions {
  store: ProviderStore;
  providers?: Record<string, LLMProvider>;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onFallback?: (from: ProviderId, reason: string) => void;
  maxRetries?: number;
  budget?: {
    reserve(provider: ProviderId, model: string, req: LLMRequest): Promise<string>;
    settle(id: string, result?: LLMResult): Promise<void>;
  };
}

export interface GenerateOutcome extends LLMResult { fallbacks: { provider: ProviderId; reason: string }[] }

const defaultSleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function pickModel(s: ProviderSettings, req: LLMRequest) {
  return req.light && s.lightModel ? s.lightModel : s.model;
}

/** Ordered list of providers that are enabled, configured, free-only compliant and not rate-limited. */
export function usableProviders(all: ProviderSettings[], now = new Date(), registry: Record<string, LLMProvider> = PROVIDERS) {
  const out: { s: ProviderSettings; skip?: string }[] = [];
  for (const s of [...all].sort((a, b) => a.priority - b.priority)) {
    if (!s.enabled) continue;
    const p = registry[s.id];
    if (!p) { out.push({ s, skip: 'unknown provider' }); continue; }
    if (p.needsKey && !s.apiKey) { out.push({ s, skip: 'no API key' }); continue; }
    const fc = checkFreeModel(s, s.model);
    if (!fc.ok) { out.push({ s, skip: `rejected by free-only policy: ${fc.reason}` }); continue; }
    if (s.rateLimitedUntil && s.rateLimitedUntil > now) { out.push({ s, skip: `rate-limited until ${s.rateLimitedUntil.toISOString()}` }); continue; }
    out.push({ s });
  }
  return out;
}

export async function generate(req0: LLMRequest, opt: GenerateOptions): Promise<GenerateOutcome> {
  const req: LLMRequest = req0.honesty === false ? req0 : { ...req0, system: `${req0.system}\n\n${UNSURE_RULE}` };
  const registry = opt.providers ?? PROVIDERS;
  const sleep = opt.sleep ?? defaultSleep;
  const timeoutMs = opt.timeoutMs ?? Number(process.env.LLM_TIMEOUT_MS ?? 90000);
  const attempts: { provider: ProviderId; reason: string }[] = [];
  const candidates = usableProviders(await opt.store.list(), new Date(), registry);

  for (const { s, skip } of candidates) {
    if (skip) {
      attempts.push({ provider: s.id, reason: skip });
      if (skip.startsWith('rejected')) await opt.store.event(s.id, 'rejected', skip);
      continue;
    }
    let model = pickModel(s, req)!;
    if (model !== s.model && !checkFreeModel(s, model).ok) model = s.model!;   // light model must also pass free-only
    for (let tryNo = 0; tryNo <= Math.max(0, opt.maxRetries ?? 1); tryNo++) {
      // Reserve a provider attempt before any network request so concurrent invocations
      // cannot pass the hard caps together. A denied reservation is not a provider failure
      // and must never fall through to another provider.
      const reservation = opt.budget ? await opt.budget.reserve(s.id, model, req) : undefined;
      let res: LLMResult;
      try {
        res = await registry[s.id].generate(s, model, req, AbortSignal.timeout(timeoutMs));
      } catch (e: any) {
        if (reservation) await opt.budget!.settle(reservation).catch((settleError) => { throw settleError; });
        const err = e instanceof ProviderError ? e : new ProviderError('unavailable', e?.message ?? String(e));
        // Rate-limit-aware retry: wait once when the provider tells us the wait is short.
        if (err.kind === 'rate_limit' && tryNo < (opt.maxRetries ?? 1) && err.retryAfterSec !== undefined && err.retryAfterSec <= 5) {
          await opt.store.event(s.id, 'rate_limit', `Short rate limit, retrying in ${err.retryAfterSec}s`);
          await sleep(err.retryAfterSec * 1000);
          continue;
        }
        await opt.store.recordRequest(s.id, false, err.message);
        if (err.kind === 'rate_limit' || err.kind === 'quota') {
          const secs = err.retryAfterSec ?? (err.kind === 'quota' ? 3600 : 60);
          await opt.store.markRateLimited(s.id, new Date(Date.now() + secs * 1000), err.message);
          await opt.store.event(s.id, 'rate_limit', `${err.message} — skipped for ${secs}s`);
        } else if (err.kind === 'not_free') {
          await opt.store.markRateLimited(s.id, new Date(Date.now() + 24 * 3600 * 1000), err.message);
          await opt.store.event(s.id, 'rejected', `${err.message} — disabled for 24h (free-only).`);
        } else {
          await opt.store.event(s.id, 'error', err.message);
        }
        attempts.push({ provider: s.id, reason: err.message });
        opt.onFallback?.(s.id, err.message);
        await opt.store.event(s.id, 'fallback', `Falling back from ${s.id}: ${err.kind}`);
        break;
      }
      if (reservation) await opt.budget!.settle(reservation, res);
        await opt.store.recordRequest(s.id, true, `${model}: ok`);
        await opt.store.event(s.id, 'success', `${model} answered (${res.outputTokens ?? '?'} output tokens)`);
        return { ...res, fallbacks: attempts };
    }
  }
  if (!candidates.length) attempts.push({ provider: 'ollama', reason: 'no provider is enabled' });
  throw new NoProviderAvailableError(attempts);
}
