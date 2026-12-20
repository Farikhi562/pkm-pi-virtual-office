import Link from 'next/link';
import { desc, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { canUseAgent } from '@/lib/rbac';
import { execCode, listExecutions } from '@/lib/exec/engine';
import { toolsFor } from '@/lib/exec/tools';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { assignWorkAction, startWorkflowAction } from '../actions3';
import { WORKFLOWS } from '@/lib/exec/workflows';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
const TONE: Record<string, string> = { QUEUED: 'amber', PLANNING: 'violet', EXECUTING: 'blue', WAITING_APPROVAL: 'amber', WAITING_INPUT: 'amber', BLOCKED: 'red', VERIFYING: 'violet', COMPLETED: 'green', PARTIAL: 'amber', FAILED: 'red', CANCELLED: 'gray' };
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
  const sheets = await db.select({ id: schema.artifacts.id, fileName: schema.artifacts.fileName }).from(schema.artifacts).where(inArray(schema.artifacts.kind, ['xlsx', 'csv', 'xls'])).orderBy(desc(schema.artifacts.id)).limit(15);
  const MEMBER: Record<string, string> = { fauzan: 'Fauzan · Project Manager', chantika: 'Chantika · Operations', dian: 'Dian · Finance', fawwaz: 'Fawwaz · Technical' };
  const active = (id: string) => rows.filter((r) => r.agentId === id && !['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(r.status)).length;
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Agent Execution Center" subtitle="Give an AI employee a real assignment. It plans, uses its allowed tools, saves files, verifies them and reports what was actually done — or pauses to ask you." />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-5">
        {agents.map((a) => <div key={a.id} className="card py-3"><div className="text-sm font-medium">{a.name}</div><div className="text-xs text-white/45">{a.role}</div><div className="mt-1 text-xs"><Badge tone={active(a.id) ? 'blue' : 'gray'}>{`${active(a.id)} in queue`}</Badge> <span className="text-white/35">{toolsFor(a.id).length} tools</span></div></div>)}
      </div>
      <Card title="Division workflows" className="mb-4">
        <p className="mb-3 text-xs text-white/45">Fixed, deterministic plans per division. Each run produces real files that are re-opened and verified; only the report text uses the free AI, from the recorded data. Ledger changes and messages still wait for approval.</p>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{Object.entries(MEMBER).map(([m, label]) => (
          <div key={m} className={`rounded-xl border p-3 ${m === me.id ? 'border-brand-400/40 bg-brand-500/5' : 'border-white/10'}`}><div className="mb-2 text-sm font-medium">{label}</div>
            <div className="space-y-2">{WORKFLOWS.filter((w) => w.member === m).map((w) => (
              <ActionForm key={w.id} action={startWorkflowAction} className="rounded-lg bg-white/[0.03] p-2" resetOnSuccess={false}>
                <input type="hidden" name="workflowId" value={w.id} />
                <div className="text-sm">{w.title}</div><div className="text-[11px] text-white/45">{w.description}</div>
                <div className="mt-1 text-[11px] text-white/35">→ {w.deliverables.join(' · ')}</div>
                {w.needsSpreadsheet && <select className="input mt-1 py-1 text-xs" name="artifactId" defaultValue="">{[<option key="" value="">Latest uploaded spreadsheet</option>, ...sheets.map((x) => <option key={x.id} value={x.id}>ART-{String(x.id).padStart(3, '0')} {x.fileName}</option>)]}</select>}
                {(m === me.id || me.role === 'ADMIN') ? <button className="btn mt-2 w-full py-1 text-xs">Run</button> : <p className="mt-1 text-[11px] text-white/30">{m}&apos;s workflow</p>}
              </ActionForm>))}</div></div>))}</div>
      </Card>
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
