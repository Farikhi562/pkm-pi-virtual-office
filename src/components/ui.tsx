import clsx from 'clsx';
import type { ReactNode } from 'react';

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-white md:text-2xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-white/50">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

const TONES: Record<string, string> = {
  green: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/20',
  blue: 'bg-sky-500/15 text-sky-300 border-sky-400/20',
  amber: 'bg-amber-500/15 text-amber-300 border-amber-400/20',
  red: 'bg-rose-500/15 text-rose-300 border-rose-400/20',
  violet: 'bg-violet-500/15 text-violet-300 border-violet-400/20',
  gray: 'bg-white/5 text-white/60 border-white/10',
};
const STATUS_TONE: Record<string, string> = {
  done: 'green', final: 'green', COMPLETED: 'green', approved: 'green', published: 'green', agreed: 'green', active: 'green',
  in_progress: 'blue', drafting: 'blue', WORKING: 'blue', RESEARCHING: 'violet', RUNNING: 'blue', contacted: 'blue', draft: 'blue', testing: 'violet',
  review: 'violet', MEETING: 'violet', meeting_scheduled: 'violet',
  blocked: 'red', BLOCKED: 'red', FAILED: 'red', rejected: 'red', declined: 'red', critical: 'red', failed: 'red',
  WAITING_APPROVAL: 'amber', WAITING_PROVIDER: 'amber', pending: 'amber', high: 'amber', QUEUED: 'amber', open: 'amber',
};
export function Badge({ children, tone, title }: { children: ReactNode; tone?: string; title?: string }) {
  const t = tone ?? STATUS_TONE[String(children)] ?? 'gray';
  return <span title={title} className={clsx('inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium', TONES[t] ?? TONES.gray)}>{String(children).replace(/_/g, ' ')}</span>;
}

export function Card({ title, children, className, actions }: { title?: ReactNode; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={clsx('card', className)}>
      {(title || actions) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="text-sm font-semibold text-white/90">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Empty({ children, title, action }: { children: ReactNode; title?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-white/10 p-5 text-center text-sm text-white/45">
      {title && <div className="mb-1 font-medium text-white/75">{title}</div>}
      <div className="mx-auto max-w-prose leading-relaxed">{children}</div>
      {action && <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="card">
      <div className="text-xs uppercase tracking-wide text-white/45">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-white">{value}</div>
      {hint && <div className="mt-1 text-xs text-white/45">{hint}</div>}
    </div>
  );
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <label className={clsx('block', className)}><span className="label">{label}</span>{children}</label>;
}

export function Progress({ value }: { value: number }) {
  return <div className="h-2 w-full overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-emerald-400" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>;
}
