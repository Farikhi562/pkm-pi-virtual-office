import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '@/lib/auth';
import { execCode, executionDetail } from '@/lib/exec/engine';
import { artCode } from '@/lib/files';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { execControlAction } from '../../actions3';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
const TONE: Record<string, string> = { QUEUED: 'amber', PLANNING: 'violet', EXECUTING: 'blue', WAITING_APPROVAL: 'amber', WAITING_INPUT: 'amber', BLOCKED: 'red', VERIFYING: 'violet', COMPLETED: 'green', PARTIAL: 'amber', FAILED: 'red', CANCELLED: 'gray',
  pending: 'gray', running: 'blue', done: 'green', failed: 'red', skipped: 'gray', waiting_approval: 'amber', waiting_child: 'violet' };

function Output({ v }: { v: any }) {
  if (!v) return null;
  if (v.markdown) return <div className="prose-report mt-2 max-h-[420px] overflow-y-auto whitespace-pre-wrap rounded bg-black/20 p-3 text-[13px]">{v.markdown}</div>;
  const json = JSON.stringify(v, null, 1);
  return <details className="mt-1"><summary className="cursor-pointer text-xs text-white/40">tool output ({Math.round(json.length / 1024)} kB)</summary><pre className="mt-1 max-h-72 overflow-auto rounded bg-black/30 p-2 text-[11px] text-white/60">{json.slice(0, 20000)}</pre></details>;
}

export default async function ExecutionPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMember();
  const d = await executionDetail(Number((await params).id)).catch(() => null);
  if (!d) notFound();
  const { ex, steps, artifacts, children, approvals } = d;
  const mine = ex.requestedBy === me.id || me.role === 'ADMIN';
  const terminal = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(ex.status);
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title={`${execCode(ex.id)} · ${ex.agentId}`} subtitle={ex.instruction} actions={<Badge tone={TONE[ex.status]}>{ex.status}</Badge>} />
      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {ex.status === 'WAITING_INPUT' && <Card title="The agent needs your input" className="border-amber-400/30">
            <p className="mb-2 text-sm text-amber-200">{ex.waitingFor}</p>
            {mine && <ActionForm action={execControlAction} className="space-y-2"><input type="hidden" name="id" value={ex.id} /><input type="hidden" name="op" value="input" /><textarea className="input" name="text" rows={3} required placeholder="Answer, or say what you uploaded…" /><Submit>Send and continue</Submit></ActionForm>}
          </Card>}
          {ex.finalReport && <Card title="Final report (built from recorded steps)"><pre className="whitespace-pre-wrap text-[13px] text-white/80">{ex.finalReport}</pre></Card>}
          <Card title={`Plan${ex.plan ? ` — ${ex.plan.goal} (${ex.plan.source === 'ai' ? 'AI plan, validated' : ex.plan.source === 'workflow' ? `predefined workflow ${ex.workflowId ?? ''}` : 'deterministic playbook'})` : ''}`}>
            {steps.length ? <ol className="space-y-2">{steps.map((s) => (
              <li key={s.id} className="rounded-lg bg-white/[0.03] p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-mono text-xs text-white/40">{s.idx + 1}. {s.stepKey}</span><span className="font-mono">{s.tool}</span><Badge tone={TONE[s.status]}>{s.status}</Badge>
                  {s.childExecutionId ? <Link className="text-xs text-sky-300" href={`/executions/${s.childExecutionId}`}>{execCode(s.childExecutionId)}</Link> : null}
                  {s.approvalId ? <Link className="text-xs text-amber-300" href="/approvals">approval #{s.approvalId}</Link> : null}
                  {s.errorClass ? <Badge tone="gray">{s.errorClass}</Badge> : null}{(s.attempts ?? 0) > 1 ? <span className="text-[11px] text-white/40">{s.attempts} attempts</span> : null}
                  <span className="ml-auto text-[11px] text-white/35">{s.finishedAt ? fmtDateTime(s.finishedAt) : ''}</span></div>
                <div className="mt-1 text-xs text-white/60">{s.summary}</div>
                {s.error && s.status !== 'done' && <div className="mt-1 text-xs text-rose-300">{s.error}</div>}
                <Output v={s.output} />
              </li>))}</ol> : <p className="text-sm text-white/45">{ex.status === 'QUEUED' || ex.status === 'PLANNING' ? 'Planning…' : 'No steps.'}</p>}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Deliverables">
            {artifacts.length ? <ul className="space-y-2 text-sm">{artifacts.map((a) => <li key={a.id} className="flex items-center gap-2"><a className="text-sky-300 hover:underline" href={`/api/artifacts/${a.id}`}>{artCode(a.id)} {a.fileName}</a><Badge tone={a.verified ? 'green' : 'amber'}>{a.verified ? 'verified' : 'unverified'}</Badge></li>)}</ul> : <p className="text-sm text-white/45">No files yet.</p>}
          </Card>
          <Card title="Details">
            <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-xs"><dt className="text-white/40">Requested by</dt><dd>{ex.requestedBy ?? (ex.parentId ? `${execCode(ex.parentId)}` : 'system')}</dd><dt className="text-white/40">Channel</dt><dd>{ex.channel}</dd>
              <dt className="text-white/40">Created</dt><dd>{fmtDateTime(ex.createdAt)}</dd><dt className="text-white/40">Started</dt><dd>{fmtDateTime(ex.startedAt)}</dd><dt className="text-white/40">Finished</dt><dd>{fmtDateTime(ex.finishedAt)}</dd><dt className="text-white/40">Attempts</dt><dd>{ex.attempts} slice(s)</dd>
              {ex.parentId ? <><dt className="text-white/40">Parent</dt><dd><Link className="text-sky-300" href={`/executions/${ex.parentId}`}>{execCode(ex.parentId)}</Link></dd></> : null}
              {ex.waitingFor ? <><dt className="text-white/40">Waiting for</dt><dd className="text-amber-300">{ex.waitingFor}</dd></> : null}
              {ex.error ? <><dt className="text-white/40">Problem</dt><dd className="text-rose-300">{ex.error}</dd></> : null}</dl>
          </Card>
          {children.length > 0 && <Card title="Delegated to"><ul className="space-y-1 text-sm">{children.map((c) => <li key={c.id}><Link className="text-sky-300" href={`/executions/${c.id}`}>{execCode(c.id)}</Link> {c.agentId} <Badge tone={TONE[c.status]}>{c.status}</Badge></li>)}</ul></Card>}
          {approvals.length > 0 && <Card title="Approvals"><ul className="space-y-1 text-xs">{approvals.map((a) => <li key={a.id}>#{a.id} <Badge>{a.status}</Badge> {a.summary}{a.resultNote ? <div className="text-white/45">{a.resultNote}</div> : null}</li>)}</ul></Card>}
          {mine && !terminal && <ActionForm action={execControlAction} confirm="Cancel this execution?"><input type="hidden" name="id" value={ex.id} /><input type="hidden" name="op" value="cancel" /><button className="btn-danger w-full">Cancel</button></ActionForm>}
          {mine && (['FAILED', 'PARTIAL', 'BLOCKED'].includes(ex.status)) && <ActionForm action={execControlAction}><input type="hidden" name="id" value={ex.id} /><input type="hidden" name="op" value="retry" /><button className="btn-ghost w-full">Retry from checkpoint</button></ActionForm>}
        </div>
      </div>
    </div>
  );
}
