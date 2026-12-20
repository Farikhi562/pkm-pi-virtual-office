import Link from 'next/link';
import { inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { canUseAgent } from '@/lib/rbac';
import { execCode, listExecutions } from '@/lib/exec/engine';
import { toolsFor } from '@/lib/exec/tools';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { assignWorkAction } from '../actions3';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
const TONE: Record<string, string> = { QUEUED: 'amber', PLANNING: 'violet', EXECUTING: 'blue', WAITING_APPROVAL: 'amber', WAITING_INPUT: 'amber', BLOCKED: 'red', VERIFYING: 'violet', COMPLETED: 'green', FAILED: 'red', CANCELLED: 'gray' };
const EXAMPLES = [
  ['coordinator', 'Review proposal kita dengan panduan PKM-PI aktif, identifikasi bukti yang belum ada, dan siapkan sheet Excel pelacakan.'],
  ['product', 'Analisis panduan PKM-PI untuk BAB 1, bandingkan dengan proposal kita, dan buat dokumen analisis kesenjangan.'],
  ['finance', 'Siapkan analisis keuangan PKM-PI dari catatan Excel yang diunggah dan RAB saat ini.'],
  ['coordinator', 'Siapkan tinjauan operasional lengkap untuk minggu ini dari semua divisi.'],
];

export default async function ExecutionsPage() {
  const me = await requireMember();
  const actor = { id: me.id, role: me.role, division: me.division };
  const [rows, agents] = await Promise.all([listExecutions(80), db.select().from(schema.agents)]);
  const ids = rows.map((r) => r.id);
  const steps = ids.length ? await db.select({ executionId: schema.executionSteps.executionId, status: schema.executionSteps.status }).from(schema.executionSteps).where(inArray(schema.executionSteps.executionId, ids)) : [];
  const files = ids.length ? await db.select({ executionId: schema.artifacts.executionId }).from(schema.artifacts).where(inArray(schema.artifacts.executionId, ids)) : [];
  const usable = agents.filter((a) => canUseAgent(actor, a.id));
  const active = (id: string) => rows.filter((r) => r.agentId === id && !['COMPLETED', 'FAILED', 'CANCELLED'].includes(r.status)).length;
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Agent Execution Center" subtitle="Give an AI employee a real assignment. It plans, uses its allowed tools, saves files, verifies them and reports what was actually done — or pauses to ask you." />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-5">
        {agents.map((a) => <div key={a.id} className="card py-3"><div className="text-sm font-medium">{a.name}</div><div className="text-xs text-white/45">{a.role}</div><div className="mt-1 text-xs"><Badge tone={active(a.id) ? 'blue' : 'gray'}>{`${active(a.id)} in queue`}</Badge> <span className="text-white/35">{toolsFor(a.id).length} tools</span></div></div>)}
      </div>
      <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
        <Card title="Assign work">
          <ActionForm action={assignWorkAction} className="space-y-2" resetOnSuccess={false}>
            <Field label="AI employee"><select className="input" name="agentId" defaultValue="coordinator">{usable.map((a) => <option key={a.id} value={a.id}>{a.name} — {a.role}</option>)}</select></Field>
            <Field label="Instruction"><textarea className="input" name="instruction" rows={5} required placeholder="Describe the deliverable you need…" /></Field>
            <Submit>Start</Submit>
          </ActionForm>
          <div className="mt-3 space-y-1 text-xs text-white/50"><div className="font-medium text-white/60">Examples</div>{EXAMPLES.map(([a, t], i) => <div key={i} className="rounded bg-white/[0.03] p-2"><span className="text-white/35">{a}:</span> {t}</div>)}</div>
          <p className="mt-3 text-[11px] text-white/35">Agents only use allowlisted tools. Calculations are done by the application, not the AI. Financial records, external messages and publishing always wait for approval.</p>
        </Card>
        <Card title="Executions">
          {rows.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>ID</th><th>Agent</th><th>Instruction</th><th>Status</th><th>Steps</th><th>Files</th><th>Via</th><th>Created</th></tr></thead>
            <tbody>{rows.map((r) => { const st = steps.filter((s) => s.executionId === r.id); return (
              <tr key={r.id}><td className="font-mono text-xs"><Link className="text-sky-300" href={`/executions/${r.id}`}>{execCode(r.id)}</Link>{r.parentId ? <div className="text-[10px] text-white/35">from {execCode(r.parentId)}</div> : null}</td>
                <td className="text-xs">{agents.find((a) => a.id === r.agentId)?.name}</td>
                <td className="max-w-[420px]"><Link href={`/executions/${r.id}`} className="line-clamp-2 hover:underline">{r.instruction}</Link>{r.waitingFor ? <div className="text-xs text-amber-300">waiting: {r.waitingFor.slice(0, 120)}</div> : null}</td>
                <td><Badge tone={TONE[r.status]}>{r.status}</Badge></td><td className="text-xs">{st.filter((s) => s.status === 'done').length}/{st.length}</td><td className="text-xs">{files.filter((f) => f.executionId === r.id).length}</td><td className="text-xs">{r.channel}</td><td className="text-xs text-white/45">{fmtDateTime(r.createdAt)}</td></tr>); })}</tbody></table></div> : <Empty>No executions yet.</Empty>}
        </Card>
      </div>
    </div>
  );
}
