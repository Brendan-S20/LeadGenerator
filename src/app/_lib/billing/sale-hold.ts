import type { PackId } from "@/lib/industry/packs";
import { readServedSite, type ServedSite } from "@/app/_lib/sites/store";

/**
 * PB1 (docs/03, section 13.2, "Condition PB1", before `BILLING_LIVE_ENABLED`
 * and before any outbound send to a professional business): claim and
 * checkout refuse a professional_b2b tenant whose business is law, insurance
 * or financial advice, until counsel confirms the MRPC item and compliance
 * registers the other two rules.
 *
 * The record cannot tell those three apart from bookkeeping or consulting:
 * the pack spans all five, and only free text (the name, services, licence
 * kinds) says which, which misses as easily as it matches. So the hold fails
 * closed on the pack (the queen's decision, sprint kk22, option A): every
 * professional_b2b tenant is held, read from the served version's
 * `inputs.plan.pack`, the plan its site was built from. A tenant whose pack
 * cannot be shown (nothing served, a version stored without inputs, a read
 * that fails) is held too. A structured, owner-confirmed practice area that
 * lets bookkeeping and consulting through is on the backlog (option B).
 *
 * Callers: `requestMagicLink` and the claim page (claim step 1),
 * `chooseTierAction` and `continueToPaymentAction` (checkout). Each shows its
 * existing refusal: the claim gate's one notFound, `cannot_choose_tier`,
 * `checkout_failed`. No new customer copy.
 */

export const PACKS_HELD_FROM_SALE: readonly PackId[] = Object.freeze(["professional_b2b"]);

export type SaleHold = { readonly held: false } | { readonly held: true; readonly why: "pack_held" | "no_site" | "no_inputs" | "read_failed" };

export interface SaleHoldDeps {
  /** Defaults to the site store's served version. */
  readonly readServed?: (slug: string) => Promise<ServedSite | null>;
}

export async function saleHoldOf(slug: string, deps: SaleHoldDeps = {}): Promise<SaleHold> {
  let served: ServedSite | null;
  try {
    served = await (deps.readServed ?? ((s: string) => readServedSite(s)))(slug);
  } catch {
    return { held: true, why: "read_failed" };
  }
  if (!served) return { held: true, why: "no_site" };
  if (!served.inputs) return { held: true, why: "no_inputs" };
  return PACKS_HELD_FROM_SALE.includes(served.inputs.plan.pack) ? { held: true, why: "pack_held" } : { held: false };
}
