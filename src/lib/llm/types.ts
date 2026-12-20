export type ProviderId = 'ollama' | 'gemini' | 'groq' | 'openrouter';
export const PROVIDER_IDS: ProviderId[] = ['ollama', 'gemini', 'groq', 'openrouter'];

export interface ProviderSettings {
  id: ProviderId;
  enabled: boolean;
  priority: number;
  baseUrl: string | null;
  model: string | null;
  lightModel: string | null;
  apiKey: string | null;          // decrypted, server-side only
  allowlist: string[];
  verifiedFree: string[];         // OpenRouter: model IDs whose price was checked as $0
  rateLimitedUntil: Date | null;
}

export interface LLMRequest {
  system: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  light?: boolean;                // route to the configured lightweight model when available
  honesty?: boolean;              // default true: append the 'say you are not sure' rule to the system prompt
}

export interface LLMResult { text: string; provider: ProviderId; model: string; promptTokens?: number; outputTokens?: number }

export type ProviderErrorKind = 'rate_limit' | 'quota' | 'unavailable' | 'timeout' | 'auth' | 'bad_request' | 'not_free' | 'model_missing';

export class ProviderError extends Error {
  constructor(public kind: ProviderErrorKind, message: string, public retryAfterSec?: number) { super(message); }
}

export class NoProviderAvailableError extends Error {
  constructor(public attempts: { provider: ProviderId; reason: string }[]) {
    super('No free LLM provider is available right now. ' + attempts.map((a) => `${a.provider}: ${a.reason}`).join('; '));
  }
}

export class ResourceBudgetError extends Error {
  constructor(public readonly kind: 'concurrency' | 'exhausted' | 'priority', message: string, public readonly retryAt: number | null) {
    super(message);
    this.name = 'ResourceBudgetError';
  }
}

export interface HealthResult { ok: boolean; message: string; models?: string[] }

export interface LLMProvider {
  id: ProviderId;
  label: string;
  needsKey: boolean;
  health(s: ProviderSettings, signal?: AbortSignal): Promise<HealthResult>;
  generate(s: ProviderSettings, model: string, req: LLMRequest, signal: AbortSignal): Promise<LLMResult>;
}
