/**
 * Published rates, verified 2026-09-20 against platform.claude.com pricing.
 * Dollars per million tokens. Re-verify before quoting these anywhere, and note
 * that cache reads are one tenth of input and batch is half of both.
 */
export interface Rate {
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheRead: number;
}

export const RATES: Record<string, Rate> = {
  "claude-opus-5": { input: 5, output: 25, cacheWrite5m: 6.25, cacheRead: 0.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheWrite5m: 2.5, cacheRead: 0.2 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheWrite5m: 1.25, cacheRead: 0.1 },
};

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

export function costOf(model: string, usage: Usage): number {
  const rate = RATES[model];
  if (!rate) return 0;
  const m = 1_000_000;
  return (
    (usage.input_tokens * rate.input) / m +
    (usage.output_tokens * rate.output) / m +
    ((usage.cache_creation_input_tokens ?? 0) * rate.cacheWrite5m) / m +
    ((usage.cache_read_input_tokens ?? 0) * rate.cacheRead) / m
  );
}
