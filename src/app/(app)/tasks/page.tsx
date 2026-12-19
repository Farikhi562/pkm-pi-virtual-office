import { requireMember } from '@/lib/auth';
import { listMembers, listTasks, TASK_STATUSES, PRIORITIES } from '@/lib/services/core';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { createTaskAction, updateTaskAction } from '../actions';
import { fmtDate, taskCode } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ status?: string; owner?: string; q?: string }> }) {
  const sp = await searchParams;
  const me = await requireMember();
  const [tasks, members] = await Promise.all([listTasks({ status: sp.status || undefined, ownerMemberId: sp.owner === 'me' ? me.id : sp.owner || undefined, q: sp.q || undefined }), listMembers()]);
  const name = (id: string | null) => members.find((m) => m.id === id)?.fullName ?? '—';
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Tasks" subtitle="Shared task list for the team and AI agents." />
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Card>
          <form className="mb-3 flex flex-wrap gap-2">
            <input className="input w-48" name="q" placeholder="Search" defaultValue={sp.q} />
            <select className="input w-40" name="status" defaultValue={sp.status ?? ''}><option value="">All statuses</option>{TASK_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
            <select className="input w-48" name="owner" defaultValue={sp.owner ?? ''}><option value="">Everyone</option><option value="me">My tasks</option>{members.map((m) => <option key={m.id} value={m.id}>{m.fullName}</option>)}</select>
            <button className="btn-ghost">Filter</button>
          </form>
          {tasks.length === 0 ? <Empty>No tasks yet. Create one on the right or with <code>/task create</code>.</Empty> : (
            <div className="space-y-2">
              {tasks.map((t) => (
                <details key={t.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono text-xs text-white/45">{taskCode(t.id)}</span>
                    <span className="flex-1 font-medium">{t.title}</span>
                    <Badge>{t.priority}</Badge><Badge>{t.status}</Badge>
                    <span className={`text-xs ${t.dueDate && t.dueDate < today && t.status !== 'done' ? 'text-rose-300' : 'text-white/50'}`}>{fmtDate(t.dueDate)}</span>
                    <span className="text-xs text-white/50">{name(t.ownerMemberId)}</span>
                  </summary>
                  <div className="mt-3 text-sm text-white/70">{t.description || <span className="text-white/35">No description.</span>}</div>
                  {t.blocker && <div className="mt-2 text-sm text-rose-300">Blocker: {t.blocker}</div>}
                  <div className="mt-1 text-xs text-white/40">Created by {t.createdBy}{t.assigneeAgentId ? ` · AI: ${t.assigneeAgentId}` : ''}</div>
                  <ActionForm action={updateTaskAction} className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-5" resetOnSuccess={false}>
                    <input type="hidden" name="id" value={t.id} />
                    <select className="input" name="status" defaultValue={t.status}>{TASK_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
                    <select className="input" name="priority" defaultValue={t.priority}>{PRIORITIES.map((s) => <option key={s}>{s}</option>)}</select>
                    <input className="input" type="date" name="due" defaultValue={t.dueDate ?? ''} />
                    <input className="input" name="blocker" placeholder="Blocker (if blocked)" defaultValue={t.blocker ?? ''} />
                    <Submit>Update</Submit>
                  </ActionForm>
                </details>
              ))}
            </div>
          )}
        </Card>
        <Card title="New task">
          <ActionForm action={createTaskAction} className="space-y-3">
            <Field label="Title"><input className="input" name="title" required minLength={3} /></Field>
            <Field label="Description"><textarea className="input" name="description" rows={3} /></Field>
            <Field label="Owner"><select className="input" name="owner" defaultValue={me.id}><option value="">Unassigned</option>{members.map((m) => <option key={m.id} value={m.id}>{m.fullName}</option>)}</select></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Priority"><select className="input" name="priority" defaultValue="medium">{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select></Field>
              <Field label="Due date"><input className="input" type="date" name="due" /></Field>
            </div>
            <Submit className="w-full">Create task</Submit>
          </ActionForm>
        </Card>
      </div>
    </div>
  );
}
