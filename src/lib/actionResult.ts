import { ForbiddenError } from './rbac';
import { UserError } from './services/core';

export type ActionState = { ok: boolean; message: string } | null;

/** Wraps a server action body so expected errors become form messages instead of crash pages. */
export async function run(fn: () => Promise<string | void>): Promise<ActionState> {
  try {
    const msg = await fn();
    return { ok: true, message: msg || 'Saved.' };
  } catch (e: any) {
    if (e?.digest?.startsWith?.('NEXT_REDIRECT')) throw e;
    if (e instanceof UserError || e instanceof ForbiddenError) return { ok: false, message: e.message };
    console.error('[action]', e);
    return { ok: false, message: 'Something went wrong: ' + (e?.message ?? String(e)) };
  }
}
