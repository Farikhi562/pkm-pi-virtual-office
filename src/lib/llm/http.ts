import { ProviderError } from './types';

export async function fetchJson(url: string, init: RequestInit & { signal?: AbortSignal }): Promise<{ status: number; headers: Headers; body: any }> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e: any) {
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') throw new ProviderError('timeout', 'Request timed out.');
    throw new ProviderError('unavailable', `Cannot reach ${new URL(url).host}: ${e?.cause?.code ?? e?.message ?? 'network error'}`);
  }
  const txt = await res.text();
  let body: any = null;
  try { body = txt ? JSON.parse(txt) : null; } catch { body = { raw: txt.slice(0, 500) }; }
  return { status: res.status, headers: res.headers, body };
}

export function retryAfter(headers: Headers): number | undefined {
  const v = headers.get('retry-after');
  if (!v) return undefined;
  const n = Number(v);
  if (!Number.isNaN(n)) return n;
  const d = Date.parse(v);
  return Number.isNaN(d) ? undefined : Math.max(1, Math.round((d - Date.now()) / 1000));
}

export function errorFromStatus(status: number, body: any, headers: Headers, provider: string): ProviderError {
  const msg = (body?.error?.message ?? body?.error ?? body?.message ?? JSON.stringify(body ?? {})).toString().slice(0, 300);
  if (status === 429) {
    const daily = /per day|daily|quota|RESOURCE_EXHAUSTED/i.test(msg) && /day|quota/i.test(msg);
    return new ProviderError(daily ? 'quota' : 'rate_limit', `${provider} rate limit: ${msg}`, retryAfter(headers));
  }
  if (status === 402) return new ProviderError('not_free', `${provider} reports payment required: ${msg}`);
  if (status === 401 || status === 403) return new ProviderError('auth', `${provider} rejected the API key: ${msg}`);
  if (status === 404) return new ProviderError('model_missing', `${provider}: model not found (${msg})`);
  if (status >= 500) return new ProviderError('unavailable', `${provider} server error ${status}: ${msg}`);
  return new ProviderError('bad_request', `${provider} error ${status}: ${msg}`);
}
