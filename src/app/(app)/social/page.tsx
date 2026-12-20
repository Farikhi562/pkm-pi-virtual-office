import { inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { listSocial, SOCIAL_STATUSES } from '@/lib/services/domains';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { addSocialAction, socialStatusAction } from '../actions';
import { socialMediaAction } from '../actions3';
import { fmtDate } from '@/lib/util';

export const dynamic = 'force-dynamic';
const AGENT_NAME: Record<string, string> = { coordinator: 'Lumi', product: 'Nara', operations: 'Raka', finance: 'Sena', technical: 'Bima' };
function creator(by: string | null) {
  const m = /^agent:(\w+):exec:(\d+):/.exec(by ?? '');
  if (m) return `AI draft · ${AGENT_NAME[m[1]] ?? m[1]} · EXEC-${m[2].padStart(3, '0')} — check before use`;
  return by?.replace(/^member:/, '') ?? '';
}
export default async function SocialPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const me = await requireMember();
  const items = await listSocial();
  const idsOf = (c: (typeof items)[number]) => (c.mediaArtifactIds?.length ? c.mediaArtifactIds : c.mediaArtifactId ? [c.mediaArtifactId] : []);
  const allIds = [...new Set(items.flatMap(idsOf))];
  const arts = allIds.length ? await db.select({ id: schema.artifacts.id, kind: schema.artifacts.kind, verified: schema.artifacts.verified, meta: schema.artifacts.meta }).from(schema.artifacts).where(inArray(schema.artifacts.id, allIds)) : [];
  const artOf = new Map(arts.map((a) => [a.id, a]));
  const month = (await searchParams).month ?? new Date().toISOString().slice(0, 7);
  const [y, mo] = month.split('-').map(Number);
  const first = new Date(y, mo - 1, 1); const days = new Date(y, mo, 0).getDate(); const lead = (first.getDay() + 6) % 7;
  const prev = new Date(y, mo - 2, 1).toISOString().slice(0, 7), next = new Date(y, mo, 1).toISOString().slice(0, 7);
  const w = can(me, 'social.write'); const approve = can(me, 'social.approve');
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Social media" subtitle="Ideas → drafts → review → approved → published. Approval is required before publication; this app never posts for you." />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <Card title={`Calendar — ${first.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}`} actions={<div className="flex gap-2 text-xs"><a className="text-sky-300" href={`?month=${prev}`}>← prev</a><a className="text-sky-300" href={`?month=${next}`}>next →</a></div>}>
          <div className="grid grid-cols-7 gap-1 text-xs">
            {['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((d) => <div key={d} className="p-1 text-center text-white/40">{d}</div>)}
            {Array.from({ length: lead }).map((_, i) => <div key={'e' + i} />)}
            {Array.from({ length: days }).map((_, i) => {
              const day = `${month}-${String(i + 1).padStart(2, '0')}`; const list = items.filter((c) => c.scheduledAt === day);
              return <div key={day} className="min-h-[70px] rounded-lg bg-white/[0.03] p-1"><div className="text-white/40">{i + 1}</div>{list.map((c) => <div key={c.id} className="mt-0.5 truncate rounded bg-brand-500/25 px-1 text-[10px]" title={`${c.title} (${c.status})`}>{c.title}</div>)}</div>;
            })}
          </div>
        </Card>
        {w ? <Card title="New content">
          <ActionForm action={addSocialAction} className="space-y-2">
            <Field label="Title"><input className="input" name="title" required /></Field>
            <div className="grid grid-cols-2 gap-2"><Field label="Platform"><select className="input" name="platform"><option>instagram</option><option>tiktok</option><option>youtube</option><option>facebook</option><option>other</option></select></Field>
              <Field label="Format"><select className="input" name="format"><option>post</option><option>reel</option><option>story</option><option>carousel</option><option>video</option></select></Field></div>
            <Field label="Caption"><textarea className="input" name="caption" rows={4} /></Field>
            <div className="grid grid-cols-2 gap-2"><Field label="Status"><select className="input" name="status"><option>idea</option><option>draft</option><option>review</option></select></Field><Field label="Date"><input className="input" type="date" name="scheduledAt" /></Field></div>
            <Submit className="w-full">Add content</Submit>
          </ActionForm>
        </Card> : <Card><p className="text-sm text-white/50">Social content is managed by Operations.</p></Card>}
        <Card title="Content pipeline" className="xl:col-span-2">
          {items.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>#</th><th>Title</th><th>Platform</th><th>Date</th><th>Status</th><th>Caption</th><th>Change status</th></tr></thead>
            <tbody>{items.map((c) => <tr key={c.id}><td>{c.id}</td><td>{c.title}<div className="text-xs text-white/40">{creator(c.createdBy)}</div>
                {idsOf(c).length > 0 && <div className="mt-2 flex max-w-[260px] flex-wrap gap-1">
                  {idsOf(c).map((id) => { const a = artOf.get(id); const src = `/api/artifacts/${id}?inline=1`;
                    return a?.kind === 'mp4'
                      ? <video key={id} src={src} controls preload="metadata" playsInline className="h-44 rounded border border-white/10" />
                      // eslint-disable-next-line @next/next/no-img-element
                      : <a key={id} href={src} target="_blank" rel="noreferrer"><img src={src} alt={`ART-${id}`} loading="lazy" className="h-24 rounded border border-white/10" /></a>; })}
                  <div className="w-full text-[10px] text-white/50">{idsOf(c).map((id) => artOf.get(id)).some((a) => (a?.meta as any)?.aiGenerated) && <Badge>AI-generated</Badge>} {idsOf(c).map((id) => artOf.get(id)).every((a) => a?.verified) ? 'file verified' : 'not verified (manual upload)'}{c.mediaArtifactIds?.length ? ` · carousel ${c.mediaArtifactIds.length}` : ''}</div>
                </div>}</td><td>{c.platform}/{c.format}</td><td>{fmtDate(c.scheduledAt)}</td><td><Badge>{c.status}</Badge>{c.publishedUrl && <a className="ml-1 text-xs text-sky-300" href={c.publishedUrl} target="_blank" rel="noreferrer">link</a>}</td>
              <td className="max-w-[280px] whitespace-pre-wrap text-xs text-white/65">{c.caption}</td>
              <td>{w && <ActionForm action={socialStatusAction} resetOnSuccess={false} className="flex flex-col gap-1"><input type="hidden" name="id" value={c.id} />
                <select className="input py-1 text-xs" name="status" defaultValue={c.status}>{SOCIAL_STATUSES.filter((s) => approve || !['approved', 'published'].includes(s)).map((s) => <option key={s}>{s}</option>)}</select>
                <input className="input py-1 text-xs" name="url" placeholder="Published URL" defaultValue={c.publishedUrl ?? ''} /><button className="text-left text-xs text-sky-300">save</button></ActionForm>}
                {w && c.platform === 'instagram' && !c.publishedUrl && <div className="mt-2 space-y-1 border-t border-white/10 pt-2">
                                    <ActionForm action={socialMediaAction} className="flex flex-col gap-1"><input type="hidden" name="contentId" value={c.id} /><input type="hidden" name="op" value="attach" /><input type="file" name="file" accept=".jpg,.jpeg" className="text-[10px]" required /><button className="text-left text-xs text-sky-300">attach JPEG</button></ActionForm>
                  {c.mediaArtifactId ? <ActionForm action={socialMediaAction}><input type="hidden" name="contentId" value={c.id} /><input type="hidden" name="op" value="publish" /><button className="text-left text-xs text-amber-300">request publish via API</button></ActionForm> : null}
                </div>}</td></tr>)}</tbody></table></div> : <Empty>No content yet.</Empty>}
        </Card>
      </div>
    </div>
  );
}
