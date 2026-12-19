import { desc } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { canDecide } from '@/lib/rbac';
import { ActionForm } from '@/components/ActionForm';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { decideApprovalAction } from '../actions';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function ApprovalsPage() {
  const me = await requireMember();
  const rows = await db.select().from(schema.approvals).orderBy(desc(schema.approvals.id)).limit(100);
  const pending = rows.filter((r) => r.status === 'pending');
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Approvals" subtitle="AI agents cannot change financial records, task status or send anything without a human decision." />
      <Card title={`Pending (${pending.length})`}>
        {pending.length ? pending.map((a) => (
          <div key={a.id} className="mb-3 rounded-xl border border-amber-400/20 bg-amber-500/5 p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-mono text-xs text-white/45">#{a.id}</span><Badge tone="amber">{a.domain}</Badge><span className="flex-1">{a.summary}</span><span className="text-xs text-white/45">{a.requestedBy} · {fmtDateTime(a.createdAt)}</span></div>
            <pre className="mt-2 overflow-x-auto rounded bg-black/30 p-2 text-[11px] text-white/60">{JSON.stringify(a.payload, null, 2)}</pre>
            {canDecide(me, a.domain) ? <div className="mt-2 flex gap-2">
              <ActionForm action={decideApprovalAction} confirm={`Approve #${a.id}? The action will be executed.`}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="decision" value="approve" /><button className="btn">Approve</button></ActionForm>
              <ActionForm action={decideApprovalAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="decision" value="reject" /><button className="btn-ghost">Reject</button></ActionForm>
            </div> : <p className="mt-2 text-xs text-white/45">Needs a member with {a.domain} approval rights.</p>}
          </div>
        )) : <Empty>Nothing waiting for approval.</Empty>}
      </Card>
      <Card title="History" className="mt-4">
        {rows.filter((r) => r.status !== 'pending').map((a) => <div key={a.id} className="flex flex-wrap gap-2 border-b border-white/5 py-1.5 text-sm"><span className="font-mono text-xs text-white/45">#{a.id}</span><Badge>{a.status}</Badge><span className="flex-1">{a.summary}</span><span className="text-xs text-white/45">{a.decidedBy} · {fmtDateTime(a.decidedAt)}</span>{a.resultNote && <div className="w-full text-xs text-white/55">{a.resultNote}</div>}</div>)}
      </Card>
    </div>
  );
}
