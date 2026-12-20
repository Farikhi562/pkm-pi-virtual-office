import { HelpCircle } from 'lucide-react';

/** Inline explanation for a term that could confuse a non-technical member. */
export function HelpTip({ children, text }: { children?: React.ReactNode; text: string }) {
  return (
    <span className="inline-flex items-center gap-1 align-baseline">
      {children}
      <span title={text} aria-label={text} className="inline-flex cursor-help items-center text-white/35 hover:text-white/70">
        <HelpCircle size={12} />
      </span>
    </span>
  );
}
