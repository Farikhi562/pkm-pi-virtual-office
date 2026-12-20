import { and, eq, isNotNull } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { diagnostics, FIELDS, isUp, loadIntegration, oauthCallbackUrl, STATUS_LABEL, webhookUrl, type IntegrationId } from '@/lib/channels/integrations';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Field, PageHeader } from '@/components/ui';
import { configureIntegrationAction, integrationOpAction, linkChannelAction } from '../actions3';
import { PageIntro } from '@/components/guide/PageIntro';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
const TONE: Record<string, string> = { not_connected: 'gray', configuration_required: 'amber', connected: 'blue', connected_unverified: 'blue', verified: 'green', permission_incomplete: 'amber', token_expired: 'red', rate_limited: 'amber', error: 'red' };
const MARK = (v: string) => v === 'ok' ? '✓' : v === 'fail' ? '✗' : '–';
const INFO: Record<IntegrationId, { title: string; what: string; cost: string; setup: string[] }> = {
  telegram: { title: 'Telegram', what: 'Team command channel: ask agents, assign work, receive reports and files, send documents for the Knowledge Base, approve requests.', cost: 'Telegram Bot API is free.', setup: ['Open @BotFather in Telegram → /newbot → copy the token.', 'Paste the token below and save — the app registers its webhook automatically with a secret token.', 'Each member links their own chat with a one-time code (section "My linked accounts").'] },
  whatsapp: { title: 'WhatsApp Business (Cloud API)', what: 'Official WhatsApp Business messaging: linked members can send commands and files; messages from partners land in the Omnichannel Center and replies need approval.', cost: 'Meta may charge per conversation/template depending on category and country. Replies inside the 24-hour customer-service window are sent as free-form text; template messages are only used if you enable them below.', setup: ['developers.facebook.com → create a Business app → add WhatsApp.', 'Copy Phone number ID and WABA ID; create a System User token with whatsapp_business_messaging and whatsapp_business_management.', 'Webhook: callback URL and verify token from this card, subscribe to "messages".', 'Add the app secret so incoming webhooks are signature-checked.'] },
  instagram: { title: 'Instagram (Professional account)', what: 'Publish approved posts through the official API, receive DMs and comments, read insights.', cost: 'Instagram API is free; publishing is limited by Meta (about 100 API posts per 24 h).', setup: ['The account must be Professional (Business or Creator): Instagram app → Settings → Account type.', 'developers.facebook.com → Create App → use case "Manage messaging & content on Instagram". New apps use "Unified Login".', 'App roles → Roles → add the team Instagram account as Instagram Tester, then accept the invite on instagram.com (Settings → Apps and websites → Tester invites).', 'Use cases → Instagram API → 1. create a configuration (default settings; add redirect URL {callback} if asked) → 2. "Generate access token" for the team account. Copy the token.', 'App settings → Basic → copy the App secret.', 'Paste the access token and the Meta app secret below → Save & check → Run safe test.', 'For DMs/comments: Use cases → Instagram API → 3. Configure webhooks: callback URL + verify token from this card, subscribe "messages" and "comments", then press Check now here (the app subscribes the account).', 'Old apps that still show "API setup with Instagram login": fill Instagram app ID + secret instead and press "Connect Instagram account".'] },
  msgraph: { title: 'Microsoft Excel Online (OneDrive)', what: 'Import workbooks from OneDrive and export generated workbooks back. Optional — local upload/download always works.', cost: 'Microsoft Graph is free with a Microsoft account.', setup: ['portal.azure.com → App registrations → New (accounts in any directory + personal accounts).', `Redirect URI (Web): ${'{callback}'}.`, 'Certificates & secrets → new client secret. API permissions: User.Read, Files.ReadWrite, offline_access (delegated).', 'Save client ID/secret here, then press "Connect Microsoft account".'] },
};

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const me = await requireMember();
  const sp = await searchParams;
  const leader = me.role === 'ADMIN';
  const all = await Promise.all((['telegram', 'whatsapp', 'instagram', 'msgraph'] as IntegrationId[]).map(loadIntegration));
  const links = await db.select().from(schema.channelLinks).where(and(eq(schema.channelLinks.memberId, me.id), isNotNull(schema.channelLinks.verifiedAt)));
  const byId = Object.fromEntries(all.map((x) => [x.id, x]));
  return (
    <div className="p-4 md:p-6">
      <PageHeader title="Koneksi Aplikasi" subtitle="Hanya API resmi. “Terhubung belum terverifikasi” berarti pengecekan API langsung berhasil; “Terhubung dan terverifikasi” membutuhkan bukti nyata (webhook bertanda tangan diterima atau uji aman yang diterima penyedia). Rahasia dienkripsi di server dan tidak ditampilkan lagi." />
      <PageIntro module="integrations" />
      <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{all.map((c) => <div key={c.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-3"><div className="text-xs text-white/50">{INFO[c.id].title}</div><div className="mt-1"><Badge tone={TONE[c.status]}>{STATUS_LABEL[c.status] ?? c.status}</Badge></div><div className="mt-1 text-[11px] text-white/40">{diagnostics(c).adminAction}</div></div>)}</div>
      {Object.entries(sp).map(([k, v]) => <p key={k} className={`mb-3 text-sm ${v.startsWith('error') ? 'text-rose-300' : 'text-emerald-300'}`}>{k}: {v}</p>)}
      <Card title="My linked accounts" className="mb-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div><div className="mb-1 text-sm">Telegram {links.find((l) => l.channel === 'telegram') ? <Badge tone="green">linked</Badge> : <Badge>not linked</Badge>}</div>
            <ActionForm action={linkChannelAction} resetOnSuccess={false}><input type="hidden" name="channel" value="telegram" /><button className="btn-ghost" disabled={!isUp(byId.telegram.status)}>Get Telegram link code</button></ActionForm></div>
          <div><div className="mb-1 text-sm">WhatsApp {links.find((l) => l.channel === 'whatsapp') ? <Badge tone="green">linked {links.find((l) => l.channel === 'whatsapp')!.externalId}</Badge> : <Badge>not linked</Badge>}</div>
            <ActionForm action={linkChannelAction} resetOnSuccess={false} className="flex gap-2"><input type="hidden" name="channel" value="whatsapp" /><input className="input min-w-0 flex-1" name="phone" placeholder="08xxxxxxxxxx" /><button className="btn-ghost whitespace-nowrap" disabled={!isUp(byId.whatsapp.status) && byId.whatsapp.status !== 'permission_incomplete'}>Get code</button></ActionForm></div>
        </div>
        <p className="mt-2 text-[11px] text-white/35">Only linked team members can use the bots. Unknown Telegram users get a short notice and no project data; unknown WhatsApp/Instagram contacts go to the Omnichannel Center for the team.</p>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        {all.map((c) => { const info = INFO[c.id]; const cb = c.id === 'instagram' || c.id === 'msgraph' ? oauthCallbackUrl(c.id) : ''; return (
          <Card key={c.id} title={<span className="flex items-center gap-2">{info.title} <Badge tone={TONE[c.status]}>{STATUS_LABEL[c.status] ?? c.status}</Badge></span>}>
            <p className="text-sm text-white/70">{info.what}</p>
            {c.statusDetail && <p className="mt-2 rounded bg-black/20 p-2 text-xs text-white/60">{c.statusDetail}{c.lastCheckAt ? ` · checked ${fmtDateTime(c.lastCheckAt)}` : ''}</p>}
            {(() => { const d = diagnostics(c); return <table className="mt-2 w-full text-xs"><tbody className="[&_td]:py-0.5 [&_td:first-child]:w-32 [&_td:first-child]:text-white/40">
              <tr><td>Endpoint</td><td>{MARK(d.endpoint)} {d.endpoint}</td></tr>
              <tr><td>Authentication</td><td>{MARK(d.auth)} {d.auth}</td></tr>
              <tr><td>Permissions</td><td>{d.permissions.map((p) => `${p.ok === true ? '✓' : p.ok === false ? '✗' : '?'} ${p.name}`).join(' · ')}</td></tr>
              <tr><td>Webhook</td><td>{d.webhook}</td></tr>
              <tr><td>Verified</td><td>{d.verified ?? 'not yet'}</td></tr>
              <tr><td>Last success</td><td>{d.lastSuccess ?? '—'}</td></tr>
              <tr><td>Last error</td><td className="break-all">{d.lastError ?? '—'}</td></tr>
              <tr><td>Admin action</td><td className="text-amber-200/90">{d.adminAction}</td></tr>
            </tbody></table>; })()}
            <p className="mt-2 text-xs text-amber-200/80">Cost: {info.cost}</p>
            {(c.id === 'whatsapp' || c.id === 'instagram') && <div className="mt-2 space-y-1 text-xs"><div><span className="text-white/40">Webhook callback URL:</span> <code className="break-all">{webhookUrl(c.id)}</code></div>{leader && c.publicConfig.webhookVerifyToken && <div><span className="text-white/40">Verify token:</span> <code>{c.publicConfig.webhookVerifyToken}</code></div>}<div><span className="text-white/40">Webhook verified by Meta:</span> {c.publicConfig.webhookVerifiedAt ? fmtDateTime(c.publicConfig.webhookVerifiedAt) : 'not yet'}</div></div>}
            {c.id === 'instagram' && c.publicConfig.lastInsights && <div className="mt-2 text-xs">Insights {fmtDateTime(c.publicConfig.lastInsights.at)}: followers {c.publicConfig.lastInsights.followers}, posts {c.publicConfig.lastInsights.media}, {c.publicConfig.lastInsights.metrics.map((m: any) => `${m.name} ${m.value ?? '—'}`).join(', ')}</div>}
            <details className="mt-3"><summary className="cursor-pointer text-xs text-white/50">Setup steps</summary><ol className="mt-1 list-decimal space-y-1 pl-4 text-xs text-white/60">{info.setup.map((s, i) => <li key={i}>{s.replace('{callback}', cb)}</li>)}</ol></details>
            {leader ? <>
              <ActionForm action={configureIntegrationAction} className="mt-3 space-y-2" resetOnSuccess>
                <input type="hidden" name="id" value={c.id} />
                {FIELDS[c.id].map((f) => <Field key={f.key} label={`${f.label}${f.secret && c.secrets[f.key] ? ' (saved — leave empty to keep)' : ''}`}><input className="input" name={f.key} type={f.secret ? 'password' : 'text'} autoComplete="off" defaultValue={f.secret ? '' : (c.publicConfig[f.key] ?? '')} placeholder={f.help} /></Field>)}
                {c.id === 'whatsapp' && <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="allowTemplates" defaultChecked={!!c.publicConfig.allowTemplates} /> Allow template messages outside the 24-hour window (may be charged by Meta)</label>}
                <Submit>Save & check</Submit>
              </ActionForm>
              <div className="mt-2 flex flex-wrap gap-2">
                {((c.id === 'instagram' && c.publicConfig.appId && c.publicConfig.mode !== 'unified') || c.id === 'msgraph') && <a className="btn" href={`/api/channels/${c.id}/connect`}>{c.id === 'instagram' ? 'Connect Instagram account' : 'Connect Microsoft account'}</a>}
                <ActionForm action={integrationOpAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="check" /><button className="btn-ghost">Check now</button></ActionForm>
                {(isUp(c.status) || c.status === 'permission_incomplete') && <ActionForm action={integrationOpAction} resetOnSuccess={false}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="test" /><button className="btn-ghost">Run safe test</button></ActionForm>}
                {c.id === 'instagram' && isUp(c.status) && <ActionForm action={integrationOpAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="insights" /><button className="btn-ghost">Fetch insights</button></ActionForm>}
                {c.status !== 'not_connected' && <ActionForm action={integrationOpAction} confirm="Disconnect and delete the stored credentials?"><input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="disconnect" /><button className="btn-ghost text-rose-300">Disconnect</button></ActionForm>}
              </div>
            </> : <p className="mt-3 text-xs text-white/40">Only the team leader can configure this integration.</p>}
          </Card>); })}
      </div>
    </div>
  );
}
