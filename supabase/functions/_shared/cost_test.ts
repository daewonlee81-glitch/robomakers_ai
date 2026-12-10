import { assertAlmostEquals } from 'jsr:@std/assert@1';
import { costUsd } from './cost.ts';

Deno.test('costUsd sonnet', () => {
  assertAlmostEquals(
    costUsd('sonnet', {
      input_tokens: 1_000_000,
      output_tokens: 100_000,
      cache_read_input_tokens: 1_000_000,
      cache_creation_input_tokens: 0,
    }),
    2 + 1 + 0.10,
    1e-9,
  );
});
Deno.test('costUsd haiku with cache write, optional fields omitted', () => {
  assertAlmostEquals(
    costUsd('haiku', { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_creation_input_tokens: 1_000_000 }),
    0.10 + 0.50 + 0.125,
    1e-9,
  );
});
