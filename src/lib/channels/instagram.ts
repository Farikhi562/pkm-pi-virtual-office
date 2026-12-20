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
const mediaIdsOf = (c: { mediaArtifactId: number | null; mediaArtifactIds: number[] | null }) => (c.mediaArtifactIds?.length ? c.mediaArtifactIds : c.mediaArtifactId ? [c.mediaArtifactId] : []);
/** What the Instagram API will receive for a content item. Throws a plain-language error when the media does not fit the format. */
async function planMedia(c: typeof schema.socialContents.$inferSelect) {
  const ids = mediaIdsOf(c);
  if (!ids.length) throw new UserError('Attach media first — the Instagram API cannot publish a caption without an image or video.');
  const rows = await Promise.all(ids.map(async (id) => { const [a] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, id)); if (!a) throw new UserError(`ART-${id} no longer exists.`); return a; }));
  const unverified = rows.filter((r) => (r.meta as any)?.aiGenerated && !r.verified);
  if (unverified.length) throw new UserError(`AI-generated media ${unverified.map((r) => `ART-${r.id}`).join(', ')} has not passed verification (media.verify) — it cannot be published.`);
  if (c.format === 'reel') { if (!(rows.length === 1 && rows[0].kind === 'mp4')) throw new UserError('A Reel needs one MP4 video (H.264, 1080x1920).'); return { type: 'REELS' as const, rows }; }
  if (c.format === 'carousel') { if (!(rows.length >= 2 && rows.length <= 10 && rows.every((r) => r.kind === 'jpg'))) throw new UserError('A carousel needs 2–10 JPEG images.'); return { type: 'CAROUSEL' as const, rows }; }
  if (c.format === 'post') { if (!(rows.length === 1 && rows[0].kind === 'jpg')) throw new UserError('The Instagram API accepts JPEG images for feed posts. Attach a .jpg file.'); return { type: 'IMAGE' as const, rows }; }
  throw new UserError(`Format "${c.format}" cannot be published through the API here (post, reel and carousel can).`);
}

export async function requestPublish(actor: Actor, contentId: number) {
  const [c] = await db.select().from(schema.socialContents).where(eq(schema.socialContents.id, contentId));
  if (!c) throw new UserError('Content not found.');
  if (c.platform !== 'instagram') throw new UserError('Only Instagram posts can be published through the API here.');
  if (c.publishedUrl) throw new UserError('Already published.');
  const plan = await planMedia(c);
  const integ = await loadIntegration('instagram');
  if (!isUp(integ.status) || !integ.publicConfig.capabilities?.publish) throw new UserError('Instagram is not connected with publishing permission. Check the Integrations page.');
  const ap = await createApproval({ agentId: 'operations', jobId: null, requestedBy: `member:${actor.id}`, domain: 'social', actionType: 'ig_publish', summary: `Publish to Instagram @${integ.publicConfig.username} (${plan.type === 'REELS' ? 'Reel' : plan.type === 'CAROUSEL' ? `carousel ${plan.rows.length} images` : 'post'}): \"${c.title}\" — ${c.caption.slice(0, 120)}`, payload: { contentId } });
  await db.update(schema.socialContents).set({ status: 'review' }).where(eq(schema.socialContents.id, contentId));
  await logActivity('member', actor.id, 'social.publish_request', `#${contentId} (${plan.type}) → approval #${ap.id}`);
  return ap;
}

/** Polls a media container until Instagram says FINISHED. Videos take longer; a timeout keeps the container id so a retry resumes instead of re-uploading. */
async function waitFinished(host: string, token: string, container: string, video: boolean) {
  const tries = video ? Number(process.env.IG_VIDEO_POLL_TRIES ?? 36) : 10; const ms = video ? Number(process.env.IG_VIDEO_POLL_MS ?? 5000) : Number(process.env.IG_IMAGE_POLL_MS ?? 3000);
  for (let i = 0; i < tries; i++) {
    const st = await meta(`${host}/${container}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
    if (st.status_code === 'FINISHED') return;
    if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') throw new Error(`Instagram could not process the media: ${st.status ?? st.status_code}`);
    await new Promise((r) => setTimeout(r, ms));
  }
  throw new Error(`Instagram is still processing the ${video ? 'video' : 'media'}. Approve again in a minute — the upload is kept and will resume.`);
}

export async function publishApproved(contentId: number, decidedBy: string) {
  const [c] = await db.select().from(schema.socialContents).where(eq(schema.socialContents.id, contentId));
  if (!c) throw new Error('Content not found.');
  if (c.publishedUrl) return `Already published: ${c.publishedUrl}`;
  const integ = await loadIntegration('instagram');
  const token = integ.secrets.accessToken; const user = integ.publicConfig.igUserId; const IG_GRAPH = igHost(integ);
  if (!token || !user) throw new Error('Instagram is not connected.');
  const plan = await planMedia(c);
  const q = (o: Record<string, string>) => new URLSearchParams({ ...o, access_token: token });
  let container: string;
  if (c.externalMediaId?.startsWith('container:')) container = c.externalMediaId.slice(10);
  else {
    if (plan.type === 'IMAGE') container = (await meta(`${IG_GRAPH}/${user}/media`, { method: 'POST', body: q({ image_url: signedMediaUrl(plan.rows[0].id, 1800), caption: c.caption }) })).id;
    else if (plan.type === 'REELS') container = (await meta(`${IG_GRAPH}/${user}/media`, { method: 'POST', body: q({ media_type: 'REELS', video_url: signedMediaUrl(plan.rows[0].id, 3600), caption: c.caption, share_to_feed: 'true' }) })).id;
    else {
      const kids: string[] = [];
      for (const r of plan.rows) {
        const kid = (await meta(`${IG_GRAPH}/${user}/media`, { method: 'POST', body: q({ image_url: signedMediaUrl(r.id, 3600), is_carousel_item: 'true' }) })).id as string;
        await waitFinished(IG_GRAPH, token, kid, false); kids.push(kid);
      }
      container = (await meta(`${IG_GRAPH}/${user}/media`, { method: 'POST', body: q({ media_type: 'CAROUSEL', children: kids.join(','), caption: c.caption }) })).id;
    }
    await db.update(schema.socialContents).set({ externalMediaId: `container:${container}` }).where(eq(schema.socialContents.id, contentId));
  }
  await waitFinished(IG_GRAPH, token, container, plan.type === 'REELS');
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
