export const pad3 = (n: number) => String(n).padStart(3, '0');
export const taskCode = (id: number) => `TASK-${pad3(id)}`;
export const issueCode = (id: number) => `ISS-${pad3(id)}`;
export const jobCode = (id: number) => `JOB-${pad3(id)}`;
export function parseCode(code: string, prefix: string): number | null {
  const m = new RegExp(`^(?:${prefix}-)?(\\d+)$`, 'i').exec(code.trim());
  return m ? Number(m[1]) : null;
}
export const rupiah = (n: number) => 'Rp' + Math.round(n).toLocaleString('id-ID');
/** Today's date in the team's time zone (Indonesia, WIB by default), so deadline risk does not shift a day early in the morning. */
export const todayISO = (d = new Date()) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
  catch { return d.toISOString().slice(0, 10); }
};
export function fmtDate(d: string | Date | null | undefined) {
  if (!d) return '—';
  const x = typeof d === 'string' ? new Date(d.length === 10 ? d + 'T00:00:00' : d) : d;
  return x.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}
export function fmtDateTime(d: string | Date | null | undefined) {
  if (!d) return '—';
  const x = typeof d === 'string' ? new Date(d) : d;
  return x.toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
export const STATUS_LABEL: Record<string, string> = {
  pending: 'Pending', in_progress: 'In progress', blocked: 'Blocked', review: 'Review', done: 'Done',
  not_started: 'Not started', drafting: 'Drafting', final: 'Final',
};
