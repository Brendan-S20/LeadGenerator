import type { ReplyAttemptStore } from "./attempts";

/**
 * Issue #69: an open attempt is kept at most 30 days. The job that removes it
 * runs once a day, so the limit is 29 days: the next run is still inside 30.
 * Ops is told from day 23, and again as an unresolved one is removed.
 */

export const ATTEMPT_RETENTION_DAYS = 29;
export const ATTEMPT_WARN_DAYS = 23;

const DAY = 86_400_000;

/** Returns how many attempts ops was told about. A row whose alert throws is kept. */
export async function expireAttempts(attempts: ReplyAttemptStore, now: Date, alert: (line: Record<string, string>) => void): Promise<number> {
  let told = 0;
  for (const slug of await attempts.tenants()) {
    for (const a of await attempts.list(slug)) {
      const age = now.getTime() - Date.parse(a.attemptedAt);
      if (age < ATTEMPT_WARN_DAYS * DAY) continue;
      const expired = age >= ATTEMPT_RETENTION_DAYS * DAY;
      alert({ event: expired ? "review_reply.attempt_expired" : "review_reply.attempt_expiring", tenant: slug, review: a.reviewId });
      told += 1;
      if (expired) await attempts.close(slug, a.reviewId);
    }
  }
  return told;
}
