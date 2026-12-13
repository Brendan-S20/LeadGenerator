import { isDeepStrictEqual } from "node:util";
import { BusinessLocation, extraLocationIntervals, type LocationSpan } from "@/lib/locations";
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

/**
 * The quantity the saved rows call for now: the intervals still open. Not "at"
 * a moment, so a change stamped in the same second, or by a clock a little
 * ahead, is still counted.
 */
export const extraQuantity = (spans: readonly LocationSpan[]): number => extraLocationIntervals(spans).filter((i) => i.to === null).length;

/** Whether the store now holds exactly `row` (its id and tenant id are the store's own). */
function isSaved(rows: readonly BusinessLocation[], row: BusinessLocation): boolean {
  // Times by instant: the database writes them in its own format.
  const instant = (t: string | undefined) => (t === undefined ? undefined : Date.parse(t));
  const bare = (l: BusinessLocation) => {
    const p = BusinessLocation.parse(l);
    return { ...p, id: "", tenantId: "", confirmedAt: instant(p.confirmedAt), removedAt: instant(p.removedAt) };
  };
  return rows.some((l) => isDeepStrictEqual(bare(l), bare(row)));
}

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
   * `save_failed`: the store was read back, the row is not there, and the
   * quantity was put back.
   * `reconcile`: what was saved, or the quantity at the provider, is not
   * known to agree. Someone has to look.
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
  deps: { readonly store: Pick<LocationsStore, "history" | "list" | "commit">; readonly billing: ExtraLocationBilling },
): Promise<ChargedChangeResult> {
  const at = new Date(Math.floor(args.now.getTime() / 1000) * 1000);
  const row: BusinessLocation =
    args.row.status === "removed"
      ? { ...args.row, removedAt: at.toISOString(), removedBy: args.by }
      : args.row.status === "confirmed"
        ? { ...args.row, confirmedAt: at.toISOString(), confirmedBy: args.by }
        : args.row;
  const spans = await deps.store.history(slug);
  const before = extraQuantity(spans);
  const after = extraQuantity(spansAfter(spans, row, at));
  const set = (quantity: number) => deps.billing.setExtraLocationQuantity({ sessionId: args.sessionId, quantity, at });
  const restore = async (reason: "charge_failed" | "save_failed"): Promise<ChargedChangeResult> => {
    try {
      await set(before);
      return { ok: false, reason };
    } catch {
      return { ok: false, reason: "reconcile" };
    }
  };

  let billed = false;
  if (after !== before) {
    try {
      await set(after);
      billed = true;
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
    await deps.store.commit(slug, row, at);
  } catch {
    // A failed call may still have saved: read before saying it did not.
    let saved: boolean;
    try {
      saved = isSaved(await deps.store.list(slug), row);
    } catch {
      return { ok: false, reason: "reconcile" };
    }
    if (!saved) return billed ? restore("save_failed") : { ok: false, reason: "save_failed" };
  }
  return { ok: true, quantity: after };
}
