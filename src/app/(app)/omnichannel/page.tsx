import Link from 'next/link';
import { asc, desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { listMembers } from '@/lib/services/core';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { conversationOpAction, sendMessageAction } from '../actions3';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
const MSG_TONE: Record<string, string> = { received: 'gray', draft: 'blue', pending_approval: 'amber', sending: 'violet', sent: 'green', delivered: 'green', read: 'green', failed: 'red' };

export default async function Omnichannel({ searchParams }: { searchParams: Promise<{ c?: string; channel?: string; status?: string }> }) {
  await requireMember();
  const sp = await searchParams;
  let convs = await db.select().from(schema.conversations).orderBy(desc(schema.conversations.lastMessageAt)).limit(200);
  if (sp.channel) convs = convs.filter((c) => c.channel === sp.channel);
  if (sp.status) convs = convs.filter((c) => c.status === sp.status);
  const sel = convs.find((c) => String(c.id) === sp.c) ?? convs[0];
  const msgs = sel ? await db.select().from(schema.messages).where(eq(schema.messages.conversationId, sel.id)).orderBy(asc(schema.messages.id)).limit(300) : [];
  const members = await listMembers();
  const draft = [...msgs].reverse().find((m) => m.status === 'draft' && m.direction === 'out');
  const q = (o: Record<string, string | undefined>) => '?' + new URLSearchParams(Object.entries({ channel: sp.channel, status: sp.status, ...o }).filter(([, v]) => v) as any).toString();
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Pesan Masuk" subtitle="Percakapan Telegram, WhatsApp, dan Instagram dalam satu tempat. Anggota tim dikenali lewat tautan terverifikasi; pesan ke kontak luar hanya dikirim setelah persetujuan, melalui API resmi." />
      <PageIntro module="omnichannel" />
      <div className="mb-3 flex flex-wrap gap-1 text-xs">{['', 'telegram', 'whatsapp', 'instagram'].map((ch) => <Link key={ch} href={q({ channel: ch || undefined, c: undefined })} className={`rounded px-2 py-1 ${(sp.channel ?? '') === ch ? 'bg-brand-500/40' : 'bg-white/5'}`}>{ch || 'All channels'}</Link>)}
        {['', 'open', 'waiting_reply', 'closed'].map((st) => <Link key={'s' + st} href={q({ status: st || undefined, c: undefined })} className={`rounded px-2 py-1 ${(sp.status ?? '') === st ? 'bg-white/20' : 'bg-white/5'}`}>{st || 'any status'}</Link>)}</div>
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <Card title={`Percakapan (${convs.length})`}>
          {convs.length ? <ul className="max-h-[70vh] space-y-1 overflow-y-auto">{convs.map((c) => <li key={c.id}><Link href={q({ c: String(c.id) })} className={`block rounded-lg p-2 text-sm ${sel?.id === c.id ? 'bg-white/10' : 'hover:bg-white/5'}`}>
            <div className="flex items-center gap-2"><Badge tone={c.channel === 'telegram' ? 'blue' : c.channel === 'whatsapp' ? 'green' : 'violet'}>{c.channel}</Badge><span className="truncate">{c.memberId ? `👤 ${c.memberId}` : c.contactName || c.contactExternalId}</span></div>
            <div className="mt-0.5 flex gap-2 text-[11px] text-white/40"><span>{c.topic || (c.memberId ? 'team member' : 'contact')}</span><span>{c.status}</span><span className="ml-auto">{fmtDateTime(c.lastMessageAt)}</span></div></Link></li>)}</ul> : <Empty title="Belum ada percakapan" action={<Link href="/integrations" className="btn text-xs">Buka Koneksi Aplikasi</Link>}>Hubungkan Telegram, WhatsApp, atau Instagram di menu Koneksi Aplikasi agar percakapan masuk ke sini.</Empty>}
        </Card>
        {sel ? <Card title={<span>{sel.memberId ? `Team member ${sel.memberId}` : sel.contactName || sel.contactExternalId} · {sel.channel} <span className="text-white/40">#{sel.id}</span></span>}>
          <ActionForm action={conversationOpAction} className="mb-3 flex flex-wrap items-end gap-2 text-xs" resetOnSuccess={false}>
            <input type="hidden" name="conversationId" value={sel.id} /><input type="hidden" name="op" value="assign" />
            <label>Agent<select className="input py-1" name="agent" defaultValue={sel.assignedAgent ?? ''}><option value="">—</option>{['operations', 'coordinator', 'product', 'finance', 'technical'].map((a) => <option key={a}>{a}</option>)}</select></label>
            <label>Owner<select className="input py-1" name="owner" defaultValue={sel.ownerMemberId ?? ''}><option value="">—</option>{members.map((m) => <option key={m.id} value={m.id}>{m.fullName.split(' ')[0]}</option>)}</select></label>
            <label>Status<select className="input py-1" name="status" defaultValue={sel.status}><option>open</option><option>waiting_reply</option><option>closed</option></select></label>
            <button className="btn-ghost py-1">Save</button>
          </ActionForm>
          <div className="max-h-[52vh] space-y-2 overflow-y-auto rounded-lg bg-black/20 p-3">
            {msgs.map((m) => <div key={m.id} className={`max-w-[85%] rounded-lg p-2 text-sm ${m.direction === 'in' ? 'bg-white/[0.06]' : 'ml-auto bg-brand-500/15'}`}>
              <div className="whitespace-pre-wrap">{m.body}</div>
              {m.attachments.length > 0 && <div className="mt-1 text-xs">{m.attachments.map((a, i) => a.artifactId ? <a key={i} className="mr-2 text-sky-300" href={`/api/artifacts/${a.artifactId}`}>📎 {a.name}</a> : <span key={i}>📎 {a.name}</span>)}</div>}
              <div className="mt-1 flex flex-wrap gap-2 text-[10px] text-white/40"><span>{m.author}</span><Badge tone={MSG_TONE[m.status]}>{m.status}</Badge>{m.approvalId ? <Link href="/approvals" className="text-amber-300">approval #{m.approvalId}</Link> : null}{m.executionId ? <Link href={`/executions/${m.executionId}`} className="text-sky-300">EXEC-{m.executionId}</Link> : null}<span>{fmtDateTime(m.createdAt)}</span>{m.error && <span className="text-rose-300">{m.error}</span>}</div>
            </div>)}
          </div>
          <ActionForm action={sendMessageAction} className="mt-3 space-y-2" resetOnSuccess>
            <input type="hidden" name="conversationId" value={sel.id} />{draft && <input type="hidden" name="draftId" value={draft.id} />}
            <textarea className="input" name="body" rows={3} defaultValue={draft?.body ?? ''} placeholder="Write a reply…" required />
            <div className="flex flex-wrap gap-2"><Submit>{sel.memberId ? 'Kirim' : 'Minta persetujuan untuk mengirim'}</Submit></div>
            {!sel.memberId && <p className="text-[11px] leading-relaxed text-white/40">Pesan ke kontak luar tidak langsung terkirim. Permintaan masuk ke halaman Persetujuan terlebih dahulu.</p>}
          </ActionForm>
          <div className="mt-2 flex flex-wrap gap-2">
            {!sel.memberId && <ActionForm action={conversationOpAction}><input type="hidden" name="conversationId" value={sel.id} /><input type="hidden" name="op" value="draft" /><button className="btn-ghost">Minta Raka membuat draf</button></ActionForm>}
            <ActionForm action={conversationOpAction}><input type="hidden" name="conversationId" value={sel.id} /><input type="hidden" name="op" value="task" /><button className="btn-ghost">Buat tugas tindak lanjut</button></ActionForm>
          </div>
          {sel.channel === 'whatsapp' && !sel.memberId && <p className="mt-2 text-[11px] text-white/35">WhatsApp free-form replies are possible within 24 hours of the contact&apos;s last message; after that Meta requires an approved template (may be charged). Contacts who send STOP are not messaged again.</p>}
        </Card> : <Card><Empty title="Pilih percakapan">Pilih salah satu percakapan di panel kiri untuk membaca pesan dan membalas.</Empty></Card>}
      </div>
    </div>
  );
}
