'use client';
import { useActionState, useEffect, useRef } from 'react';
import type { ActionState } from '@/lib/actionResult';
import clsx from 'clsx';

export function ActionForm({ action, children, className, resetOnSuccess = true, confirm }: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>; children: React.ReactNode; className?: string; resetOnSuccess?: boolean; confirm?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok && resetOnSuccess) ref.current?.reset(); }, [state, resetOnSuccess]);
  return (
    <form ref={ref} action={formAction} className={className} onSubmit={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}>
      <fieldset disabled={pending} className="contents">{children}</fieldset>
      {state && <p className={clsx('mt-2 text-xs', state.ok ? 'text-emerald-300' : 'text-rose-300')}>{state.message}</p>}
    </form>
  );
}

export function Submit({ children, className }: { children: React.ReactNode; className?: string }) {
  return <button type="submit" className={clsx('btn', className)}>{children}</button>;
}
