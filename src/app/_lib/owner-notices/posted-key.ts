import { createHash } from "node:crypto";

/**
 * The outbox key for one post: the review and when it was sent, so a later
 * reply to the same review gets its own notice and one post never gets two.
 * A hash, so a Google review id is not stored as a key.
 */
export function postedKey(reviewId: string, at: Date): string {
  return createHash("sha256").update(`${reviewId}\0${at.toISOString()}`).digest("hex").slice(0, 32);
}
