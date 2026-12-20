'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import clsx from 'clsx';
import {
  Activity, BookOpen, Bot, Brain, Building2, CalendarDays, Code2, Compass, Cpu, FileText, FolderLock,
  FolderOpen, Handshake, LayoutDashboard, ListChecks, Megaphone, MessagesSquare, Plug,
  ShieldCheck, Sheet, TerminalSquare, Users, Wallet, Workflow,
} from 'lucide-react';

/**
 * Sidebar order follows the way a member works: start → daily work → AI → results → project data → settings.
 * Labels are in Indonesian because that is what the team speaks; routes never change.
 */
export const NAV: { href: string; label: string; icon: any; group: string; hint?: string }[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Mulai di sini', hint: 'Pusat aktivitas' },
  { href: '/office', label: 'Ruang Kantor', icon: Building2, group: 'Mulai di sini', hint: 'Lihat AI bekerja' },
  { href: '/guide', label: 'Panduan', icon: Compass, group: 'Mulai di sini', hint: 'Cara memakai aplikasi' },

  { href: '/tasks', label: 'Tugas', icon: ListChecks, group: 'Pekerjaan tim' },
  { href: '/intelligence', label: 'Analisis Proyek', icon: Brain, group: 'Pekerjaan tim' },
  { href: '/approvals', label: 'Persetujuan', icon: ShieldCheck, group: 'Pekerjaan tim' },

  { href: '/agents', label: 'AI Agents', icon: Bot, group: 'Bekerja dengan AI', hint: 'Raka, Lumi, dll.' },
  { href: '/executions', label: 'Pekerjaan AI', icon: Workflow, group: 'Bekerja dengan AI' },
  { href: '/knowledge', label: 'Basis Pengetahuan', icon: BookOpen, group: 'Bekerja dengan AI' },
  { href: '/evidence', label: 'Bukti Pendukung', icon: FolderLock, group: 'Bekerja dengan AI' },

  { href: '/documents', label: 'Dokumen', icon: FileText, group: 'Dokumen & konten' },
  { href: '/files', label: 'Semua File', icon: FolderOpen, group: 'Dokumen & konten' },
  { href: '/excel', label: 'Excel', icon: Sheet, group: 'Dokumen & konten' },
  { href: '/social', label: 'Media Sosial', icon: Megaphone, group: 'Dokumen & konten' },

  { href: '/proposal', label: 'Proposal', icon: FileText, group: 'Data proyek' },
  { href: '/finance', label: 'Keuangan', icon: Wallet, group: 'Data proyek' },
  { href: '/operations', label: 'Operasional', icon: CalendarDays, group: 'Data proyek' },
  { href: '/partners', label: 'Mitra', icon: Handshake, group: 'Data proyek' },
  { href: '/tech', label: 'Teknis', icon: Code2, group: 'Data proyek' },

  { href: '/omnichannel', label: 'Pesan Masuk', icon: MessagesSquare, group: 'Pesan & perintah' },
  { href: '/command', label: 'Terminal Perintah', icon: TerminalSquare, group: 'Pesan & perintah' },

  { href: '/integrations', label: 'Koneksi Aplikasi', icon: Plug, group: 'Tim & pengaturan' },
  { href: '/settings/providers', label: 'Pengaturan AI', icon: Cpu, group: 'Tim & pengaturan' },
  { href: '/team', label: 'Tim', icon: Users, group: 'Tim & pengaturan' },
  { href: '/activity', label: 'Riwayat Aktivitas', icon: Activity, group: 'Tim & pengaturan' },
];

export function Nav({ approvals }: { approvals: number }) {
  const path = usePathname();
  return (
    <nav className="flex flex-col gap-0.5 px-3 pb-4 md:max-h-[calc(100vh-170px)] md:overflow-y-auto">
      {NAV.map(({ href, label, icon: Icon, group }, i) => {
        const header = group !== NAV[i - 1]?.group ? <div key={group} className="mt-4 px-3 text-[10px] uppercase tracking-widest text-white/30 first:mt-0">{group}</div> : null;
        const active = path === href || path.startsWith(href + '/');
        return [header,
          <Link key={href} href={href} title={label} className={clsx('flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm md:py-2', active ? 'bg-brand-500/20 text-white' : 'text-white/60 hover:bg-white/5 hover:text-white')}>
            <Icon size={16} className="shrink-0" />
            <span className="truncate">{label}</span>
            {href === '/approvals' && approvals > 0 && <span className="ml-auto rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-black">{approvals}</span>}
          </Link>];
      })}
    </nav>
  );
}
