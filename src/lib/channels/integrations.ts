/**
 * Official-API integrations: Telegram Bot API, WhatsApp Business Cloud API, Instagram API (Instagram Login), Microsoft Graph (OneDrive/Excel).
 * Secrets are stored AES-GCM encrypted in the database and never sent to the browser.
 * A card only says "connected" after a live API call with the stored credentials succeeded.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { decryptSecret, encryptSecret, randomToken } from '@/lib/crypto';
import { appUrl } from '@/lib/runtime';
import { logActivity } from '@/lib/audit';
import { UserError } from '@/lib/services/core';
import type { Actor } from '@/lib/rbac';

export type IntegrationId = 'telegram' | 'whatsapp' | 'instagram' | 'msgraph';
export type IntegrationStatus = 'not_connected' | 'configuration_required' | 'connected' | 'connected_unverified' | 'verified' | 'permission_incomplete' | 'token_expired' | 'rate_limited' | 'error';
/** Usable right now (live check passed). */
export const isUp = (status: string) => status === 'connected' || status === 'connected_unverified' || status === 'verified';
/** "Verified" needs a real end-to-end proof (a signed webhook delivery received, or a test operation accepted by the API). */
export const STATUS_LABEL: Record<string, string> = { not_connected: 'Not configured', configuration_required: 'Configuration required', connected: 'Connected but unverified', connected_unverified: 'Connected but unverified', verified: 'Connected and verified', permission_incomplete: 'Permission incomplete', token_expired: 'Token expired', rate_limited: 'Rate limited', error: 'Error' };
export const GRAPH = 'https://graph.facebook.com/v21.0';
export const IG_GRAPH = 'https://graph.instagram.com/v21.0';
/** Unified Login (Meta apps created since 2026): Instagram API on graph.facebook.com with a Business Integration system-user token. */
export const FB_GRAPH = 'https://graph.facebook.com/v27.0';
export const igHost = (c: { publicConfig: Record<string, any> }) => (c.publicConfig.mode === 'unified' ? FB_GRAPH : IG_GRAPH);

/** Fields per integration. secret=true values are encrypted and never shown again. */
export const FIELDS: Record<IntegrationId, { key: string; label: string; secret?: boolean; help: string; optional?: boolean }[]> = {
  telegram: [
    { key: 'botToken', label: 'Bot token', secret: true, help: 'From @BotFather → /newbot. Paste it here only (never in chat).' },
    { key: 'botUsername', label: 'Bot username', help: 'e.g. PKMPI_HQ_bot (filled automatically after the check).', optional: true },
  ],
  whatsapp: [
    { key: 'phoneNumberId', label: 'Phone number ID', help: 'Meta App → WhatsApp → API Setup.' },
    { key: 'wabaId', label: 'WhatsApp Business Account ID', help: 'Meta App → WhatsApp → API Setup.' },
    { key: 'accessToken', label: 'Access token (system user, permanent)', secret: true, help: 'Business settings → System users → generate token with whatsapp_business_messaging + whatsapp_business_management.' },
    { key: 'appSecret', label: 'Meta app secret', secret: true, help: 'App settings → Basic. Used to verify webhook signatures.' },
    { key: 'notificationTemplate', label: 'Approved template for proactive notifications (optional)', help: 'Only used when "allow template messages" is switched on. Template messages may be charged by Meta.', optional: true },
  ],
  instagram: [
    { key: 'accessToken', label: 'Access token (Unified Login — from step 2 "Generate access token")', secret: true, help: 'Meta App → Use cases → Instagram API → 2. Generate access token. Paste it here only.', optional: true },
    { key: 'appSecret', label: 'Meta app secret', secret: true, help: 'Meta App → App settings → Basic → App secret. Used to verify webhook signatures.' },
    { key: 'appId', label: 'Instagram app ID (only for old apps with "API setup with Instagram login")', help: 'Leave empty for new apps (Unified Login).', optional: true },
  ],
  msgraph: [
    { key: 'clientId', label: 'Azure app (client) ID', help: 'portal.azure.com → App registrations → New registration (personal + work accounts).' },
    { key: 'clientSecret', label: 'Client secret', secret: true, help: 'Certificates & secrets → New client secret.' },
    { key: 'tenant', label: 'Tenant', help: '"common" for personal OneDrive and school accounts.', optional: true },
  ],
};

