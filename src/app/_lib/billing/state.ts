/**
 * The subscription state machine. STATE.md, sprint 2026-09-21-e contract:
 *
 *   none -> claimed (account attached) -> active (tier, startedAt, TEST
 *   marker) -> past_due -> canceled
 *
 * Transitions are guarded here and nowhere else, so a caller cannot reach an
 * illegal state by constructing a record by hand. "Guard transitions" is a
 * sprint requirement with its own tests; this module is the single place that
 * decides what is legal.
 */

export type SubscriptionState = "none" | "claimed" | "active" | "past_due" | "canceled";

export const SUBSCRIPTION_STATES: readonly SubscriptionState[] = [
  "none",
  "claimed",
  "active",
  "past_due",
  "canceled",
];

/**
 * The legal edges. Month to month, cancel anytime, no penalty box: a canceled
 * tenant can resubscribe (canceled -> active) the same as a lapsed one
 * (past_due -> active on a recovered charge). Nothing transitions out of
 * "none" except by claiming, and nothing skips "claimed" straight to "active"
 * without an account attached, even though a webhook replay could otherwise
 * race ahead of the claim step.
 */
const TRANSITIONS: Record<SubscriptionState, readonly SubscriptionState[]> = {
  none: ["claimed"],
  claimed: ["active"],
  active: ["past_due", "canceled"],
  past_due: ["active", "canceled"],
  canceled: ["active"],
};

export function canTransition(from: SubscriptionState, to: SubscriptionState): boolean {
  return TRANSITIONS[from].includes(to);
}

export class IllegalTransitionError extends Error {
  constructor(
    readonly from: SubscriptionState,
    readonly to: SubscriptionState,
  ) {
    super(`Illegal subscription transition: ${from} -> ${to}`);
    this.name = "IllegalTransitionError";
  }
}

/** Throws rather than silently clamping. A feature that cannot supply a legal
 * transition is wrong, not this guard, the same posture CLAUDE.md states for
 * `action_log.consent_grant_id`. */
export function assertTransition(from: SubscriptionState, to: SubscriptionState): void {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
}
