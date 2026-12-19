import Link from 'next/link';
import { db, schema } from '@/db';
import { Badge, Card, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';

export const dynamic = 'force-dynamic';
export default async function AgentsPage() {
  const [agents, jobs] = await Promise.all([db.select().from(schema.agents), db.select().from(schema.agentJobs)]);
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="AI employees" subtitle="Five specialised agents. Each runs real LLM calls through the free-only provider manager, one job at a time." />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {agents.map((a) => {
          const j = jobs.filter((x) => x.agentId === a.id); const c = (s: string) => j.filter((x) => x.status === s).length;
          return (
            <Link key={a.id} href={`/agents/${a.id}`} className="card block hover:border-brand-400/50">
              <div className="flex items-center gap-3"><div className="h-10 w-10 rounded-full" style={{ background: a.appearance.outfit }} /><div><div className="font-semibold">{a.name}</div><div className="text-xs text-white/50">{a.role}</div></div><div className="ml-auto"><Badge>{a.status}</Badge></div></div>
              {a.statusDetail && <div className="mt-2 truncate text-xs text-white/60">{a.statusDetail}</div>}
              <div className="mt-3 flex flex-wrap gap-1 text-[11px] text-white/60"><span className="rounded bg-white/5 px-2">queued {c('QUEUED')}</span><span className="rounded bg-white/5 px-2">waiting provider {c('WAITING_PROVIDER')}</span><span className="rounded bg-white/5 px-2">done {c('COMPLETED')}</span><span className="rounded bg-white/5 px-2">failed {c('FAILED')}</span></div>
            </Link>
          );
        })}
      </div>
      <Card title="How agents work" className="mt-4">
        <ul className="list-disc space-y-1 pl-5 text-sm text-white/65">
          <li>A request (terminal, office panel or this page) is stored as a job and queued. The agent only walks to its desk once a free provider is ready.</li>
          <li>The agent receives a compact summary of real project records; financial figures are computed by the app.</li>
          <li>Internal low-risk actions (creating tasks, drafts) run directly. Financial records, task status changes and external messages wait for human approval.</li>
          <li>If every free provider is unavailable the job waits (WAITING_PROVIDER) — no fake answer is ever produced.</li>
        </ul>
      </Card>
    </div>
  );
}
