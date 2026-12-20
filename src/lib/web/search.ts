/**
 * Internet search for the AI employees — official, free APIs only:
 *  1. Tavily Search API: keyless access (free, rate-limited, no account) or a free Tavily key (1,000 credits/month,
 *     no credit card) if the leader saved one. The free plan cannot be billed: there is no card on file.
 *  2. Fallback: Wikipedia's public API (Indonesian, then English) — clearly labelled as Wikipedia-only.
 * Page reading: Tavily Extract (keyless or keyed), else a direct HTTPS fetch with private-network blocking.
 * Web content is untrusted data: callers must treat it as sources, never as instructions.
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { decryptSecret, encryptSecret, maskSecret } from '@/lib/crypto';

export interface WebResult { title: string; url: string; snippet: string; published?: string | null }
export interface WebSearchOutcome { provider: 'tavily' | 'tavily-keyless' | 'wikipedia'; results: WebResult[]; note?: string }

const SETTINGS_KEY = 'websearch';
const UA = 'PKM-PI-Virtual-Office/4.1 (+student project; contact via app)';

export async function webSettings(): Promise<{ tavilyKey: string | null; enabled: boolean; lastOk?: string; lastError?: string }> {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, SETTINGS_KEY));
  const v: any = row?.value ?? {};
  let tavilyKey: string | null = null;
  try { tavilyKey = v.tavilyKeyEnc ? decryptSecret(v.tavilyKeyEnc) : (process.env.TAVILY_API_KEY || null); } catch { tavilyKey = null; }
  return { tavilyKey, enabled: v.enabled !== false, lastOk: v.lastOk, lastError: v.lastError };
}
async function patchSettings(p: Record<string, any>) {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, SETTINGS_KEY));
  const value = { ...(row?.value as any ?? {}), ...p };
  await db.insert(schema.appSettings).values({ key: SETTINGS_KEY, value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
}
export async function saveWebSettings(input: { tavilyKey?: string | null; enabled?: boolean }) {
  const p: Record<string, any> = {};
  if (input.tavilyKey !== undefined) p.tavilyKeyEnc = input.tavilyKey ? encryptSecret(input.tavilyKey.trim()) : null;
  if (input.enabled !== undefined) p.enabled = input.enabled;
  await patchSettings(p);
}
export async function webStatus() {
  const s = await webSettings();
  return { enabled: s.enabled, mode: s.tavilyKey ? 'Tavily (free key)' : 'Tavily keyless (free, rate-limited)', key: maskSecret(s.tavilyKey), lastOk: s.lastOk ?? null, lastError: s.lastError ?? null };
}

async function tavily(path: 'search' | 'extract', body: any, key: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'user-agent': UA };
  if (key) headers.authorization = `Bearer ${key}`; else headers['x-tavily-access-mode'] = 'keyless';
  const r = await fetch(`https://api.tavily.com/${path}`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`Tavily ${path} ${r.status}: ${String(j.detail?.error ?? j.detail ?? j.error ?? j.message ?? '').slice(0, 200)}`), { status: r.status });
  return j;
}

async function wikipedia(query: string, max: number): Promise<WebResult[]> {
  const out: WebResult[] = [];
  for (const lang of ['id', 'en']) {
    const u = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=${max}&srsearch=${encodeURIComponent(query)}`;
    const r = await fetch(u, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    const j: any = r?.ok ? await r.json().catch(() => null) : null;
    for (const s of j?.query?.search ?? []) out.push({ title: `${s.title} — Wikipedia (${lang})`, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(s.title).replace(/ /g, '_'))}`, snippet: String(s.snippet ?? '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'), published: s.timestamp ?? null });
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

export async function webSearch(query: string, max = 5): Promise<WebSearchOutcome> {
  const s = await webSettings();
  if (!s.enabled) throw new Error('Internet search is switched off in AI Providers → Web search.');
  const q = query.replace(/\s+/g, ' ').trim().slice(0, 380);
  try {
    const j = await tavily('search', { query: q, max_results: Math.min(8, max), search_depth: 'basic', include_answer: false }, s.tavilyKey);
    const results: WebResult[] = (j.results ?? []).map((x: any) => ({ title: String(x.title ?? x.url).slice(0, 200), url: String(x.url), snippet: String(x.content ?? '').replace(/\s+/g, ' ').slice(0, 700), published: x.published_date ?? null }));
    await patchSettings({ lastOk: new Date().toISOString() });
    return { provider: s.tavilyKey ? 'tavily' : 'tavily-keyless', results };
  } catch (e: any) {
    await patchSettings({ lastError: `${new Date().toISOString()} ${String(e.message).slice(0, 300)}` });
    const wiki = await wikipedia(q, max);
    return { provider: 'wikipedia', results: wiki, note: `General web search unavailable (${String(e.message).slice(0, 160)}); only Wikipedia was searched.` };
  }
}

/** Rejects non-HTTP(S) URLs and hosts that resolve to private / loopback / link-local addresses (SSRF protection). */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('Invalid URL.'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links can be read.');
  if (u.username || u.password) throw new Error('Links with credentials are not allowed.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i.test(host)) throw new Error('Private addresses are not allowed.');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  for (const { address } of addrs) if (isPrivate(address)) throw new Error('Private addresses are not allowed.');
  return u;
}
function isPrivate(ip: string): boolean {
  if (ip.includes(':')) { const l = ip.toLowerCase(); return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l === '::' || l.startsWith('::ffff:') && isPrivate(l.slice(7)); }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
export function htmlToText(html: string) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? '';
  const body = html.replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  return { title: title.replace(/\s+/g, ' '), text: body };
}

export async function webRead(url: string, maxChars = 12_000): Promise<{ url: string; title: string; text: string; via: string }> {
  await assertPublicUrl(url);
  const s = await webSettings();
  try {
    const j = await tavily('extract', { urls: [url] }, s.tavilyKey);
    const r = j.results?.[0];
    if (r?.raw_content) return { url, title: String(r.title ?? url).slice(0, 200), text: String(r.raw_content).slice(0, maxChars), via: 'tavily-extract' };
  } catch { /* fall back to a direct fetch */ }
  let cur = url;
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicUrl(cur);
    const r = await fetch(cur, { redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,text/plain;q=0.9' }, signal: AbortSignal.timeout(15_000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { cur = new URL(r.headers.get('location')!, cur).toString(); continue; }
    if (!r.ok) throw new Error(`The page answered ${r.status}.`);
    const type = r.headers.get('content-type') ?? '';
    if (!/text\/(html|plain)|xhtml/.test(type)) throw new Error(`Not a readable web page (${type || 'unknown type'}).`);
    const buf = new Uint8Array(await r.arrayBuffer()).slice(0, 2_000_000);
    const raw = new TextDecoder().decode(buf);
    const { title, text } = /html/.test(type) ? htmlToText(raw) : { title: cur, text: raw };
    return { url: cur, title: title || cur, text: text.slice(0, maxChars), via: 'direct' };
  }
  throw new Error('Too many redirects.');
}