export const webhookUrl = (id: IntegrationId) => `${appUrl()}/api/channels/${id}`;
export const oauthCallbackUrl = (id: 'instagram' | 'msgraph') => `${appUrl()}/api/channels/${id}/callback`;

export interface Loaded { id: IntegrationId; status: IntegrationStatus; statusDetail: string; publicConfig: Record<string, any>; secrets: Record<string, string>; lastCheckAt: Date | null }

export async function loadIntegration(id: IntegrationId): Promise<Loaded> {
  const [row] = await db.select().from(schema.integrations).where(eq(schema.integrations.id, id));
  if (!row) return { id, status: 'not_connected', statusDetail: '', publicConfig: {}, secrets: {}, lastCheckAt: null };
  let secrets: Record<string, string> = {};
  try { secrets = row.configEnc ? JSON.parse(decryptSecret(row.configEnc)) : {}; } catch { secrets = {}; }
  return { id, status: row.status as IntegrationStatus, statusDetail: row.statusDetail, publicConfig: row.publicConfig, secrets, lastCheckAt: row.lastCheckAt };
}

async function store(id: IntegrationId, v: { secrets?: Record<string, string>; publicConfig?: Record<string, any>; status?: IntegrationStatus; statusDetail?: string; by?: string; checked?: boolean }) {
  const cur = await loadIntegration(id);
  const secrets = v.secrets ? { ...cur.secrets, ...v.secrets } : cur.secrets;
  const publicConfig = v.publicConfig ? { ...cur.publicConfig, ...v.publicConfig } : cur.publicConfig;
  const values = {
    id, configEnc: Object.keys(secrets).length ? encryptSecret(JSON.stringify(secrets)) : null, publicConfig,
    status: v.status ?? cur.status, statusDetail: (v.statusDetail ?? cur.statusDetail).slice(0, 1000), updatedBy: v.by ?? null, updatedAt: new Date(),
    ...(v.checked ? { lastCheckAt: new Date() } : {}),
  };
  await db.insert(schema.integrations).values(values).onConflictDoUpdate({ target: schema.integrations.id, set: values });
}
export async function setStatus(id: IntegrationId, status: IntegrationStatus, statusDetail: string, extra: Record<string, any> = {}) {
  let st = status;
  if (status === 'connected') { const cur = await loadIntegration(id); st = cur.publicConfig.verifiedAt ? 'verified' : 'connected_unverified'; }
  await store(id, { status: st, statusDetail, publicConfig: extra, checked: true });
}
/** Records the outcome of every real API operation, for the Integration Health Center. */
export async function recordOp(id: IntegrationId, op: string, ok: boolean, error?: string) {
  const cur = await loadIntegration(id);
  const diag = { ...(cur.publicConfig.diag ?? {}) };
  if (ok) Object.assign(diag, { lastSuccessAt: new Date().toISOString(), lastSuccessOp: op }); else Object.assign(diag, { lastErrorAt: new Date().toISOString(), lastErrorOp: op, lastError: String(error ?? '').slice(0, 400) });
  await store(id, { publicConfig: { diag } });
}
/** Marks an integration verified after real proof (signed webhook received / test accepted). */
export async function markVerified(id: IntegrationId, proof: string) {
  const cur = await loadIntegration(id);
  if (!cur.publicConfig.verifiedAt) await logActivity('system', null, 'integration.verified', `${id}: ${proof}`);
  await store(id, { publicConfig: { verifiedAt: new Date().toISOString(), verifiedBy: proof }, ...(['connected', 'connected_unverified'].includes(cur.status) ? { status: 'verified' as IntegrationStatus } : {}) });
}
export const savePublic = (id: IntegrationId, publicConfig: Record<string, any>) => store(id, { publicConfig });
export const saveSecrets = (id: IntegrationId, secrets: Record<string, string>) => store(id, { secrets });

