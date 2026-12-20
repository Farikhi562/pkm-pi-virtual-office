'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import clsx from 'clsx';
import { Building2, LayoutDashboard, ListChecks, FileText, Wallet, Handshake, CalendarDays, Megaphone, Code2, Bot, ShieldCheck, Users, Cpu, Activity, Brain, FolderLock, TerminalSquare, Workflow, BookOpen, Sheet, MessagesSquare, Plug } from 'lucide-react';

export const NAV: { href: string; label: string; icon: any; group?: string }[] = [
  { href: '/office', label: 'Virtual Office', icon: Building2 },
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/agents', label: 'AI Workforce', icon: Bot },
  { href: '/executions', label: 'Agent Execution Center', icon: Workflow },
  { href: '/intelligence', label: 'Project Intelligence', icon: Brain },
  { href: '/knowledge', label: 'PKM-PI Knowledge Base', icon: BookOpen },
  { href: '/evidence', label: 'Evidence Vault', icon: FolderLock },
  { href: '/excel', label: 'Excel Workspace', icon: Sheet },
  { href: '/omnichannel', label: 'Omnichannel Center', icon: MessagesSquare },
  { href: '/command', label: 'Command Center', icon: TerminalSquare },
  { href: '/tasks', label: 'Tasks', icon: ListChecks },
  { href: '/proposal', label: 'Proposal', icon: FileText },
  { href: '/finance', label: 'Finance', icon: Wallet },
  { href: '/operations', label: 'Operations', icon: CalendarDays },
  { href: '/partners', label: 'Partners', icon: Handshake },
  { href: '/social', label: 'Social Media', icon: Megaphone },
  { href: '/tech', label: 'Technical', icon: Code2 },
  { href: '/integrations', label: 'Integrations', icon: Plug },
  { href: '/approvals', label: 'Approvals', icon: ShieldCheck, group: 'Settings' },
  { href: '/settings/providers', label: 'AI Providers', icon: Cpu, group: 'Settings' },
  { href: '/team', label: 'Team', icon: Users, group: 'Settings' },
  { href: '/activity', label: 'Activity log', icon: Activity, group: 'Settings' },
];

export function Nav({ approvals }: { approvals: number }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:max-h-[calc(100vh-170px)] md:flex-col md:overflow-y-auto md:px-3 md:pb-0">
      {NAV.map(({ href, label, icon: Icon, group }, i) => {
        const header = group && NAV[i - 1]?.group !== group ? <div key={group} className="mt-3 hidden px-3 text-[10px] uppercase tracking-widest text-white/35 md:block">{group}</div> : null;
        const active = path === href || path.startsWith(href + '/');
        return [header,
          <Link key={href} href={href} className={clsx('flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm', active ? 'bg-brand-500/20 text-white' : 'text-white/60 hover:bg-white/5 hover:text-white')}>
            <Icon size={16} />
            <span>{label}</span>
            {href === '/approvals' && approvals > 0 && <span className="ml-auto rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-black">{approvals}</span>}
          </Link>];
      })}
    </nav>
  );
}
