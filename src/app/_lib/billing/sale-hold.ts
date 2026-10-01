import type { PackId } from "@/lib/industry/packs";
import { PRACTICE_AREAS_HELD_FROM_SALE, type BusinessFacts } from "@/lib/schemas/site";
import { loadProspect, readServedSite, type ServedSite } from "@/app/_lib/sites/store";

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
 * that fails) is held too. Option B, the owner-confirmed practice area that
 * lets accounting, bookkeeping and consulting through, is built below behind
 * `PRACTICE_AREA_RELEASE_ENABLED`.
 *
 * Callers: `requestMagicLink` and the claim page (claim step 1),
 * `chooseTierAction` and `continueToPaymentAction` (checkout). Each shows its
 * existing refusal: the claim gate's one notFound, `cannot_choose_tier`,
 * `checkout_failed`. No new customer copy.
 */

export const PACKS_HELD_FROM_SALE: readonly PackId[] = Object.freeze(["professional_b2b"]);

/**
 * PB1 option B (sprint kk27b): within professional_b2b, the practice area on
 * record releases a sale for accounting, bookkeeping and consulting, and holds
 * `PRACTICE_AREAS_HELD_FROM_SALE` (law, insurance, financial advice) and an
 * absent area, as `pack_held`, so PB1a's approved line still applies.
 *
 * The release rests on the owner having confirmed the area at checkout (the
 * facts gate requires every stated fact confirmed), so it is on only while
 * `practiceArea` is in `CONFIRMABLE_FACT_KEYS`, with its label and the db
 * provider's field list. A test holds this switch equal to that membership,
 * so neither moves without the other. Off, every professional_b2b tenant is
 * held. ON since sprint kk31: Brendan approved the release, and compliance
 * kk29 listed the conditions this flip meets (KK29-T1b, the area
 * confirmable with its approved labels, the recording contract cases green).
 */
export const PRACTICE_AREA_RELEASE_ENABLED = true as boolean;

export type SaleHold = { readonly held: false } | { readonly held: true; readonly why: "pack_held" | "no_site" | "no_inputs" | "read_failed" };

export interface SaleHoldDeps {
  /** Defaults to the site store's served version. */
  readonly readServed?: (slug: string) => Promise<ServedSite | null>;
  /** The facts on record, for the practice area. Defaults to the prospect store. */
  readonly readFacts?: (slug: string) => Promise<BusinessFacts | null>;
  /** Defaults to `PRACTICE_AREA_RELEASE_ENABLED`. */
  readonly practiceAreaConfirmable?: boolean;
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
  if (!PACKS_HELD_FROM_SALE.includes(served.inputs.plan.pack)) return { held: false };
  if (!(deps.practiceAreaConfirmable ?? PRACTICE_AREA_RELEASE_ENABLED)) return { held: true, why: "pack_held" };
  let facts: BusinessFacts | null;
  try {
    facts = await (deps.readFacts ?? (async (s: string) => (await loadProspect(s))?.facts ?? null))(slug);
  } catch {
    return { held: true, why: "read_failed" };
  }
  const area = facts?.practiceArea;
  if (!area || (PRACTICE_AREAS_HELD_FROM_SALE as readonly string[]).includes(area)) return { held: true, why: "pack_held" };
  return { held: false };
}
