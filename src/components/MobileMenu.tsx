'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { Nav, NAV } from './Nav';

/** Phone/tablet navigation: hamburger button + slide-in side drawer. */
export function MobileMenu({ approvals, name, position, children }: { approvals: number; name: string; position: string; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const path = usePathname();
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [open]);
  const current = NAV.find((n) => path === n.href || path.startsWith(n.href + '/'));
  return (
    <>
      <button type="button" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)} className="-ml-1 rounded-lg p-2 text-white/80 active:bg-white/10"><Menu size={22} /></button>
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-white/85">{current?.label ?? 'PKM-PI Office'}</span>
      {children}
      {mounted && createPortal(<>
      <div className={`fixed inset-0 z-50 bg-black/60 transition-opacity duration-200 ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`} onClick={() => setOpen(false)} aria-hidden />
      <aside className={`fixed inset-y-0 left-0 z-50 flex w-[82vw] max-w-[300px] flex-col border-r border-white/10 bg-ink-900 shadow-2xl transition-transform duration-200 ${open ? 'translate-x-0' : '-translate-x-full'}`} aria-hidden={!open}>
        <div className="flex items-center justify-between px-4 py-4">
          <span className="font-semibold">PKM-PI <span className="text-brand-400">Office</span></span>
          <button type="button" aria-label="Close menu" onClick={() => setOpen(false)} className="rounded-lg p-2 text-white/70 active:bg-white/10"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-4"><Nav approvals={approvals} /></div>
        <div className="border-t border-white/10 px-4 py-3"><div className="truncate text-sm">{name}</div><div className="truncate text-[11px] text-white/45">{position}</div></div>
      </aside>
      </>, document.body)}
    </>
  );
}
