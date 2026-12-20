import { requireMember } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { listDeployments, listIssues, ISSUE_STATUSES } from '@/lib/services/domains';
import { listMembers } from '@/lib/services/core';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { addDeploymentAction, addIssueAction, updateIssueAction } from '../actions';
import { fmtDate, todayISO } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function TechPage() {
  const me = await requireMember();
  const [issues, deps, members] = await Promise.all([listIssues(), listDeployments(), listMembers()]);
  const w = can(me, 'tech.write');
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Teknis" subtitle="Backlog, issue, bug, hasil pengujian, dan riwayat rilis." />
      <PageIntro module="tech" />
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Card title="Backlog & issues">
          {issues.length ? issues.map((i) => (
            <details key={i.id} className="mb-2 rounded-lg bg-white/[0.03] p-3 text-sm">
              <summary className="flex cursor-pointer flex-wrap items-center gap-2"><span className="font-mono text-xs text-white/45">ISS-{String(i.id).padStart(3, '0')}</span><Badge tone={i.type === 'bug' ? 'red' : 'gray'}>{i.type}</Badge><span className="flex-1">{i.title}</span><Badge>{i.priority}</Badge><Badge>{i.status}</Badge><span className="text-xs text-white/45">{members.find((m) => m.id === i.assigneeMemberId)?.fullName.split(' ')[0] ?? ''}</span></summary>
              <div className="mt-2 whitespace-pre-wrap text-white/70">{i.description || '—'}</div>
              {i.testResult && <div className="mt-2 text-xs text-emerald-300">Test: {i.testResult}</div>}
              {w && <ActionForm action={updateIssueAction} className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4" resetOnSuccess={false}><input type="hidden" name="id" value={i.id} />
                <select className="input" name="status" defaultValue={i.status}>{ISSUE_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
                <select className="input" name="priority" defaultValue={i.priority}><option>low</option><option>medium</option><option>high</option><option>critical</option></select>
                <input className="input" name="testResult" placeholder="Test result" defaultValue={i.testResult} /><Submit>Update</Submit></ActionForm>}
            </details>
          )) : <Empty title="Belum ada item teknis" action={w ? <a href="#issue-baru" className="btn text-xs">Catat issue pertama</a> : undefined}>{w ? 'Catat fitur, bug, atau pekerjaan teknis lewat formulir di samping.' : 'Belum ada issue teknis yang dicatat.'}</Empty>}
        </Card>
        <div className="space-y-4">
          {w && <Card title="Issue baru" className="scroll-mt-24"><div id="issue-baru" className="scroll-mt-24" /><ActionForm action={addIssueAction} className="space-y-2">
            <Field label="Title"><input className="input" name="title" required /></Field>
            <div className="grid grid-cols-2 gap-2"><Field label="Type"><select className="input" name="type"><option>feature</option><option>bug</option><option>chore</option><option>doc</option><option>test</option></select></Field>
              <Field label="Priority"><select className="input" name="priority" defaultValue="medium"><option>low</option><option>medium</option><option>high</option><option>critical</option></select></Field></div>
            <Field label="Assignee"><select className="input" name="assignee"><option value="">—</option>{members.map((m) => <option key={m.id} value={m.id}>{m.fullName}</option>)}</select></Field>
            <Field label="Description"><textarea className="input" name="description" rows={3} /></Field>
            <Submit className="w-full">Create</Submit></ActionForm></Card>}
          <Card title="Rilis">
            {deps.length ? deps.map((d) => <div key={d.id} className="mb-1 text-sm"><span className="text-white/45">{fmtDate(d.date)}</span> {d.version} → {d.environment}<div className="text-xs text-white/45">{d.notes}</div></div>) : <Empty title="Belum ada rilis tercatat">Catat rilis lewat formulir di bawah setelah deploy.</Empty>}
            {w && <ActionForm action={addDeploymentAction} className="mt-3 grid grid-cols-2 gap-2"><input className="input" name="version" placeholder="Version" required /><input className="input" name="environment" placeholder="Environment" required /><input className="input" type="date" name="date" defaultValue={todayISO()} /><input className="input" name="notes" placeholder="Notes" /><Submit className="col-span-2">Record</Submit></ActionForm>}
          </Card>
        </div>
      </div>
    </div>
  );
}
