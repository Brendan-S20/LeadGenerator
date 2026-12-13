/**
 * The time budget both daily review-reply batches run under (`./batch.ts`,
 * `./post-batch.ts`): nothing new starts after it, so the run ends and reports
 * inside the route's `maxDuration` (300 seconds), and what is left over is
 * counted as `deferred`.
 */

/** Leaves a minute of the route's 300 seconds for the work in hand and the answer. */
export const REVIEW_BATCH_BUDGET_MS = 240_000;

/**
 * The same items in key order, starting one further on each day, so the ones
 * a run leaves over get to the front on a later day. Nothing is stored.
 */
export function rotatedByDay<T>(items: readonly T[], key: (item: T) => string, now: Date): T[] {
  const sorted = [...items].sort((a, b) => key(a).localeCompare(key(b)));
  const first = sorted.length ? Math.floor(now.getTime() / 86_400_000) % sorted.length : 0;
  return [...sorted.slice(first), ...sorted.slice(0, first)];
}
