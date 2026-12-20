/**
 * Instagram API (official) — Unified Login (graph.facebook.com, new apps) or Instagram Login (graph.instagram.com, older apps). Publishing: container → status check → media_publish → read back permalink.
 * A post is only marked published after the API returned the media id AND its permalink could be read back.
 * Messages/comments: received by webhook, replies are drafted and sent only after approval, within Meta's 24-hour window.
 */
import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { igHost, isUp, loadIntegration, meta, savePublic, verifyMetaSignature } from './integrations';
import { onExternalInbound, recordMessage, upsertConversation, type Conversation } from './hub';
import { appSecret, appUrl } from '@/lib/runtime';
import { createApproval, UserError } from '@/lib/services/core';
import { logActivity } from '@/lib/audit';
import type { Actor } from '@/lib/rbac';

// ---------------- signed, expiring public URL for one image (Instagram must download it) ----------------
export function signedMediaUrl(artifactId: number, ttlSec = 3600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = createHmac('sha256', appSecret()).update(`${artifactId}.${exp}`).digest('base64url').slice(0, 32);
  return `${appUrl()}/api/media/${artifactId}.${exp}.${sig}`;
}
export function verifyMediaToken(token: string) {
  const [id, exp, sig] = token.split('.');
  if (!id || !exp || !sig || Number(exp) < Date.now() / 1000) return null;
  const good = createHmac('sha256', appSecret()).update(`${id}.${exp}`).digest('base64url').slice(0, 32);
  return good === sig ? Number(id) : null;
}

export async function instagramVerify(mode: string | null, token: string | null, challenge: string | null) {
  const c = await loadIntegration('instagram');
  if (mode === 'subscribe' && token && token === c.publicConfig.webhookVerifyToken && challenge) { await savePublic('instagram', { webhookVerifiedAt: new Date().toISOString() }); return challenge; }
  return null;
}
export async function instagramSignatureOk(raw: string, header: string | null) { const c = await loadIntegration('instagram'); return verifyMetaSignature(raw, header, c.secrets.appSecret); }

// ---------------- publishing ----------------
export async function requestPublish(actor: Actor, contentId: number) {
  const [c] = await db.select().from(schema.socialContents).where(eq(schema.socialContents.id, contentId));
  if (!c) throw new UserError('Content not found.');
  if (c.platform !== 'instagram') throw new UserError('Only Instagram posts can be published through the API here.');
  if (!c.mediaArtifactId) throw new UserError('Attach an image (JPEG) first — the Instagram API cannot publish a caption without media.');
  if (c.publishedUrl) throw new UserError('Already published.');
  const [img] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, c.mediaArtifactId));
  if (!img || img.kind !== 'jpg') throw new UserError('The Instagram API accepts JPEG images for feed posts. Attach a .jpg file.');
  const integ = await loadIntegration('instagram');
  if (!isUp(integ.status) || !integ.publicConfig.capabilities?.publish) throw new UserError('Instagram is not connected with publishing permission. Check the Integrations page.');
  const ap = await createApproval({ agentId: 'operations', jobId: null, requestedBy: `member:${actor.id}`, domain: 'social', actionType: 'ig_publish', summary: `Publish to Instagram @${integ.publicConfig.username}: "${c.title}" — ${c.caption.slice(0, 120)}`, payload: { contentId } });
  await db.update(schema.socialContents).set({ status: 'review' }).where(eq(schema.socialContents.id, contentId));
  await logActivity('member', actor.id, 'social.publish_request', `#${contentId} → approval #${ap.id}`);
  return ap;
}

