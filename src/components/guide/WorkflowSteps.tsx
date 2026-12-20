import { ArrowRight } from 'lucide-react';
import { WORKFLOW_STEPS } from '@/lib/guide/content';

/** The real path of an AI job, written without technical jargon. */
export function WorkflowSteps({ steps = WORKFLOW_STEPS, title }: { steps?: readonly { title: string; text: string }[]; title?: string }) {
  return (
    <div>
      {title && <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">{title}</div>}
      <ol className="flex flex-col gap-1.5 md:flex-row md:flex-wrap md:items-stretch">
        {steps.map((s, i) => (
          <li key={s.title} className="flex items-center gap-1.5 md:flex-1">
            <div className="min-w-0 flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-white/85">
                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-brand-500/25 text-[10px] text-brand-300">{i + 1}</span>
                {s.title}
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-white/50">{s.text}</div>
            </div>
            {i < steps.length - 1 && <ArrowRight size={12} className="hidden shrink-0 text-white/25 md:block" />}
          </li>
        ))}
      </ol>
    </div>
  );
}
