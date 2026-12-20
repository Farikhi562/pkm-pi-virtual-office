/** Microsoft Graph (OneDrive / Excel Online). Import copies a workbook into the workspace; export uploads a new file. Nothing syncs silently. */
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { graphToken, meta } from './integrations';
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
  if (!r.ok) throw new Error(`OneDrive upload failed: ${j.error?.message ?? r.status}`);
  const meta0: any = a.meta ?? {};
  const history = [...(meta0.onedrive?.history ?? []), { at: new Date().toISOString(), action: 'export', by: actor.id, itemId: j.id, webUrl: j.webUrl }];
  await db.update(schema.artifacts).set({ meta: { ...meta0, onedrive: { ...(meta0.onedrive ?? {}), history } } }).where(eq(schema.artifacts.id, a.id));
  await logActivity('member', actor.id, 'onedrive.export', `${artCode(a.id)} → ${j.webUrl}`);
  return j.webUrl as string;
}
