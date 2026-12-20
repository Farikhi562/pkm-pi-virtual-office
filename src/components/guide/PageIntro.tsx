import Link from 'next/link';
import { ChevronDown, Compass, ExternalLink } from 'lucide-react';
import { MODULES } from '@/lib/guide/content';

/**
 * Short, always-visible explanation at the top of a module.
 * Answers: what is this, when do I use it, how do I use it, what will I get.
 */
export function PageIntro({ module, defaultOpen = false, extra }: { module: string; defaultOpen?: boolean; extra?: React.ReactNode }) {
  const m = MODULES[module];
  if (!m) return null;
  return (
    <section id={`panduan-${m.key}`} className="mb-5 rounded-2xl border border-brand-400/20 bg-brand-500/[0.06] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-brand-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-brand-300">
          <Compass size={11} /> Panduan
        </span>
        <h2 className="text-sm font-semibold text-white/90">{m.title}</h2>
        <Link href={`/guide#${m.key}`} className="ml-auto inline-flex items-center gap-1 text-xs text-sky-300 hover:underline">
          Panduan lengkap <ExternalLink size={11} />
        </Link>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-white/75">{m.what}</p>
      <p className="mt-1.5 text-xs leading-relaxed text-white/55">
        <span className="font-medium text-white/70">Kapan dipakai:</span> {m.when}
      </p>
      <details open={defaultOpen} className="group mt-2 rounded-lg border border-white/10 bg-black/10">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-sky-300">
          <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
          Cara menggunakan ({m.steps.length} langkah), contoh, dan hasil
        </summary>
        <div className="grid gap-3 border-t border-white/10 px-3 py-3 md:grid-cols-2">
          <div>
            <div className="label">Cara menggunakan</div>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-white/75">
              {m.steps.map((s, i) => <li key={i}>{s}</li>)}
            </ol>
          </div>
          <div className="space-y-2 text-sm">
            <div><div className="label">Contoh penggunaan</div><p className="text-white/70">“{m.example}”</p></div>
            <div><div className="label">Hasil yang diperoleh</div><p className="text-white/70">{m.result}</p></div>
          </div>
          {m.note && <p className="rounded-lg bg-amber-500/10 p-2 text-xs leading-relaxed text-amber-200/90 md:col-span-2">Catatan: {m.note}</p>}
          {extra}
        </div>
      </details>
    </section>
  );
}
