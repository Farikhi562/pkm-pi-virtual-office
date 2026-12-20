'use client';

/**
 * Ready-to-use example prompts. Clicking one fills the textarea (by id) so non-technical
 * members can start from a good instruction and edit it before sending.
 */
export function PromptExamples({ prompts, targetId = 'agent-prompt' }: { prompts: readonly string[]; targetId?: string }) {
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-white/60">Contoh instruksi (klik untuk mengisi)</div>
      <div className="flex flex-col gap-1.5">
        {prompts.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => {
              const el = document.getElementById(targetId) as HTMLTextAreaElement | HTMLInputElement | null;
              if (!el) return;
              el.value = p;
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.focus();
              el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
            className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-left text-xs text-white/70 transition hover:border-brand-400/40 hover:text-white"
          >
            “{p}”
          </button>
        ))}
      </div>
    </div>
  );
}
