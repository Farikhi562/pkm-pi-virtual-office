import os from 'node:os';
import { requireMember } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { db, schema } from '@/db';
import { keySource } from '@/lib/llm/store';
import { recentProviderEvents } from '@/lib/llm/store';
import { anyProviderReady } from '@/lib/llm/health';
import { PROVIDERS } from '@/lib/llm/manager';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { healthCheckAction, imageGenSettingsAction, saveProviderAction, saveResourceLimitsAction, webSearchSettingsAction } from '../../actions';
import { webStatus } from '@/lib/web/search';
import { imageGenStatus } from '@/lib/media/imagegen';
import { resourceBudgetSnapshot } from '@/lib/llm/resourceBudget';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';

const HELP: Record<string, React.ReactNode> = {
  ollama: <>{process.env.VERCEL ? <b>Local development only — a cloud deployment cannot reach Ollama on your laptop. </b> : null}Runs models on this computer — no API key, no cost. Install from <b>ollama.com/download</b>, then in a terminal run <code className="text-sky-300">ollama pull llama3.2:3b</code>. Select the installed model below and run a health check.</>,
  gemini: <>Optional. Create a key in Google AI Studio for a project <b>without billing</b>. The API cannot tell us whether your project is on the free tier, so keep billing disabled; this app never enables it. Only models on the allowlist are used — confirm them on Google&apos;s pricing page.</>,
  groq: <>Optional. Create a key at console.groq.com on the Free plan. Never add a payment method for this app. Only allowlisted model IDs are used; check the Limits page in your Groq console for your current free limits.</>,
  openrouter: <>Optional. Only model IDs ending in <code>:free</code> that you add to the allowlist <i>and</i> that the health check verifies as $0 from OpenRouter&apos;s public price list are used. The app never buys credits.</>,
};

