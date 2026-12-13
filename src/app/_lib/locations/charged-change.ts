import { extraLocationIntervals, type BusinessLocation, type ExtraLocationInterval, type LocationSpan } from "@/lib/locations";
import { isBillingError } from "@/lib/providers/billing";
import type { ExtraLocationBilling } from "@/lib/providers/billing/extra-location";
import type { LocationsStore } from "./store";

/**
 * Issue #62: confirm or remove a location so that the "Extra location"
 * quantity starts and stops at the same moment as the interval #654 reads
 * from the saved row (approved Dec 13, 2026). Nothing calls this yet.
 *
 * Billing goes first. A location is saved as confirmed only after its charge
 * went through, so a failed charge never leaves a location counting.
 *
 * Calls for one tenant must not overlap: two at once would each work out the
 * quantity without the other's location. Whatever wires this must serialize
 * them.
 */

/** The quantity at `at`: how many extra intervals hold it, the start included and the end not. */
export const extraQuantityAt = (intervals: readonly ExtraLocationInterval[], at: Date): number =>
  intervals.filter((i) => i.from <= at && (i.to === null || i.to > at)).length;

/** The spans once `row` is saved, as the store's `history` will then read them. */
export function spansAfter(spans: readonly LocationSpan[], row: Pick<BusinessLocation, "position" | "status">, at: Date): LocationSpan[] {
  const open = spans.findIndex((s) => s.position === row.position && s.to === null);
  if (row.status === "confirmed" && open < 0) return [...spans, { position: row.position, from: at, to: null }];
  if (row.status === "removed" && open >= 0) return spans.map((s, i) => (i === open ? { ...s, to: at } : s));
  return [...spans];
}

export type ChargedChangeResult =
  | { readonly ok: true; readonly quantity: number }
  /**
   * `charge_failed`: nothing was saved and the quantity is unchanged.
   * `save_failed`: nothing was saved and the quantity was put back.
   * `reconcile`: the quantity at the provider may not match the saved rows.
   */
  | { readonly ok: false; readonly reason: "charge_failed" | "save_failed" | "reconcile" };

export async function saveLocationCharged(
  slug: string,
  args: {
    /** The row to save. Its `confirmedAt` or `removedAt` is set here, to the billing moment. */
    readonly row: BusinessLocation;
    readonly sessionId: string;
    readonly by: string;
    readonly now: Date;
  },
  deps: { readonly store: Pick<LocationsStore, "history" | "put">; readonly billing: ExtraLocationBilling },
): Promise<ChargedChangeResult> {
  const at = new Date(Math.floor(args.now.getTime() / 1000) * 1000);
  const row: BusinessLocation =
    args.row.status === "removed"
      ? { ...args.row, removedAt: at.toISOString(), removedBy: args.by }
      : args.row.status === "confirmed"
        ? { ...args.row, confirmedAt: at.toISOString(), confirmedBy: args.by }
        : args.row;
  const spans = await deps.store.history(slug);
  const before = extraQuantityAt(extraLocationIntervals(spans), at);
  const after = extraQuantityAt(extraLocationIntervals(spansAfter(spans, row, at)), at);
  const set = (quantity: number) => deps.billing.setExtraLocationQuantity({ sessionId: args.sessionId, quantity, at });
  const restore = async (reason: "charge_failed" | "save_failed"): Promise<ChargedChangeResult> => {
    try {
      await set(before);
      return { ok: false, reason };
    } catch {
      return { ok: false, reason: "reconcile" };
    }
  };

  if (after !== before) {
    try {
      await set(after);
    } catch (err) {
      const code = isBillingError(err) ? err.code : null;
      // A cancelled subscription bills nothing, so it never blocks a removal.
      if (!(code === "subscription_canceled" && after < before)) {
        // A refusal changed nothing. A timeout may have: put the old quantity back.
        if (code !== null) return { ok: false, reason: "charge_failed" };
        return restore("charge_failed");
      }
    }
  }
  try {
    await deps.store.put(slug, row);
  } catch {
    return after === before ? { ok: false, reason: "save_failed" } : restore("save_failed");
  }
  return { ok: true, quantity: after };
}
