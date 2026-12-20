import type { LLMRequest } from './types';
import { dbProviderStore } from './store';
import { generate } from './manager';
import { reserveProviderCall, resourceBudgetSnapshot, settleProviderCall, type BudgetPriority } from './resourceBudget';

export async function managedGenerate(req: LLMRequest, options: { priority?: BudgetPriority; onFallback?: (provider: any, reason: string) => void } = {}) {
  const { limits } = await resourceBudgetSnapshot();
  return generate(req, {
    store: dbProviderStore,
    timeoutMs: limits.maxDurationMs,
    maxRetries: limits.maxRetries,
    onFallback: options.onFallback,
    budget: {
      reserve: async (_provider, _model, request) => (await reserveProviderCall(request, options.priority ?? 'user_request')).id,
      settle: settleProviderCall,
    },
  });
}