export async function configureIntegration(actor: Actor, id: IntegrationId, values: Record<string, string | undefined>, flags: Record<string, boolean> = {}) {
  if (actor.role !== 'ADMIN') throw new UserError('Only the team leader can configure integrations.');
  const fields = FIELDS[id];
  const secrets: Record<string, string> = {}; const pub: Record<string, any> = { ...flags };
  for (const f of fields) {
    const v = values[f.key]?.trim();
    if (!v) continue;
    if (f.secret) secrets[f.key] = v; else pub[f.key] = v;
  }
  const cur = await loadIntegration(id);
  if (!cur.publicConfig.webhookVerifyToken) pub.webhookVerifyToken = randomToken(18);
  if (id === 'telegram' && !cur.secrets.webhookSecret) secrets.webhookSecret = randomToken(24);
  if (id === 'instagram' && secrets.accessToken) { pub.mode = 'unified'; pub.tokenExpiresAt = null; }
  // New credentials invalidate earlier verification proof.
  if (Object.keys(secrets).some((k) => k !== 'webhookSecret')) pub.verifiedAt = null;
  await store(id, { secrets, publicConfig: pub, by: actor.id });
  const after = await loadIntegration(id);
  const missing = fields.filter((f) => !f.optional && !(f.secret ? after.secrets[f.key] : after.publicConfig[f.key]));
  await logActivity('member', actor.id, 'integration.configure', `${id}: ${Object.keys(values).filter((k) => values[k]).join(', ')} updated (secret values not logged)`);
  if (missing.length) { await setStatus(id, 'configuration_required', `Missing: ${missing.map((m) => m.label).join(', ')}`); return; }
  await checkIntegration(id);
}

export async function disconnectIntegration(actor: Actor, id: IntegrationId) {
  if (actor.role !== 'ADMIN') throw new UserError('Only the team leader can disconnect integrations.');
  const cur = await loadIntegration(id);
  if (id === 'telegram' && cur.secrets.botToken) await tg(cur.secrets.botToken, 'deleteWebhook', {}).catch(() => {});
  await db.delete(schema.integrations).where(eq(schema.integrations.id, id));
  await logActivity('member', actor.id, 'integration.disconnect', id);
}

// ------------------------------------------------------------------ HTTP helpers
export async function tg(token: string, method: string, body: any) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const j: any = await r.json().catch(() => ({}));
  if (!j.ok) throw Object.assign(new Error(`Telegram ${method}: ${j.description ?? r.status}`), { code: j.error_code ?? r.status });
  return j.result;
}
export async function meta(url: string, init: RequestInit & { token?: string } = {}) {
  const headers: Record<string, string> = { ...(init.headers as any) };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  const r = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(25000) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j.error ?? {};
    throw Object.assign(new Error(`${e.message ?? `HTTP ${r.status}`}${e.code ? ` (code ${e.code})` : ''}`), { code: e.code, subcode: e.error_subcode, status: r.status });
  }
  return j;
}
/** Meta error codes → card status. 190 = invalid/expired token; 10 / 200-299 = permission missing. */
export function metaStatus(e: any): IntegrationStatus { const c = Number(e?.code); return c === 190 ? 'token_expired' : [4, 17, 32, 613, 80007, 130429, 131048, 131056].includes(c) ? 'rate_limited' : c === 10 || (c >= 200 && c < 300) ? 'permission_incomplete' : 'error'; }

