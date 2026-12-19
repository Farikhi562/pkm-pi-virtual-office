import { desc } from 'drizzle-orm';
import { db, schema } from '@/db';
import { Card, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function ActivityPage() {
  const rows = await db.select().from(schema.activityLogs).orderBy(desc(schema.activityLogs.id)).limit(300);
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Activity log" subtitle="Audit trail of important actions by members, agents and the system." />
      <Card><div className="overflow-x-auto"><table className="tbl"><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Detail</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td className="whitespace-nowrap text-xs text-white/50">{fmtDateTime(r.createdAt)}</td><td className="whitespace-nowrap text-xs">{r.actorType}:{r.actorId ?? '-'}</td><td className="whitespace-nowrap">{r.action}</td><td className="text-white/65">{r.detail}</td></tr>)}</tbody></table></div></Card>
    </div>
  );
}
