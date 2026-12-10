import type { Usage } from './types.ts';

// USD per 1M tokens, prompts <= 100k tokens. cacheWrite = 5-minute cache price.
const PRICES = {
  haiku: { input: 0.10, output: 0.50, cacheWrite: 0.125, cacheRead: 0.01 },
  sonnet: { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.10 },
} as const;

export function costUsd(model: 'haiku' | 'sonnet', u: Usage): number {
  const p = PRICES[model];
  return (
    u.input_tokens * p.input +
    u.output_tokens * p.output +
    (u.cache_creation_input_tokens ?? 0) * p.cacheWrite +
    (u.cache_read_input_tokens ?? 0) * p.cacheRead
  ) / 1_000_000;
}