/** X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(appSecret, raw body). */
export function verifyMetaSignature(raw: string, header: string | null, appSecret: string | undefined) {
  if (!header || !appSecret) return false;
  const expected = 'sha256=' + createHmac('sha256', appSecret).update(raw, 'utf8').digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ------------------------------------------------------------------ live checks
export async function checkIntegration(id: IntegrationId): Promise<Loaded> {
  const c = await loadIntegration(id);
  try {
    if (id === 'telegram') {
      if (!c.secrets.botToken) { await setStatus(id, 'configuration_required', 'Bot token missing.'); return loadIntegration(id); }
      const me = await tg(c.secrets.botToken, 'getMe', {});
      await tg(c.secrets.botToken, 'setWebhook', { url: webhookUrl('telegram'), secret_token: c.secrets.webhookSecret, allowed_updates: ['message'], drop_pending_updates: false });
      const info = await tg(c.secrets.botToken, 'getWebhookInfo', {});
      if (info.url !== webhookUrl('telegram')) { await setStatus(id, 'error', `Webhook not registered (Telegram reports ${info.url || 'none'}).`); return loadIntegration(id); }
      await setStatus(id, 'connected', `@${me.username} · webhook ${info.url}${info.last_error_message ? ` · last delivery error: ${info.last_error_message}` : ''}`, { botUsername: me.username, pending: info.pending_update_count, webhook: { url: info.url, lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null, lastError: info.last_error_message ?? null } });
      await recordOp(id, 'getMe + setWebhook', true);
    } else if (id === 'whatsapp') {
      if (!c.publicConfig.phoneNumberId || !c.secrets.accessToken) { await setStatus(id, 'configuration_required', 'Phone number ID and access token are required.'); return loadIntegration(id); }
      const p = await meta(`${GRAPH}/${c.publicConfig.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status`, { token: c.secrets.accessToken });
      const missing: string[] = [];
      if (!c.secrets.appSecret) missing.push('app secret (needed to verify webhook signatures)');
      if (!c.publicConfig.webhookVerifiedAt) missing.push(`webhook not yet verified by Meta (callback URL ${webhookUrl('whatsapp')}, verify token shown on this page)`);
      await setStatus(id, missing.length ? 'permission_incomplete' : 'connected', `${p.verified_name} ${p.display_phone_number} · quality ${p.quality_rating ?? 'n/a'}${missing.length ? ` · still needed: ${missing.join('; ')}` : ''}`, { displayPhone: p.display_phone_number, verifiedName: p.verified_name });
      await recordOp(id, 'read phone number', true);
    } else if (id === 'instagram') {
      if (!c.secrets.appSecret) { await setStatus(id, 'configuration_required', 'Meta app secret is required (App settings → Basic).'); return loadIntegration(id); }
      if (!c.secrets.accessToken) { await setStatus(id, 'configuration_required', c.publicConfig.appId ? 'Press "Connect Instagram account" to sign in with the Instagram Professional account.' : 'Paste the access token from Meta App → Use cases → Instagram API → "2. Generate access token".'); return loadIntegration(id); }
      const tok = encodeURIComponent(c.secrets.accessToken);
      let igId: string, username: string, accountType: string;
      if (c.publicConfig.mode === 'unified') {
        const acc = await meta(`${FB_GRAPH}/me/assigned_instagram_accounts?access_token=${tok}`);
        const first = acc.data?.[0];
        if (!first?.id) { await setStatus(id, 'permission_incomplete', 'The token has no Instagram account assigned. In Meta App → Instagram API → step 2, add the Instagram account (it must have the Instagram Tester role while the app is in Development) and generate the token again.'); return loadIntegration(id); }
        const info = await meta(`${FB_GRAPH}/${first.id}?fields=username,followers_count,media_count&access_token=${tok}`);
        igId = String(first.id); username = info.username ?? first.username ?? igId; accountType = 'PROFESSIONAL';
      } else {
        const me = await meta(`${IG_GRAPH}/me?fields=user_id,username,account_type&access_token=${tok}`);
        if (!['BUSINESS', 'MEDIA_CREATOR'].includes(me.account_type)) { await setStatus(id, 'permission_incomplete', `@${me.username} is a ${me.account_type} account. Convert it to a Professional (Business or Creator) account in the Instagram app.`); return loadIntegration(id); }
        igId = String(me.user_id); username = me.username; accountType = me.account_type;
      }
      const H = igHost(c);
      const caps: Record<string, boolean> = {};
      const tryCap = async (k: string, url: string) => { try { await meta(url); caps[k] = true; } catch { caps[k] = false; } };
      await tryCap('publish', `${H}/${igId}/content_publishing_limit?access_token=${tok}`);
      await tryCap('messages', `${H}/${igId}/conversations?platform=instagram&limit=1&access_token=${tok}`);
      await tryCap('insights', `${H}/${igId}/insights?metric=reach&period=day&metric_type=total_value&access_token=${tok}`);
      if (c.publicConfig.mode === 'unified' && c.publicConfig.webhookVerifiedAt) {
        // Unified Login: the account must be subscribed to the app's webhook fields.
        try { await meta(`${FB_GRAPH}/${igId}/subscribed_apps?subscribed_fields=messages,comments&access_token=${tok}`, { method: 'POST' }); caps.webhook = true; } catch { caps.webhook = false; }
      }
      const lacking = Object.entries(caps).filter(([, v]) => !v).map(([k]) => k);
      const exp = c.publicConfig.tokenExpiresAt ? new Date(c.publicConfig.tokenExpiresAt) : null;
      await recordOp(id, 'read account + permissions', true);
      await setStatus(id, lacking.length ? 'permission_incomplete' : 'connected', `@${username} (${accountType}, ${c.publicConfig.mode === 'unified' ? 'Unified Login' : 'Instagram Login'})${lacking.length ? ` · not granted: ${lacking.join(', ')}` : ' · publish, messages and insights available'}${exp ? ` · token valid until ${exp.toISOString().slice(0, 10)}` : ''}`, { username, igUserId: igId, capabilities: caps });
    } else if (id === 'msgraph') {
      if (!c.publicConfig.clientId || !c.secrets.clientSecret) { await setStatus(id, 'configuration_required', 'Client ID and client secret are required.'); return loadIntegration(id); }
      if (!c.secrets.refreshToken) { await setStatus(id, 'configuration_required', 'Press "Connect Microsoft account" to sign in.'); return loadIntegration(id); }
      const token = await graphToken();
      const me = await meta('https://graph.microsoft.com/v1.0/me?$select=displayName,userPrincipalName', { token });
      await meta('https://graph.microsoft.com/v1.0/me/drive?$select=id,driveType', { token });
      await recordOp(id, 'read profile + drive', true);
      await setStatus(id, 'connected', `${me.displayName} (${me.userPrincipalName}) · OneDrive reachable`, { account: me.userPrincipalName });
    }
  } catch (e: any) {
    const status: IntegrationStatus = id === 'telegram' ? (Number(e.code) === 401 ? 'token_expired' : Number(e.code) === 429 ? 'rate_limited' : 'error') : id === 'msgraph' ? (/invalid_grant|expired/i.test(e.message) ? 'token_expired' : /429|throttl/i.test(e.message) ? 'rate_limited' : 'error') : metaStatus(e);
    await setStatus(id, status, String(e.message ?? e).slice(0, 500));
    await recordOp(id, 'health check', false, e.message);
  }
  return loadIntegration(id);
}

// ------------------------------------------------------------------ OAuth (Instagram Login, Microsoft identity platform)
export async function oauthStart(id: 'instagram' | 'msgraph', memberId: string) {
  const c = await loadIntegration(id);
  const state = `${randomToken(16)}.${memberId}`;
  await savePublic(id, { oauthState: state, oauthStateAt: Date.now() });
  if (id === 'instagram') {
    if (!c.publicConfig.appId) throw new UserError('Save the Instagram app ID and secret first.');
    const scope = 'instagram_business_basic,instagram_business_content_publish,instagram_business_manage_messages,instagram_business_manage_comments,instagram_business_manage_insights';
    return `https://www.instagram.com/oauth/authorize?enable_fb_login=0&force_authentication=1&client_id=${encodeURIComponent(c.publicConfig.appId)}&redirect_uri=${encodeURIComponent(oauthCallbackUrl('instagram'))}&response_type=code&scope=${scope}&state=${encodeURIComponent(state)}`;
  }
  if (!c.publicConfig.clientId) throw new UserError('Save the Azure client ID and secret first.');
  const tenant = c.publicConfig.tenant || 'common';
  return `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize?client_id=${encodeURIComponent(c.publicConfig.clientId)}&response_type=code&redirect_uri=${encodeURIComponent(oauthCallbackUrl('msgraph'))}&response_mode=query&scope=${encodeURIComponent('offline_access User.Read Files.ReadWrite')}&state=${encodeURIComponent(state)}`;
}

export async function oauthFinish(id: 'instagram' | 'msgraph', code: string, state: string) {
  const c = await loadIntegration(id);
  if (!c.publicConfig.oauthState || c.publicConfig.oauthState !== state || Date.now() - Number(c.publicConfig.oauthStateAt ?? 0) > 15 * 60_000) throw new UserError('Sign-in link expired or invalid. Start again from the Integrations page.');
  const memberId = state.split('.').pop()!;
  if (id === 'instagram') {
    const form = new URLSearchParams({ client_id: c.publicConfig.appId, client_secret: c.secrets.appSecret, grant_type: 'authorization_code', redirect_uri: oauthCallbackUrl('instagram'), code });
    const short = await meta('https://api.instagram.com/oauth/access_token', { method: 'POST', body: form });
    const long = await meta(`https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(c.secrets.appSecret)}&access_token=${encodeURIComponent(short.access_token)}`);
    await saveSecrets(id, { accessToken: long.access_token });
    await savePublic(id, { mode: 'instagram', oauthState: null, tokenExpiresAt: new Date(Date.now() + Number(long.expires_in ?? 5184000) * 1000).toISOString(), grantedPermissions: short.permissions ?? null });
  } else {
    const tenant = c.publicConfig.tenant || 'common';
    const form = new URLSearchParams({ client_id: c.publicConfig.clientId, client_secret: c.secrets.clientSecret, grant_type: 'authorization_code', redirect_uri: oauthCallbackUrl('msgraph'), code, scope: 'offline_access User.Read Files.ReadWrite' });
    const r = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, { method: 'POST', body: form });
    const j: any = await r.json();
    if (!j.refresh_token) throw new UserError(`Microsoft sign-in failed: ${j.error_description ?? j.error ?? r.status}`);
    await saveSecrets(id, { refreshToken: j.refresh_token });
    await savePublic(id, { oauthState: null });
  }
  await logActivity('member', memberId, 'integration.oauth', `${id} account connected`);
  return checkIntegration(id);
}

