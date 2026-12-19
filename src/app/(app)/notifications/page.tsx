import Link from 'next/link';
import { desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { Card, Empty, PageHeader } from '@/components/ui';
import { markNotificationsRead } from '../actions';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function NotificationsPage() {
  const me = await requireMember();
  const rows = await db.select().from(schema.notifications).where(eq(schema.notifications.memberId, me.id)).orderBy(desc(schema.notifications.id)).limit(100);
  return (
    <div className="p-4 md:p-6">
      <PageHeader title="Notifications" actions={<form action={markNotificationsRead}><button className="btn-ghost text-xs">Mark all read</button></form>} />
      <Card>{rows.length ? rows.map((n) => <div key={n.id} className={`flex gap-3 border-b border-white/5 py-2 text-sm ${n.read ? 'text-white/50' : ''}`}><span className="w-28 shrink-0 text-xs text-white/45">{fmtDateTime(n.createdAt)}</span><span className="flex-1">{n.message}</span>{n.link && <Link className="text-xs text-sky-300" href={n.link}>open</Link>}</div>) : <Empty>No notifications.</Empty>}</Card>
    </div>
  );
}
