import { Badge } from '@/components/ui';
import { EXECUTION_STATUSES, SOCIAL_STATUSES_HELP, type StatusHelp } from '@/lib/guide/content';

const TONE_CLASS: Record<string, string> = {
  green: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/20',
  blue: 'bg-sky-500/15 text-sky-300 border-sky-400/20',
  amber: 'bg-amber-500/15 text-amber-300 border-amber-400/20',
  red: 'bg-rose-500/15 text-rose-300 border-rose-400/20',
  violet: 'bg-violet-500/15 text-violet-300 border-violet-400/20',
  gray: 'bg-white/5 text-white/60 border-white/10',
};

function find(list: StatusHelp[], key: string) {
  return list.find((s) => s.key === key);
}

/** Execution/job/agent status shown in plain Indonesian; the raw key stays in the tooltip. */
export function ExecStatusBadge({ status }: { status: string }) {
  const h = status === 'WAITING_PROVIDER'
    ? { key: status, label: 'Menunggu penyedia AI', meaning: 'Semua penyedia AI gratis sedang tidak tersedia; pekerjaan akan dicoba lagi.', tone: 'amber' as const }
    : find(EXECUTION_STATUSES, status);
  if (!h) return <Badge>{status}</Badge>;
  return <span title={`${status} — ${h.meaning}`} className="inline-flex"><Badge tone={h.tone}>{h.label}</Badge></span>;
}

/** Social content status shown in plain Indonesian. */
export function SocialStatusBadge({ status }: { status: string }) {
  const h = find(SOCIAL_STATUSES_HELP, status);
  if (!h) return <Badge>{status}</Badge>;
  return <span title={`${status} — ${h.meaning}`} className="inline-flex"><Badge tone={h.tone}>{h.label}</Badge></span>;
}

export function statusToneClass(tone: string) {
  return TONE_CLASS[tone] ?? TONE_CLASS.gray;
}
