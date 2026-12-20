import { and, eq } from 'drizzle-orm';
import { LogOut, Bell, Compass } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db, schema } from '@/db';
import { requireMember, isSetupComplete } from '@/lib/auth';
import { pendingApprovals } from '@/lib/services/core';
import { Nav } from '@/components/Nav';
import { MobileMenu } from '@/components/MobileMenu';
import { Breadcrumbs } from '@/components/guide/Breadcrumbs';
import { Onboarding } from '@/components/guide/Onboarding';
import { logout } from '../(auth)/actions';

export const dynamic = 'force-dynamic';
export const maxDuration = 300; // server actions may run a queued AI job after responding (Vercel)

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!(await isSetupComplete())) redirect('/setup');
  const me = await requireMember();
  const [approvals, unread] = await Promise.all([
    pendingApprovals(),
    db.select().from(schema.notifications).where(and(eq(schema.notifications.memberId, me.id), eq(schema.notifications.read, false))),
  ]);
  return (
    <div className="md:flex">
      <header className="sticky top-0 z-40 flex items-center gap-2 border-b border-white/10 bg-ink-900/95 px-3 py-2 backdrop-blur md:hidden">
        <MobileMenu approvals={approvals.length} name={me.fullName} position={me.position}>
          <Link href="/guide" className="rounded-lg p-2 text-white/70" aria-label="Panduan"><Compass size={19} /></Link>
          <Link href="/notifications" className="relative rounded-lg p-2 text-white/70" aria-label="Notifications"><Bell size={19} />{unread.length > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-rose-500" />}</Link>
          <form action={logout}><button className="rounded-lg p-2 text-white/60" aria-label="Sign out"><LogOut size={18} /></button></form>
        </MobileMenu>
      </header>
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-white/10 bg-ink-900/95 md:block">
        <div className="px-4 py-5">
          <Link href="/office" className="font-semibold">PKM-PI <span className="text-brand-400">Office</span></Link>
        </div>
        <Nav approvals={approvals.length} />
        <div className="absolute bottom-0 w-full border-t border-white/10 p-3">
          <Link href="/notifications" className="mb-2 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-white/70 hover:bg-white/5"><Bell size={15} /> Notifikasi {unread.length > 0 && <span className="ml-auto rounded-full bg-rose-500 px-1.5 text-[10px] font-bold">{unread.length}</span>}</Link>
          <div className="flex items-center justify-between px-2">
            <div className="min-w-0"><div className="truncate text-sm">{me.fullName}</div><div className="truncate text-[11px] text-white/45">{me.position}</div></div>
            <form action={logout}><button className="text-white/50 hover:text-white" aria-label="Sign out"><LogOut size={16} /></button></form>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <Breadcrumbs />
        {children}
      </main>
      <Onboarding memberId={me.id} memberName={me.fullName} />
    </div>
  );
}
