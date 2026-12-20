import Link from 'next/link';
import { desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { Card, Empty, PageHeader } from '@/components/ui';
import { PageIntro } from '@/components/guide/PageIntro';
import { markNotificationsRead } from '../actions';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function NotificationsPage() {
  const me = await requireMember();
  const rows = await db.select().from(schema.notifications).where(eq(schema.notifications.memberId, me.id)).orderBy(desc(schema.notifications.id)).limit(100);
  return (
    <div className="p-4 md:p-6">
      <PageHeader title="Notifikasi" subtitle="Pemberitahuan penting untukmu: persetujuan, tugas, dan hasil pekerjaan AI." actions={<form action={markNotificationsRead}><button className="btn-ghost text-xs">Tandai semua dibaca</button></form>} />
      <PageIntro module="notifications" />
      <Card>{rows.length ? rows.map((n) => <div key={n.id} className={`flex flex-wrap gap-2 border-b border-white/5 py-2 text-sm sm:flex-nowrap sm:gap-3 ${n.read ? 'text-white/50' : ''}`}><span className="w-28 shrink-0 text-xs text-white/45">{fmtDateTime(n.createdAt)}</span><span className="min-w-0 flex-1">{n.message}</span>{n.link && <Link className="text-xs text-sky-300 hover:underline" href={n.link}>buka</Link>}</div>) : <Empty title="Belum ada notifikasi" action={<Link href="/dashboard" className="btn-ghost text-xs">Kembali ke Dashboard</Link>}>Pemberitahuan tentang persetujuan, tugas, dan hasil pekerjaan AI akan muncul di sini.</Empty>}</Card>
    </div>
  );
}
