/** Free-only policy. This build refuses to run with paid providers or auto-billing enabled. */
export function freeOnlyPolicy() {
  const freeOnly = (process.env.LLM_FREE_ONLY ?? 'true').toLowerCase();
  const allowPaid = (process.env.ALLOW_PAID_PROVIDERS ?? 'false').toLowerCase();
  const autobill = (process.env.ALLOW_AUTOBILLING ?? 'false').toLowerCase();
  const violations: string[] = [];
  if (freeOnly !== 'true') violations.push('LLM_FREE_ONLY must be true');
  if (allowPaid !== 'false') violations.push('ALLOW_PAID_PROVIDERS must be false');
  if (autobill !== 'false') violations.push('ALLOW_AUTOBILLING must be false');
  return { ok: violations.length === 0, violations };
}
