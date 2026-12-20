'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight, Home, LifeBuoy } from 'lucide-react';
import { NAV } from '@/components/Nav';

/** Breadcrumb based on the same navigation map, so labels always match the sidebar. */
export function Breadcrumbs() {
  const path = usePathname();
  if (path === '/office') return null;
  const match = NAV.filter((n) => path === n.href || path.startsWith(n.href + '/'))
    .sort((a, b) => b.href.length - a.href.length)[0];
  const rest = match ? path.slice(match.href.length).split('/').filter(Boolean) : path.split('/').filter(Boolean);
  return (
    <div className="flex items-center gap-1.5 overflow-x-auto border-b border-white/5 bg-ink-900/40 px-4 py-2 text-xs text-white/45 md:px-6">
      <Link href="/dashboard" className="inline-flex items-center gap-1 hover:text-white/80"><Home size={12} /> Beranda</Link>
      {match && match.href !== '/dashboard' && (
        <>
          <ChevronRight size={11} className="shrink-0 text-white/25" />
          <Link href={match.href} className="whitespace-nowrap hover:text-white/80">{match.label}</Link>
        </>
      )}
      {rest.length > 0 && (
        <>
          <ChevronRight size={11} className="shrink-0 text-white/25" />
          <span className="whitespace-nowrap text-white/65">{rest.length === 1 && rest[0] === 'new' ? 'Baru' : 'Detail'}</span>
        </>
      )}
      <Link href="/guide" className="ml-auto hidden shrink-0 items-center gap-1 text-sky-300 hover:underline sm:inline-flex">
        <LifeBuoy size={12} /> Butuh bantuan?
      </Link>
    </div>
  );
}
