import { Badge } from '@/components/ui';
import { EXECUTION_STATUSES, SOCIAL_STATUSES_HELP, type StatusHelp } from '@/lib/guide/content';

/** Human-readable explanation of every status, so users never have to guess what a badge means. */
export function StatusLegend({ items = EXECUTION_STATUSES, title = 'Arti status pekerjaan', compact = false }: {
  items?: StatusHelp[];
  title?: string;
  compact?: boolean;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-black/10 p-3">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">{title}</div>
      <dl className={compact ? 'grid gap-x-4 gap-y-1.5 sm:grid-cols-2' : 'grid gap-x-5 gap-y-2 md:grid-cols-2'}>
        {items.map((s) => (
          <div key={s.key} className="flex min-w-0 items-start gap-2 text-xs">
            <dt className="shrink-0"><Badge tone={s.tone}>{s.label}</Badge></dt>
            <dd className="min-w-0 text-white/55">{s.meaning}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export { SOCIAL_STATUSES_HELP };
