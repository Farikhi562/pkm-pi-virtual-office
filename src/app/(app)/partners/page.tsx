import { requireMember } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { listPartners, partnerInteractions, PARTNER_STATUSES } from '@/lib/services/domains';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { addInteractionAction, addPartnerAction, updatePartnerAction } from '../actions';
import { fmtDate, todayISO } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function PartnersPage() {
  const me = await requireMember();
  const partners = await listPartners();
  const inter = Object.fromEntries(await Promise.all(partners.map(async (p) => [p.id, await partnerInteractions(p.id)] as const)));
  const w = can(me, 'partner.write');
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Mitra" subtitle="Identitas mitra, kontak, riwayat interaksi, dan jadwal tindak lanjut. Pesan dikirim oleh manusia, bukan oleh aplikasi." />
      <PageIntro module="partners" />
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="space-y-3">
          {partners.length === 0 && <Empty title="Belum ada mitra tercatat" action={w ? <a href="#mitra-baru" className="btn text-xs">Tambah mitra pertama</a> : undefined}>{w ? 'Isi formulir “Tambah mitra” di samping untuk mencatat mitra pertama.' : 'Belum ada mitra yang dicatat. Minta Chantika atau ketua tim menambahkannya.'}</Empty>}
          {partners.map((p) => (
            <Card key={p.id} title={<span>{p.name} <span className="text-white/45">· {p.ownerName || 'owner unknown'}</span></span>} actions={<Badge>{p.status}</Badge>}>
              <div className="grid gap-3 text-sm md:grid-cols-2">
                <div><div className="label">Contact</div>{p.contact || '—'}<div className="label mt-2">Address</div>{p.address || '—'}<div className="label mt-2">Next follow-up</div>{fmtDate(p.nextFollowUp)}</div>
                <div><div className="label">Business profile</div><div className="whitespace-pre-wrap text-white/75">{p.businessProfile || '—'}</div><div className="label mt-2">Notes</div><div className="whitespace-pre-wrap text-white/75">{p.notes || '—'}</div></div>
              </div>
              <div className="mt-3"><div className="label">Interaction history</div>
                {inter[p.id].length ? inter[p.id].map((i) => <div key={i.id} className="mb-1 text-sm"><span className="text-xs text-white/45">{fmtDate(i.date)} · {i.channel} · {i.by}</span> {i.isDraft && <Badge tone="amber">draft — not sent</Badge>}<div className="whitespace-pre-wrap text-white/75">{i.summary}</div></div>) : <p className="text-xs text-white/40">None yet.</p>}
              </div>
              {w && <details className="mt-3"><summary className="cursor-pointer text-xs text-sky-300">Update / log interaction</summary>
                <ActionForm action={updatePartnerAction} className="mt-2 grid grid-cols-2 gap-2" resetOnSuccess={false}>
                  <input type="hidden" name="id" value={p.id} />
                  <select className="input" name="status" defaultValue={p.status}>{PARTNER_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
                  <input className="input" type="date" name="nextFollowUp" defaultValue={p.nextFollowUp ?? ''} />
                  <input className="input col-span-2" name="contact" defaultValue={p.contact} placeholder="Contact" />
                  <textarea className="input col-span-2" name="businessProfile" defaultValue={p.businessProfile} rows={2} placeholder="Business profile" />
                  <textarea className="input col-span-2" name="notes" defaultValue={p.notes} rows={2} placeholder="Notes" />
                  <Submit className="col-span-2">Save partner</Submit>
                </ActionForm>
                <ActionForm action={addInteractionAction} className="mt-2 grid grid-cols-3 gap-2">
                  <input type="hidden" name="partnerId" value={p.id} />
                  <input className="input" type="date" name="date" defaultValue={todayISO()} />
                  <select className="input" name="channel"><option>whatsapp</option><option>instagram</option><option>visit</option><option>call</option><option>email</option><option>note</option></select>
                  <input className="input" name="summary" placeholder="What happened" required />
                  <Submit className="col-span-3">Log interaction</Submit>
                </ActionForm>
              </details>}
            </Card>
          ))}
        </div>
        {w ? <Card title="Tambah mitra" className="scroll-mt-24">
          <div id="mitra-baru" className="scroll-mt-24" />
          <ActionForm action={addPartnerAction} className="space-y-2">
            <Field label="Business name"><input className="input" name="name" required /></Field>
            <Field label="Owner"><input className="input" name="ownerName" /></Field>
            <Field label="Contact"><input className="input" name="contact" placeholder="WA / IG / email" /></Field>
            <Field label="Address"><input className="input" name="address" /></Field>
            <Field label="Business profile"><textarea className="input" name="businessProfile" rows={3} /></Field>
            <div className="grid grid-cols-2 gap-2"><Field label="Status"><select className="input" name="status">{PARTNER_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></Field><Field label="Follow-up"><input className="input" type="date" name="nextFollowUp" /></Field></div>
            <Submit className="w-full">Add partner</Submit>
          </ActionForm>
        </Card> : <Card><p className="text-sm text-white/50">Partner records are managed by Operations and the team leader.</p></Card>}
      </div>
    </div>
  );
}
