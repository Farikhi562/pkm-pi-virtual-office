/**
 * Microsoft Graph (OneDrive / Excel Online). Import copies a workbook into the workspace; export uploads a new file;
 * "sync back" overwrites the original OneDrive item only if it has not changed since import (If-Match eTag) — otherwise
 * it is reported as a conflict and nothing is overwritten. Nothing syncs silently.
 */
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { graphToken, meta, recordOp } from './integrations';
import { UserError } from '@/lib/services/core';
import { artCode, getArtifact, readArtifactBytes, saveArtifact } from '@/lib/files';
import { logActivity } from '@/lib/audit';
import type { Actor } from '@/lib/rbac';

const G = 'https://graph.microsoft.com/v1.0';
export async function listWorkbooks(q = '.xlsx') {
  const token = await graphToken();
  const r = await meta(`${G}/me/drive/root/search(q='${encodeURIComponent(q.replace(/'/g, ''))}')?$select=id,name,size,lastModifiedDateTime,webUrl&$top=40`, { token });
  return (r.value ?? []).filter((x: any) => /\.(xlsx|csv)$/i.test(x.name));
}
export async function importWorkbook(actor: Actor, itemId: string) {
  const token = await graphToken();
  const item = await meta(`${G}/me/drive/items/${encodeURIComponent(itemId)}?$select=id,name,eTag,lastModifiedDateTime,webUrl`, { token });
  const r = await fetch(`${G}/me/drive/items/${encodeURIComponent(itemId)}/content`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`OneDrive download failed (${r.status}).`);
  const a = await saveArtifact(new Uint8Array(await r.arrayBuffer()), { title: item.name, fileName: item.name, source: 'onedrive', createdBy: actor.id, meta: { onedrive: { itemId: item.id, eTag: item.eTag, modified: item.lastModifiedDateTime, webUrl: item.webUrl, importedAt: new Date().toISOString(), history: [{ at: new Date().toISOString(), action: 'import', by: actor.id }] } } });
  await logActivity('member', actor.id, 'onedrive.import', `${item.name} → ${artCode(a.id)} (a copy; later changes in OneDrive are not synced automatically)`);
  return a;
}
export async function exportArtifact(actor: Actor, artifactId: number) {
  const a = await getArtifact(artifactId);
  const token = await graphToken();
  const path = `PKM-PI Virtual Office/${a.fileName.replace(/\.(\w+)$/, `_v${a.version}.$1`)}`;
  const r = await fetch(`${G}/me/drive/root:/${encodeURI(path)}:/content?@microsoft.graph.conflictBehavior=rename`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': a.mimeType }, body: Buffer.from(await readArtifactBytes(a)), signal: AbortSignal.timeout(60000) });
  const j: any = await r.json();
  if (!r.ok) { await recordOp('msgraph', 'export', false, j.error?.message ?? String(r.status)); throw new Error(`OneDrive upload failed: ${j.error?.message ?? r.status}`); }
  await recordOp('msgraph', 'export', true);
  const meta0: any = a.meta ?? {};
  const history = [...(meta0.onedrive?.history ?? []), { at: new Date().toISOString(), action: 'export', by: actor.id, itemId: j.id, webUrl: j.webUrl }];
  await db.update(schema.artifacts).set({ meta: { ...meta0, onedrive: { ...(meta0.onedrive ?? {}), history } } }).where(eq(schema.artifacts.id, a.id));
  await logActivity('member', actor.id, 'onedrive.export', `${artCode(a.id)} → ${j.webUrl}`);
  return j.webUrl as string;
}

/** Which OneDrive item an artifact (or one of its ancestors) came from. */
async function originOf(a: typeof schema.artifacts.$inferSelect) {
  let cur: typeof a | undefined = a;
  for (let i = 0; cur && i < 20; i++) { const od = (cur.meta as any)?.onedrive; if (od?.itemId && od?.eTag) return { root: cur, od }; cur = cur.parentId ? await getArtifact(cur.parentId).catch(() => undefined) : undefined; }
  return null;
}
export async function syncStatus(artifactId: number): Promise<{ state: 'not_from_onedrive' | 'in_sync' | 'changed_in_onedrive' | 'missing' | 'unknown'; detail: string; webUrl?: string }> {
  const a = await getArtifact(artifactId);
  const o = await originOf(a);
  if (!o) return { state: 'not_from_onedrive', detail: 'Not imported from OneDrive.' };
  try {
    const token = await graphToken();
    const item = await meta(`${G}/me/drive/items/${encodeURIComponent(o.od.itemId)}?$select=id,eTag,lastModifiedDateTime,webUrl,lastModifiedBy`, { token });
    const base = o.od.lastSyncedETag ?? o.od.eTag;
    return item.eTag === base ? { state: 'in_sync', detail: `OneDrive file unchanged since ${o.od.lastSyncedAt ? 'last sync' : 'import'}.`, webUrl: item.webUrl }
      : { state: 'changed_in_onedrive', detail: `Changed in OneDrive ${String(item.lastModifiedDateTime).slice(0, 16).replace('T', ' ')}${item.lastModifiedBy?.user?.displayName ? ` by ${item.lastModifiedBy.user.displayName}` : ''}. Syncing back would overwrite those changes, so it is blocked.`, webUrl: item.webUrl };
  } catch (e: any) { return /404|itemNotFound/i.test(e.message) ? { state: 'missing', detail: 'The original OneDrive file was deleted or moved.' } : { state: 'unknown', detail: e.message }; }
}
/** Writes this version back over the original OneDrive item, guarded by If-Match. 412 = conflict → nothing overwritten. */
export async function syncBack(actor: Actor, artifactId: number) {
  const a = await getArtifact(artifactId);
  if (!['xlsx', 'csv'].includes(a.kind)) throw new UserError('Only .xlsx/.csv versions can be synced back.');
  const o = await originOf(a);
  if (!o) throw new UserError('This file was not imported from OneDrive. Use "Export to OneDrive" instead.');
  const base = o.od.lastSyncedETag ?? o.od.eTag;
  const token = await graphToken();
  const r = await fetch(`${G}/me/drive/items/${encodeURIComponent(o.od.itemId)}/content`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': a.mimeType, 'if-match': base }, body: Buffer.from(await readArtifactBytes(a)), signal: AbortSignal.timeout(60000) });
  const j: any = await r.json().catch(() => ({}));
  const rootMeta: any = o.root.meta ?? {};
  const hist = (entry: any) => db.update(schema.artifacts).set({ meta: { ...rootMeta, onedrive: { ...rootMeta.onedrive, ...entry.patch, history: [...(rootMeta.onedrive?.history ?? []), entry.h] } } }).where(eq(schema.artifacts.id, o.root.id));
  if (r.status === 412) {
    await hist({ patch: { conflictAt: new Date().toISOString() }, h: { at: new Date().toISOString(), action: 'sync_conflict', by: actor.id, artifactId: a.id } });
    await recordOp('msgraph', 'sync back', false, 'conflict (412): file changed in OneDrive');
    await logActivity('member', actor.id, 'onedrive.conflict', `${artCode(a.id)}: OneDrive file changed since import — not overwritten`);
    return { ok: false as const, conflict: true, message: 'Conflict: the file was changed in OneDrive after it was imported. Nothing was overwritten. Use "Export to OneDrive" to save this version as a separate copy, or import the newer OneDrive file first.' };
  }
  if (!r.ok) { await recordOp('msgraph', 'sync back', false, j.error?.message ?? String(r.status)); throw new Error(`OneDrive sync failed: ${j.error?.message ?? r.status}`); }
  await hist({ patch: { lastSyncedETag: j.eTag, lastSyncedAt: new Date().toISOString(), lastSyncedArtifact: a.id }, h: { at: new Date().toISOString(), action: 'sync_back', by: actor.id, artifactId: a.id, webUrl: j.webUrl } });
  await recordOp('msgraph', 'sync back', true);
  await logActivity('member', actor.id, 'onedrive.sync', `${artCode(a.id)} → ${j.webUrl} (overwrote unchanged original)`);
  return { ok: true as const, conflict: false, message: `Synced ${artCode(a.id)} back to the original OneDrive file.`, webUrl: j.webUrl as string };
}