export default async function ProvidersPage({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const me = await requireMember();
  const admin = can(me, 'provider.manage');
  const [rows, events, ready, web, img, budget] = await Promise.all([db.select().from(schema.providerConfigs), recentProviderEvents(40), anyProviderReady(), webStatus(), imageGenStatus(), resourceBudgetSnapshot()]);
  const ram = Math.round(os.totalmem() / 1024 ** 3);
  const rec = ram <= 8 ? 'llama3.2:3b or qwen2.5:3b (light: llama3.2:1b)' : ram <= 16 ? 'llama3.1:8b or qwen2.5:7b (light: llama3.2:3b)' : 'qwen2.5:14b or llama3.1:8b (light: llama3.2:3b)';
  const welcome = (await searchParams).welcome;
  const cloud = !!process.env.VERCEL;
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Pengaturan AI" subtitle="Penyedia AI gratis yang dipakai para agen. Mode gratis terkunci: model tak dikenal atau berbayar ditolak dan aplikasi tidak pernah beralih ke penyedia berbayar." actions={<Badge tone={ready.ready ? 'green' : 'amber'}>{ready.ready ? `aktif: ${ready.reason}` : 'belum ada penyedia siap'}</Badge>} />
      <PageIntro module="providers" />
      <Card title={<span className="flex items-center gap-2">AI resource budget <Badge tone={budget.status === 'normal' ? 'green' : budget.status === 'low' ? 'blue' : budget.status === 'critical' ? 'amber' : 'red'}>{budget.status} · {Math.round(budget.percent)}%</Badge></span>} className="mb-4">
        <p className="text-sm text-white/65">Hard call and token caps apply to all LLM requests. At 50%, creative jobs pause; at 75%, only urgent work and above can start; 90% marks the critical threshold; 100% blocks all new calls until a usage window resets. Concurrent calls, per-call duration, and retry count are capped too.</p>
        <div className="mt-3 grid gap-2 text-xs text-white/60 sm:grid-cols-3">
          <div className="rounded-lg bg-white/5 p-3">Calls: {budget.usage.day.calls}/{budget.limits.dailyCalls} today · {budget.usage.week.calls}/{budget.limits.weeklyCalls} this week · {budget.usage.month.calls}/{budget.limits.monthlyCalls} this month</div>
          <div className="rounded-lg bg-white/5 p-3">Input tokens: {budget.usage.day.inputTokens.toLocaleString()}/{budget.limits.dailyInputTokens.toLocaleString()} today</div>
          <div className="rounded-lg bg-white/5 p-3">Output tokens: {budget.usage.day.outputTokens.toLocaleString()}/{budget.limits.dailyOutputTokens.toLocaleString()} today · active calls {budget.activeCalls}/{budget.limits.maxConcurrentCalls}</div>
        </div>
        {admin ? <ActionForm action={saveResourceLimitsAction} className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" resetOnSuccess={false}>
          {([
            ['dailyCalls', 'LLM calls / day'], ['weeklyCalls', 'LLM calls / week'], ['monthlyCalls', 'LLM calls / month'],
            ['dailyInputTokens', 'Input tokens / day'], ['weeklyInputTokens', 'Input tokens / week'], ['monthlyInputTokens', 'Input tokens / month'],
            ['dailyOutputTokens', 'Output tokens / day'], ['weeklyOutputTokens', 'Output tokens / week'], ['monthlyOutputTokens', 'Output tokens / month'],
            ['maxConcurrentCalls', 'Concurrent calls'], ['maxDurationSeconds', 'Max seconds / call'], ['maxRetries', 'Retries / provider'],
          ] as const).map(([key, label]) => <Field key={key} label={label}><input className="input" type="number" name={key} min={0} step={1} defaultValue={key === 'maxDurationSeconds' ? Math.round(budget.limits.maxDurationMs / 1000) : (budget.limits as any)[key]} /></Field>)}
          <div className="sm:col-span-2 xl:col-span-4"><Submit>Save resource limits</Submit></div>
        </ActionForm> : <p className="mt-3 text-xs text-white/45">Only the team leader can change resource limits.</p>}
      </Card>
      <Card title={<span className="flex items-center gap-2">Internet search for agents <Badge tone={web.enabled ? 'green' : 'gray'}>{web.enabled ? 'on' : 'off'}</Badge></span>} className="mb-4">
        <p className="text-sm text-white/70">Agents can search the internet with the <b>web.search</b> tool (and you with <code>/web search …</code>). It uses the official <b>Tavily</b> search API — free <i>keyless</i> access out of the box, or a free Tavily key (1,000 searches/month, no credit card) for higher limits. If Tavily is unavailable, only Wikipedia is searched and the result says so. Every internet answer lists its links as [WEB-n] so you can check them.</p>
        <p className="mt-2 text-xs text-white/50">Mode: {web.mode}{web.key ? ` · key ${web.key}` : ''}{web.lastOk ? ` · last success ${fmtDateTime(web.lastOk)}` : ''}{web.lastError ? ` · last problem: ${web.lastError}` : ''}</p>
        {admin && <div className="mt-3 flex flex-wrap items-end gap-3">
          <ActionForm action={webSearchSettingsAction} className="flex flex-wrap items-end gap-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={web.enabled} /> enabled</label>
            <Field label="Tavily API key (optional, free)"><input className="input" name="tavilyKey" type="password" autoComplete="off" placeholder={web.key ? 'saved — leave empty to keep' : 'tvly-…'} /></Field>
            {web.key && <label className="flex items-center gap-1 text-xs text-white/50"><input type="checkbox" name="removeKey" /> remove key</label>}
            <Submit>Save</Submit>
          </ActionForm>
          <ActionForm action={webSearchSettingsAction} resetOnSuccess={false}><input type="hidden" name="op" value="test" /><button className="btn-ghost">Test search</button></ActionForm>
        </div>}
      </Card>
      <Card title={<span className="flex items-center gap-2">AI images for Instagram <Badge tone={img.configured && img.enabled ? 'green' : 'gray'}>{img.configured && img.enabled ? 'on' : 'templates only'}</Badge></span>} className="mb-4">
        <p className="text-sm text-white/70">Raka and Lumi can make Instagram images and Reels (<b>media.image</b>, <b>media.carousel</b>, <b>media.video</b>). Without this card they use the built-in canvas templates, which always work. With a free <b>Cloudflare Workers AI</b> account (official API, free allowance of 10,000 Neurons/day, no credit card) the images also get an AI-painted abstract background. Create an API token with the <i>Workers AI</i> permission, then paste the Account ID and token here — they are stored encrypted and never shown again. <b>Never upgrade the Cloudflare account to Workers Paid</b>; the daily cap below keeps usage far under the free allowance. Everything made this way is marked “AI-generated”, and nothing is posted without approval.</p>
        <p className="mt-2 text-xs text-white/50">Account {img.accountId ?? '— not set'} · token {img.token ?? '— not set'} · today {img.used}/{img.limit} AI images{img.lastOk ? ` · last success ${fmtDateTime(img.lastOk)}` : ''}{img.lastError ? ` · last problem: ${img.lastError}` : ''}</p>
        {admin && <div className="mt-3 flex flex-wrap items-end gap-3">
          <ActionForm action={imageGenSettingsAction} className="flex flex-wrap items-end gap-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={img.enabled} /> enabled</label>
            <Field label="Cloudflare Account ID"><input className="input" name="accountId" autoComplete="off" placeholder={img.accountId ?? '32 hex characters'} /></Field>
            <Field label="API token (Workers AI)"><input className="input" name="apiToken" type="password" autoComplete="off" placeholder={img.token ? 'saved — leave empty to keep' : 'paste here (not in chat)'} /></Field>
            <Field label="Max AI images / day"><input className="input w-24" name="dailyLimit" type="number" min={1} max={50} defaultValue={img.limit} /></Field>
            {img.token && <label className="flex items-center gap-1 text-xs text-white/50"><input type="checkbox" name="removeToken" /> remove token</label>}
            <Submit>Save</Submit>
          </ActionForm>
          <ActionForm action={imageGenSettingsAction} resetOnSuccess={false}><input type="hidden" name="op" value="test" /><button className="btn-ghost">Test AI image</button></ActionForm>
        </div>}
      </Card>
      {welcome && cloud && <Card className="mb-4 border-brand-400/40"><div className="font-semibold">Welcome! Setup step 2 of 3: connect a free AI provider</div>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-white/70"><li>Create a free Gemini API key in Google AI Studio (project without billing) and/or a free Groq key.</li><li>Paste it in the Gemini or Groq card below (stored encrypted), or add GEMINI_API_KEY / GROQ_API_KEY in Vercel → Project → Settings → Environment Variables and redeploy.</li><li>Run the health check, then invite your teammates from the Team page.</li></ol>
        <p className="mt-2 text-xs text-white/50">Tasks, proposal, finance and the office all work without an AI provider; only agent jobs wait. Ollama runs on your own computer and is not reachable from this cloud deployment.</p></Card>}
      {welcome && !cloud && <Card className="mb-4 border-brand-400/40"><div className="font-semibold">Welcome! Setup step 2 of 3: connect a free AI provider</div>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-white/70"><li>Recommended: install Ollama and pull a model (below). Detected RAM on this server: <b>{ram} GB</b> → suggested: <b>{rec}</b>.</li><li>Optionally add Gemini or Groq free-tier keys as backups.</li><li>Then invite your teammates from the Team page and open the Office.</li></ol>
        <p className="mt-2 text-xs text-white/50">Tasks, proposal, finance and the office all work without an AI provider; only agent jobs wait.</p></Card>}
      {!ready.ready && <p className="mb-4 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-200">{ready.reason}</p>}
      <div className="grid gap-4 xl:grid-cols-2">
        {rows.sort((a, b) => a.priority - b.priority).map((r) => {
          const src = keySource(r); const limited = r.rateLimitedUntil && r.rateLimitedUntil > new Date();
          return (
            <Card key={r.id} title={<span>{PROVIDERS[r.id as keyof typeof PROVIDERS].label}</span>} actions={<div className="flex gap-1">
              {!r.enabled ? <Badge tone="gray">disabled</Badge> : r.id !== 'ollama' && src === 'none' ? <Badge tone="amber">not configured</Badge> : limited ? <Badge tone="amber">rate-limited</Badge> : r.lastHealthOk ? <Badge tone="green">healthy</Badge> : r.lastHealthOk === false ? <Badge tone="red">unhealthy</Badge> : <Badge tone="gray">not checked</Badge>}<Badge tone="blue">free</Badge></div>}>
              <p className="mb-3 text-xs leading-relaxed text-white/55">{HELP[r.id]}</p>
              <div className="mb-3 grid grid-cols-2 gap-2 text-xs text-white/60">
                <div>Last health check: {fmtDateTime(r.lastHealthAt)}</div><div>Requests today: {r.countDate === new Date().toISOString().slice(0, 10) ? r.requestsToday : 0}</div>
                <div className="col-span-2">Last request: {r.lastRequestAt ? `${fmtDateTime(r.lastRequestAt)} — ${r.lastRequestOk ? 'ok' : 'failed'} ${r.lastRequestNote ?? ''}` : '—'}</div>
                {limited && <div className="col-span-2 text-amber-300">Skipped until {fmtDateTime(r.rateLimitedUntil)}</div>}
                {r.lastError && <div className="col-span-2 text-rose-300">{r.lastError}</div>}
                {r.id === 'openrouter' && <div className="col-span-2">Verified $0: {r.verifiedFree.join(', ') || 'none'}</div>}
              </div>
              {admin ? <>
                <ActionForm action={saveProviderAction} className="grid grid-cols-2 gap-2" resetOnSuccess={false}>
                  <input type="hidden" name="id" value={r.id} />
                  <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={r.enabled} /> Enabled</label>
                  <Field label="Priority (1 = first)"><input className="input" type="number" name="priority" min={1} max={9} defaultValue={r.priority} /></Field>
                  <Field label="Model"><input className="input" name="model" defaultValue={r.model ?? ''} placeholder={r.id === 'ollama' ? 'llama3.2:3b' : ''} /></Field>
                  <Field label="Light model (optional)"><input className="input" name="lightModel" defaultValue={r.lightModel ?? ''} /></Field>
                  {r.id === 'ollama' ? <Field label="Base URL"><input className="input" name="baseUrl" defaultValue={r.baseUrl ?? 'http://localhost:11434'} /></Field>
                    : <Field label={`API key ${src === 'env' ? '(set in .env)' : src === 'saved' ? '(saved •••• )' : ''}`}><input className="input" type="password" name="apiKey" autoComplete="off" placeholder={src === 'none' ? 'paste key' : 'leave empty to keep'} /></Field>}
                  {r.id !== 'ollama' && <Field label="Allowed free model IDs (verify before adding)" className="col-span-2"><textarea className="input font-mono text-xs" name="allowlist" rows={2} defaultValue={r.allowlist.join('\n')} /></Field>}
                  {r.id !== 'ollama' && src === 'saved' && <label className="col-span-2 flex items-center gap-2 text-xs text-white/60"><input type="checkbox" name="clearKey" /> Remove saved key</label>}
                  <Submit className="col-span-2">Save</Submit>
                </ActionForm>
                <ActionForm action={healthCheckAction} className="mt-2" resetOnSuccess={false}><input type="hidden" name="id" value={r.id} /><button className="btn-ghost w-full">Run health check & list models</button></ActionForm>
              </> : <p className="text-xs text-white/45">Only the team leader can change providers.</p>}
            </Card>
          );
        })}
      </div>
      <Card title="Fallback & provider history" className="mt-4">
        {events.length ? events.map((e) => <div key={e.id} className="flex gap-3 border-b border-white/5 py-1 text-xs"><span className="w-28 shrink-0 text-white/45">{fmtDateTime(e.createdAt)}</span><span className="w-20 shrink-0">{e.providerId}</span><Badge tone={e.type === 'success' ? 'green' : e.type === 'rate_limit' || e.type === 'fallback' ? 'amber' : e.type === 'health' ? 'blue' : 'red'}>{e.type}</Badge><span className="text-white/65">{e.message}</span></div>) : <p className="text-xs text-white/40">No provider events yet.</p>}
      </Card>
    </div>
  );
}
