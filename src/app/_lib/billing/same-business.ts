import { normalizeEmail } from "@/lib/providers/outbound/normalize";
import type { SubscriptionState } from "./state";

/**
 * "The same business" for billing (issue #38). One business may hold more
 * than one tenant slug (a scraped preview and a self-serve one, say), and it
 * must never hold two plans. Two tenants are the same business when either
 * holds:
 *
 *   1. Their owner emails match after `normalizeOwnerEmail` (trimmed,
 *      lowercased). The owner email is the address that claimed the tenant
 *      and signs in to it, so one person behind both is one business.
 *   2. Both tenants carry a Google place id and the two are equal. A tenant
 *      with no place id never matches on this rule (ADR-0011: the place id is
 *      the one Google value we keep, and most tenants have none today).
 *
 * Nothing else counts: not the business name, the phone or the address. Those
 * are typed by hand and two real businesses can share them.
 *
 * A business "holds a plan" while one of its tenants' records is in a state
 * in `PLAN_HELD_STATES`. A plan paused at Stripe stays `active` on our record
 * (`src/app/control/account/actions.ts`), so active, past due and paused are
 * all covered by these two states.
 */

export const PLAN_HELD_STATES: readonly SubscriptionState[] = ["active", "past_due"];

export interface BusinessIdentity {
  readonly ownerEmail: string | null;
  readonly placeId: string | null;
}

/** Trimmed and lowercased (the accounts store's own `normalizeEmail`), or null when there is no address to compare. */
export function normalizeOwnerEmail(email: string | null | undefined): string | null {
  const value = typeof email === "string" ? normalizeEmail(email) : "";
  return value === "" ? null : value;
}

function normalizePlaceId(placeId: string | null | undefined): string | null {
  const value = typeof placeId === "string" ? placeId.trim() : "";
  return value === "" ? null : value;
}

/** The rule above, as one comparison. */
export function sameBusiness(a: BusinessIdentity, b: BusinessIdentity): boolean {
  const emailA = normalizeOwnerEmail(a.ownerEmail);
  if (emailA !== null && emailA === normalizeOwnerEmail(b.ownerEmail)) return true;
  const placeA = normalizePlaceId(a.placeId);
  return placeA !== null && placeA === normalizePlaceId(b.placeId);
}

export function holdsPlan(state: SubscriptionState): boolean {
  return PLAN_HELD_STATES.includes(state);
}
