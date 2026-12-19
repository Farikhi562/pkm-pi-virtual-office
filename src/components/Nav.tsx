'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import clsx from 'clsx';
import { Building2, LayoutDashboard, ListChecks, FileText, Wallet, Handshake, CalendarDays, Megaphone, Code2, Bot, ShieldCheck, Users, Cpu, Activity } from 'lucide-react';

export const NAV = [
  { href: '/office', label: 'Office', icon: Building2 },
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/tasks', label: 'Tasks', icon: ListChecks },
  { href: '/proposal', label: 'Proposal', icon: FileText },
  { href: '/finance', label: 'Finance', icon: Wallet },
  { href: '/partners', label: 'Partners', icon: Handshake },
  { href: '/operations', label: 'Operations', icon: CalendarDays },
  { href: '/social', label: 'Social', icon: Megaphone },
  { href: '/tech', label: 'Technical', icon: Code2 },
  { href: '/agents', label: 'AI Agents', icon: Bot },
  { href: '/approvals', label: 'Approvals', icon: ShieldCheck },
  { href: '/team', label: 'Team', icon: Users },
  { href: '/settings/providers', label: 'AI Providers', icon: Cpu },
  { href: '/activity', label: 'Activity', icon: Activity },
];

export function Nav({ approvals }: { approvals: number }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible md:px-3 md:pb-0">
      {NAV.map(({ href, label, icon: Icon }) => {
        const active = path === href || path.startsWith(href + '/');
        return (
          <Link key={href} href={href} className={clsx('flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm', active ? 'bg-brand-500/20 text-white' : 'text-white/60 hover:bg-white/5 hover:text-white')}>
            <Icon size={16} />
            <span>{label}</span>
            {href === '/approvals' && approvals > 0 && <span className="ml-auto rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-black">{approvals}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
