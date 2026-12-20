/** Error classes for execution steps. Only "transient" errors are retried automatically. */
export type ErrorClass = 'transient' | 'rate_limited' | 'input' | 'permission' | 'not_found' | 'external' | 'internal';
export class StepTimeoutError extends Error { constructor(tool: string, ms: number) { super(`${tool} did not finish within ${Math.round(ms / 1000)} s`); } }

export function classifyError(e: any): ErrorClass {
  const msg = String(e?.message ?? e ?? '');
  const code = Number(e?.status ?? e?.code ?? e?.statusCode);
  if (e?.issues) return 'input';
  if (e?.constructor?.name === 'UserError') return 'input';
  if (code === 429 || /rate.?limit|too many requests|throttl/i.test(msg)) return 'rate_limited';
  if (e instanceof StepTimeoutError || e?.name === 'TimeoutError' || e?.name === 'AbortError' || /ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up|fetch failed|network|timed? ?out|Connection terminated|lease/i.test(msg) || (code >= 500 && code < 600)) return 'transient';
  if (code === 401 || code === 403 || /not allowed|forbidden|permission|unauthori[sz]ed|leader only/i.test(msg)) return 'permission';
  if (code === 404 || /not found|no such|unknown (agent|file|step)|does not exist/i.test(msg)) return 'not_found';
  if (/OneDrive|Graph|Telegram|WhatsApp|Instagram|Meta|API error/i.test(msg)) return 'external';
  return 'internal';
}
export const RETRYABLE: ErrorClass[] = ['transient', 'rate_limited'];
export const MAX_ATTEMPTS = 3;
const TIMEOUTS: [RegExp, number][] = [[/^media\.video$/, 180_000], [/^document\.write$|^proposal\.review$/, 170_000], [/^spreadsheet\.|^document\.|^media\./, 120_000], [/^knowledge\.|^evidence\.|^task\.|^project\.|^finance\./, 60_000], [/^channel\.|^notify\.|^social\./, 45_000]];
export const toolTimeout = (tool: string) => TIMEOUTS.find(([r]) => r.test(tool))?.[1] ?? 90_000;
export function withTimeout<T>(p: Promise<T>, ms: number, tool: string): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new StepTimeoutError(tool, ms)), ms); })]).finally(() => clearTimeout(t));
}
