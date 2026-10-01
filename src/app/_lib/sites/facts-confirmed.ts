import type { BusinessFacts } from "@/lib/schemas/site";
import { FACT_CONFIRM_STEP_ENABLED } from "@/app/_lib/accounts/fact-confirm-flag";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { loadSubscription } from "@/app/_lib/billing/store";
import { attestationStoreFor, currentConfirmation, type AttestationStore } from "./attestations";
import { factsDigest } from "./inputs";

/**
 * KK6-F5 (docs/03, "Ruling 2026-09-29 (sprint kk6)"): "From the facts you
 * confirm" stays true after purchase only if a rebuild of a paid tenant's
 * site with a facts version the owner has not confirmed is refused. This is
 * that check, for the regenerate's preflight (`./regenerate.ts`).
 *
 * The facts version is `factsDigest(facts)`, the digest a stored site records
 * as `inputs.factsSha256`; a confirmation counts only through the confirm
 * step's own reader, `currentConfirmation` (same version, one confirmation
 * id, a row for every stated fact whose value digest matches now).
 *
 * Paid: subscription state `active`, `past_due` or `canceled`, a tenant that
 * has paid at least once. `none` and `claimed` are unpaid previews and are
 * never refused here.
 *
 * WHILE `FACT_CONFIRM_STEP_ENABLED` IS FALSE this returns null before any
 * read. With the step off no confirmation can be recorded, checkout does not
 * consult the facts gate, and no paid tenant exists in live data, so refusing
 * would only block every paid rebuild. The check is live in the commit that
 * flips the flag, which is where KK6-F5 is a condition.
 *
 * Fail closed once live: a paid tenant whose subscription or confirmations
 * cannot be read is refused `facts_confirm_unavailable`, never passed.
 *
 * Not covered, on purpose: the photo promote and the stock takedown re-dress
 * (`src/app/_lib/photos/promote.ts`, `src/app/_lib/media/stock-takedown.ts`)
 * rebuild from the served version's stored inputs and refuse when the facts
 * on record no longer match `inputs.factsSha256`, so they can never serve a
 * facts version other than the one already served; and the served version of
 * a paid tenant is the one checkout required confirmed.
 */

export const PAID_SUBSCRIPTION_STATES = ["active", "past_due", "canceled"] as const satisfies readonly SubscriptionState[];

export function isPaidState(state: SubscriptionState): boolean {
  return (PAID_SUBSCRIPTION_STATES as readonly SubscriptionState[]).includes(state);
}

export type PaidFactsRefusal = "facts_unconfirmed" | "facts_confirm_unavailable";

export interface PaidFactsDeps {
  /** Defaults to `FACT_CONFIRM_STEP_ENABLED`. */
  readonly enabled?: boolean;
  /** Defaults to the billing store's subscription state. */
  readonly subscriptionState?: (slug: string) => Promise<SubscriptionState>;
  /** Defaults to `attestationStoreFor()`; null means it cannot be read here. */
  readonly store?: AttestationStore | null;
  /** The keys a confirmation must cover; defaults to `CONFIRMABLE_FACT_KEYS` (see `currentConfirmation`). */
  readonly confirmableKeys?: readonly string[];
}

/** Null when the rebuild may go on; else why a paid tenant's rebuild is refused. */
export async function paidFactsRefusal(slug: string, facts: BusinessFacts, deps: PaidFactsDeps = {}): Promise<PaidFactsRefusal | null> {
  if (!(deps.enabled ?? FACT_CONFIRM_STEP_ENABLED)) return null;
  let state: SubscriptionState;
  try {
    state = await (deps.subscriptionState ?? (async (s: string) => (await loadSubscription(s)).state))(slug);
  } catch {
    return "facts_confirm_unavailable";
  }
  if (!isPaidState(state)) return null;
  const store = "store" in deps ? (deps.store ?? null) : attestationStoreFor();
  if (!store) return "facts_confirm_unavailable";
  try {
    const rows = await store.attestations.listBySlug(slug);
    return currentConfirmation(rows, facts, factsDigest(facts), deps.confirmableKeys) ? null : "facts_unconfirmed";
  } catch {
    return "facts_confirm_unavailable";
  }
}
