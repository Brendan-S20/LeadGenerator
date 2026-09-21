/**
 * The confirmation wizard's only value that rides across requests: the
 * selected `place_id`. Nothing else survives from the name-search step to the
 * details step, and the details step re-fetches through `getById` rather than
 * trusting anything carried along. INV-21: "Across steps of a wizard the
 * session carries the place_id only and the next step re-fetches."
 *
 * A short-lived, httpOnly cookie plays the role of session storage here
 * because there is no database yet and no server-side session store to key
 * into (Phase 1). The value is a Google `place_id`, the one Google-sourced
 * value ADR-0011 permits to persist at all, and it expires in thirty minutes,
 * comfortably inside one sitting at this form. It is never read as a source
 * of facts, only as a lookup key.
 */

export const CONFIRM_SESSION_COOKIE = "nl_confirm_place";
export const CONFIRM_SESSION_MAX_AGE_SECONDS = 30 * 60;

/**
 * Normalizes a raw cookie value into a place id or "no place selected".
 * Empty string and the "skip" sentinel (written when a visitor chooses "I
 * don't see my business") both mean the latter.
 */
export function readPlaceIdFromCookie(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "skip") return null;
  return trimmed;
}
