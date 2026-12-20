import { desc } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { listMeetings, listOpsActivities } from '@/lib/services/domains';
import { listMembers } from '@/lib/services/core';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { addMeetingAction, addOpsActivityAction, meetingNotesAction, opsStatusAction, uploadDocAction } from '../actions';
import { fmtDate, fmtDateTime, todayISO } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function OperationsPage() {
  const me = await requireMember();
  const [meetings, acts, members, agents, docs] = await Promise.all([listMeetings(60), listOpsActivities(), listMembers(), db.select().from(schema.agents), db.select().from(schema.documents).orderBy(desc(schema.documents.id)).limit(30)]);
  const w = can(me, 'ops.write') || can(me, 'project.manage');
  const now = new Date();
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Operasional" subtitle="Jadwal rapat, kegiatan operasional, dan dokumentasi tim. Agen AI yang dicantumkan dalam rapat akan berjalan ke ruang rapat selama rapat berlangsung." />
      <PageIntro module="operations" />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Rapat" className="scroll-mt-24">
          <div id="rapat-baru" className="scroll-mt-24" />
          {meetings.length ? meetings.map((m) => (
            <details key={m.id} className="mb-2 rounded-lg bg-white/[0.03] p-3 text-sm">
              <summary className="flex cursor-pointer flex-wrap items-center gap-2"><span className="font-medium">{m.title}</span>{m.startAt <= now && m.endAt >= now && <Badge tone="violet">in progress</Badge>}{m.endAt < now && <Badge tone="gray">past</Badge>}<span className="ml-auto text-xs text-white/50">{fmtDateTime(m.startAt)} · {m.location}</span></summary>
              <div className="mt-2 text-white/70">{m.topic}</div>
              <div className="mt-1 text-xs text-white/45">Members: {m.memberIds.join(', ') || '—'} · Agents: {m.agentIds.join(', ') || '—'}</div>
              {w && <ActionForm action={meetingNotesAction} className="mt-2" resetOnSuccess={false}><input type="hidden" name="id" value={m.id} /><textarea className="input" name="notes" rows={3} defaultValue={m.notes} placeholder="Meeting notes" /><Submit className="mt-2">Save notes</Submit></ActionForm>}
            </details>
          )) : <Empty title="Belum ada rapat terjadwal" action={w ? <a href="#rapat-baru" className="btn text-xs">Jadwalkan rapat pertama</a> : undefined}>{w ? 'Isi formulir di bawah daftar ini untuk menjadwalkan rapat.' : 'Belum ada rapat yang dijadwalkan. Minta Chantika atau ketua tim menjadwalkan rapat.'}</Empty>}
          {w && <ActionForm action={addMeetingAction} className="mt-4 grid grid-cols-2 gap-2">
            <input className="input col-span-2" name="title" placeholder="Meeting title" required />
            <input className="input col-span-2" name="topic" placeholder="Topic / agenda" />
            <Field label="Start"><input className="input" type="datetime-local" name="start" required /></Field>
            <Field label="End"><input className="input" type="datetime-local" name="end" required /></Field>
            <input className="input col-span-2" name="location" placeholder="Location (Zoom, Meet, kampus…)" />
            <div className="col-span-2 text-xs text-white/60"><div className="label">Team members</div>{members.map((m) => <label key={m.id} className="mr-3 inline-flex items-center gap-1"><input type="checkbox" name="members" value={m.id} />{m.fullName.split(' ')[0]}</label>)}</div>
            <div className="col-span-2 text-xs text-white/60"><div className="label">AI agents attending</div>{agents.map((a) => <label key={a.id} className="mr-3 inline-flex items-center gap-1"><input type="checkbox" name="agents" value={a.id} />{a.name}</label>)}</div>
            <Submit className="col-span-2">Schedule meeting</Submit>
          </ActionForm>}
        </Card>
        <Card title="Kegiatan operasional" className="scroll-mt-24">
          <div id="kegiatan-baru" className="scroll-mt-24" />
          {acts.length ? <table className="tbl"><thead><tr><th>Date</th><th>Activity</th><th>Responsible</th><th>Status</th></tr></thead>
            <tbody>{acts.map((a) => <tr key={a.id}><td>{fmtDate(a.date)}</td><td>{a.title}<div className="text-xs text-white/45">{a.notes}</div></td><td>{members.find((m) => m.id === a.responsibleMemberId)?.fullName.split(' ')[0] ?? '—'}</td>
              <td>{w ? <ActionForm action={opsStatusAction} resetOnSuccess={false}><input type="hidden" name="id" value={a.id} /><select className="input py-1 text-xs" name="status" defaultValue={a.status}><option>planned</option><option>done</option><option>cancelled</option></select><button className="mt-1 text-xs text-sky-300">save</button></ActionForm> : <Badge>{a.status}</Badge>}</td></tr>)}</tbody></table> : <Empty title="Belum ada kegiatan" action={w ? <a href="#kegiatan-baru" className="btn text-xs">Tambah kegiatan pertama</a> : undefined}>{w ? 'Catat kegiatan operasional lewat formulir di bawah.' : 'Belum ada kegiatan operasional yang dicatat.'}</Empty>}
          {w && <ActionForm action={addOpsActivityAction} className="mt-4 grid grid-cols-2 gap-2">
            <input className="input col-span-2" name="title" placeholder="Activity" required />
            <input className="input" type="date" name="date" defaultValue={todayISO()} required />
            <select className="input" name="responsible"><option value="">Responsible</option>{members.map((m) => <option key={m.id} value={m.id}>{m.fullName}</option>)}</select>
            <input className="input col-span-2" name="notes" placeholder="Notes" />
            <Submit className="col-span-2">Add activity</Submit>
          </ActionForm>}
        </Card>
        <Card title="Dokumentasi" className="xl:col-span-2">
          {docs.length ? <table className="tbl"><thead><tr><th>Title</th><th>Division</th><th>File</th><th>By</th><th>Date</th></tr></thead><tbody>{docs.map((d) => <tr key={d.id}><td>{d.title}</td><td>{d.division}</td><td><a className="text-sky-300" href={`/api/files/${d.storedName}`} target="_blank">{d.fileName}</a></td><td>{d.uploadedBy}</td><td>{fmtDate(d.createdAt)}</td></tr>)}</tbody></table> : <Empty title="Belum ada dokumen operasional" action={<a href="#unggah-dokumen" className="btn-ghost text-xs">Unggah dokumen di formulir bawah</a>}>Unggah PDF, PNG, atau JPG (maks 5 MB) lewat formulir di bawah tabel ini.</Empty>}
          <div id="unggah-dokumen" className="scroll-mt-24" />
          <ActionForm action={uploadDocAction} className="mt-3 flex flex-wrap gap-2"><input className="input w-64" name="title" placeholder="Title" required /><input type="hidden" name="division" value={me.division} /><input className="input w-64 text-xs" type="file" name="file" accept="application/pdf,image/png,image/jpeg,image/webp" required /><Submit>Upload (PDF/PNG/JPG, max 5 MB)</Submit></ActionForm>
        </Card>
      </div>
    </div>
  );
}
