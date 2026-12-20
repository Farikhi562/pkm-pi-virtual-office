/** Per-step idempotency scope: files saved while a step runs get a stable key, so a retried step reuses them instead of duplicating. */
import { AsyncLocalStorage } from 'node:async_hooks';
export const idemScope = new AsyncLocalStorage<{ key: string; n: number }>();
export function nextIdemKey(): string | null { const s = idemScope.getStore(); if (!s) return null; s.n += 1; return `${s.key}#${s.n}`; }