export async function publishApproved(contentId: number, decidedBy: string) {
  const [c] = await db.select().from(schema.socialContents).where(eq(schema.socialContents.id, contentId));
  if (!c) throw new Error('Content not found.');
  if (c.publishedUrl) return `Already published: ${c.publishedUrl}`;
  const integ = await loadIntegration('instagram');
  const token = integ.secrets.accessToken; const user = integ.publicConfig.igUserId; const IG_GRAPH = igHost(integ);
  if (!token || !user) throw new Error('Instagram is not connected.');
  const q = (o: Record<string, string>) => new URLSearchParams({ ...o, access_token: token });
  const container = c.externalMediaId?.startsWith('container:') ? c.externalMediaId.slice(10) : (await meta(`${IG_GRAPH}/${user}/media`, { method: 'POST', body: q({ image_url: signedMediaUrl(c.mediaArtifactId!, 1800), caption: c.caption }) })).id;
  await db.update(schema.socialContents).set({ externalMediaId: `container:${container}` }).where(eq(schema.socialContents.id, contentId));
  for (let i = 0; i < 10; i++) {
    const st = await meta(`${IG_GRAPH}/${container}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
    if (st.status_code === 'FINISHED') break;
    if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') throw new Error(`Instagram could not process the media: ${st.status ?? st.status_code}`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  const pub = await meta(`${IG_GRAPH}/${user}/media_publish`, { method: 'POST', body: q({ creation_id: container }) });
  const info = await meta(`${IG_GRAPH}/${pub.id}?fields=permalink,timestamp&access_token=${encodeURIComponent(token)}`);
  if (!info.permalink) throw new Error('Instagram returned a media id but no permalink; not marking as published.');
  await db.update(schema.socialContents).set({ status: 'published', publishedUrl: info.permalink, externalMediaId: pub.id, publishedAt: new Date(info.timestamp ?? Date.now()), approvedBy: decidedBy }).where(eq(schema.socialContents.id, contentId));
  await logActivity('member', decidedBy, 'social.published', `#${contentId} ${info.permalink}`);
  return `Published and verified: ${info.permalink}`;
}

export async function fetchInsights() {
  const integ = await loadIntegration('instagram');
  const token = integ.secrets.accessToken; const user = integ.publicConfig.igUserId; const IG_GRAPH = igHost(integ);
  if (!token || !user) throw new UserError('Instagram is not connected.');
  const r = await meta(`${IG_GRAPH}/${user}/insights?metric=reach,accounts_engaged,total_interactions,profile_views&period=day&metric_type=total_value&access_token=${encodeURIComponent(token)}`);
  const acc = await meta(`${IG_GRAPH}/${user}?fields=followers_count,media_count&access_token=${encodeURIComponent(token)}`);
  const insights = { at: new Date().toISOString(), followers: acc.followers_count, media: acc.media_count, metrics: (r.data ?? []).map((m: any) => ({ name: m.name, value: m.total_value?.value ?? null })) };
  await savePublic('instagram', { lastInsights: insights });
  return insights;
}

// ---------------- messages & comments ----------------
export async function handleInstagramPayload(body: any) {
  const integ = await loadIntegration('instagram');
  for (const entry of body.entry ?? []) {
    for (const ev of entry.messaging ?? []) {
      if (!ev.message || ev.message.is_echo || String(ev.sender?.id) === String(integ.publicConfig.igUserId)) continue;
      const sender = String(ev.sender.id);
      const conv = await upsertConversation('instagram', `dm:${sender}`, { externalId: sender });
      const saved = await recordMessage({ conversationId: conv.id, direction: 'in', body: ev.message.text ?? '[attachment]', status: 'received', externalId: `ig:${ev.message.mid}`, author: 'contact' });
      if (saved) await onExternalInbound(conv, ev.message.text ?? '');
    }
    for (const ch of entry.changes ?? []) {
      if (ch.field !== 'comments') continue;
      const v = ch.value;
      const conv = await upsertConversation('instagram', `comment:${v.id}`, { name: v.from?.username ?? '', externalId: v.id });
      await db.update(schema.conversations).set({ topic: `comment on media ${v.media?.id ?? ''}` }).where(eq(schema.conversations.id, conv.id));
      await recordMessage({ conversationId: conv.id, direction: 'in', body: v.text ?? '', status: 'received', externalId: `igc:${v.id}`, author: 'contact' });
    }
  }
}

export async function instagramSendDm(conv: Conversation, text: string) {
  const integ = await loadIntegration('instagram');
  const token = integ.secrets.accessToken; const user = integ.publicConfig.igUserId; const IG_GRAPH = igHost(integ);
  if (!token || !user) throw new Error('Instagram is not connected.');
  if (conv.externalThreadId.startsWith('comment:')) {
    const r = await meta(`${IG_GRAPH}/${conv.externalThreadId.slice(8)}/replies`, { method: 'POST', body: new URLSearchParams({ message: text, access_token: token }) });
    return `igc:${r.id}`;
  }
  if (!conv.lastInboundAt || Date.now() - new Date(conv.lastInboundAt).getTime() > 24 * 3600_000) throw new Error('Outside Instagram\'s 24-hour messaging window — reply manually in the Instagram app.');
  const r = await meta(`${IG_GRAPH}/${user}/messages`, { method: 'POST', token, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recipient: { id: conv.contactExternalId }, message: { text } }) });
  return `ig:${r.message_id}`;
}