/** Instagram long-lived tokens last 60 days; refresh when older than 7 days (called from housekeeping). */
export async function refreshInstagramToken() {
  const c = await loadIntegration('instagram');
  if (!c.secrets.accessToken || !c.publicConfig.tokenExpiresAt || c.publicConfig.mode === 'unified') return;
  const left = new Date(c.publicConfig.tokenExpiresAt).getTime() - Date.now();
  if (left > 50 * 86400000) return;
  try {
    const r = await meta(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(c.secrets.accessToken)}`);
    await saveSecrets('instagram', { accessToken: r.access_token });
    await savePublic('instagram', { tokenExpiresAt: new Date(Date.now() + Number(r.expires_in) * 1000).toISOString() });
  } catch (e: any) { if (left < 0) await setStatus('instagram', 'token_expired', `Token expired: ${e.message}`); }
}

export async function graphToken() {
  const c = await loadIntegration('msgraph');
  const tenant = c.publicConfig.tenant || 'common';
  const form = new URLSearchParams({ client_id: c.publicConfig.clientId, client_secret: c.secrets.clientSecret, grant_type: 'refresh_token', refresh_token: c.secrets.refreshToken, scope: 'offline_access User.Read Files.ReadWrite' });
  const r = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, { method: 'POST', body: form, signal: AbortSignal.timeout(20000) });
  const j: any = await r.json();
  if (!j.access_token) throw new Error(`Microsoft token refresh failed: ${j.error_description ?? j.error}`);
  if (j.refresh_token && j.refresh_token !== c.secrets.refreshToken) await saveSecrets('msgraph', { refreshToken: j.refresh_token });
  return j.access_token as string;
}

// ------------------------------------------------------------------ diagnostics & safe tests
export interface Diagnostics { endpoint: 'ok' | 'fail' | 'untested'; auth: 'ok' | 'fail' | 'untested'; permissions: { name: string; ok: boolean | null }[]; webhook: string; lastSuccess: string | null; lastError: string | null; adminAction: string; verified: string | null }
export function diagnostics(c: Loaded): Diagnostics {
  const d = c.publicConfig.diag ?? {};
  const okNow = ['connected', 'connected_unverified', 'verified', 'permission_incomplete', 'rate_limited'].includes(c.status);
  const auth = c.status === 'token_expired' ? 'fail' : okNow ? 'ok' : c.status === 'error' ? 'fail' : 'untested';
  const perms: { name: string; ok: boolean | null }[] =
    c.id === 'instagram' ? ['publish', 'messages', 'insights'].map((k) => ({ name: k, ok: c.publicConfig.capabilities?.[k] ?? null }))
    : c.id === 'whatsapp' ? [{ name: 'whatsapp_business_messaging / management (token works)', ok: okNow ? true : null }, { name: 'app secret for webhook signatures', ok: !!c.secrets.appSecret }]
    : c.id === 'msgraph' ? [{ name: 'User.Read, Files.ReadWrite, offline_access', ok: okNow ? true : null }]
    : [{ name: 'bot token', ok: okNow ? true : c.secrets.botToken ? null : false }];
  const webhook = c.id === 'msgraph' ? 'not used' : c.id === 'telegram' ? (c.publicConfig.webhook?.url ? `registered${c.publicConfig.webhook.lastError ? ` (Telegram reports: ${c.publicConfig.webhook.lastError})` : ''}` : 'not registered') : c.publicConfig.webhookVerifiedAt ? `verified by Meta ${String(c.publicConfig.webhookVerifiedAt).slice(0, 16)}` : 'not verified yet';
  const adminAction =
    c.status === 'not_connected' ? 'Enter the credentials below.'
    : c.status === 'configuration_required' ? c.statusDetail
    : c.status === 'token_expired' ? 'Generate a new token / reconnect the account.'
    : c.status === 'permission_incomplete' ? c.statusDetail
    : c.status === 'rate_limited' ? 'Wait and check again later (the provider is limiting requests).'
    : c.status === 'error' ? 'Read the last error, fix the configuration, then press "Check now".'
    : !c.publicConfig.verifiedAt ? (c.id === 'telegram' ? 'Link your Telegram and press "Run safe test" (or send any message to the bot).' : c.id === 'whatsapp' ? 'Send a WhatsApp message to the business number to prove signed webhooks arrive, or run the safe test.' : 'Press "Run safe test".')
    : 'None.';
  return { endpoint: okNow ? 'ok' : c.status === 'error' ? 'fail' : 'untested', auth, permissions: perms, webhook, lastSuccess: d.lastSuccessAt ? `${String(d.lastSuccessAt).slice(0, 16).replace('T', ' ')} · ${d.lastSuccessOp}` : null, lastError: d.lastErrorAt ? `${String(d.lastErrorAt).slice(0, 16).replace('T', ' ')} · ${d.lastErrorOp}: ${d.lastError}` : null, adminAction, verified: c.publicConfig.verifiedAt ? `${String(c.publicConfig.verifiedAt).slice(0, 16).replace('T', ' ')} · ${c.publicConfig.verifiedBy}` : null };
}

/** A harmless real operation per provider; success marks the integration verified. */
export async function safeTest(id: IntegrationId, memberId: string): Promise<string> {
  const c = await loadIntegration(id);
  try {
    if (id === 'telegram') {
      const { linkOf } = await import('./hub');
      const link = await linkOf(memberId, 'telegram');
      if (!link?.externalId) { await checkIntegration(id); return 'Checked the bot and webhook. Link your own Telegram (code above) to also run a send test.'; }
      const r = await tg(c.secrets.botToken, 'sendMessage', { chat_id: link.externalId, text: '✅ Tes koneksi PKM-PI Virtual Office berhasil (pesan uji, aman diabaikan).' });
      await recordOp(id, 'test message', true); await markVerified(id, `test message accepted by Telegram (message_id ${r.message_id})`);
      return `Telegram accepted the test message (message_id ${r.message_id}). Check your chat.`;
    }
    if (id === 'whatsapp') {
      await checkIntegration(id);
      const { linkOf } = await import('./hub');
      const link = await linkOf(memberId, 'whatsapp');
      const [conv] = link?.externalId ? await db.select().from(schema.conversations).where(eq(schema.conversations.externalThreadId, link.externalId)) : [];
      if (!conv?.lastInboundAt || Date.now() - new Date(conv.lastInboundAt).getTime() > 24 * 3600_000) return 'Read checks done. A send test needs your linked WhatsApp number to have messaged the business number in the last 24 hours (Meta policy) — send "halo" from your phone, then run the test again.';
      const { whatsappSend } = await import('./whatsapp');
      const msgId = await whatsappSend(conv, '✅ Tes koneksi PKM-PI Virtual Office (pesan uji).');
      await recordOp(id, 'test message', true); await markVerified(id, `test message accepted by WhatsApp Cloud API (${msgId})`);
      return `WhatsApp accepted the test message (${msgId}). Delivery status will appear when Meta reports it.`;
    }
    if (id === 'instagram') {
      const r = await meta(`${igHost(c)}/${c.publicConfig.mode === 'unified' ? c.publicConfig.igUserId : 'me'}/media?fields=id,permalink,timestamp&limit=1&access_token=${encodeURIComponent(c.secrets.accessToken)}`);
      await recordOp(id, 'list media', true); await markVerified(id, 'read media list through the Instagram API');
      return `Instagram API answered: ${r.data?.length ? `latest post ${r.data[0].permalink}` : 'no posts yet'}.`;
    }
    const token = await graphToken();
    const r = await meta('https://graph.microsoft.com/v1.0/me/drive/root/children?$top=3&$select=name', { token });
    await recordOp(id, 'list OneDrive root', true); await markVerified(id, 'listed OneDrive files through Microsoft Graph');
    return `OneDrive answered: ${(r.value ?? []).map((x: any) => x.name).join(', ') || 'empty root folder'}.`;
  } catch (e: any) {
    await recordOp(id, 'safe test', false, e.message);
    const st = id === 'telegram' ? (Number(e.code) === 429 ? 'rate_limited' : Number(e.code) === 401 ? 'token_expired' : 'error') : metaStatus(e);
    await setStatus(id, st as IntegrationStatus, String(e.message).slice(0, 400));
    throw new UserError(`Test failed: ${e.message}`);
  }
}
