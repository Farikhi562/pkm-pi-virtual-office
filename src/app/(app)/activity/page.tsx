import { desc } from 'drizzle-orm';
import { db, schema } from '@/db';
import { Card, Empty, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function ActivityPage() {
  const rows = await db.select().from(schema.activityLogs).orderBy(desc(schema.activityLogs.id)).limit(300);
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Riwayat Aktivitas" subtitle="Jejak audit tindakan penting oleh anggota, agen AI, dan sistem." />
      <PageIntro module="activity" />
      <Card>{rows.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Waktu</th><th>Pelaku</th><th>Tindakan</th><th>Detail</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td className="whitespace-nowrap text-xs text-white/50">{fmtDateTime(r.createdAt)}</td><td className="whitespace-nowrap text-xs">{r.actorType}:{r.actorId ?? '-'}</td><td className="whitespace-nowrap">{r.action}</td><td className="text-white/65">{r.detail}</td></tr>)}</tbody></table></div> : <Empty title="Belum ada aktivitas tercatat">Tindakan penting anggota, AI, dan sistem akan muncul di sini.</Empty>}</Card>
    </div>
  );
}
