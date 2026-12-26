/**
 * The credit owed for a removed store add-on (ADR-0060). Removal takes the item
 * off with no proration, so nothing is invoiced, and the unused part goes on the
 * customer's Stripe balance. That is two writes, so the first also records what
 * is owed in the subscription's metadata, in the same request: both land or
 * neither does. Paying it is safe to repeat. One subscription item is removed
 * once, so the item's id names the credit: in the Idempotency-Key, which covers
 * requests close together, and in the balance transaction's metadata, which is
 * looked for first and covers any later repeat.
 *
 * A canceled subscription keeps its record: in test mode, writing to one made
 * Stripe add a proration for the plan's unused time.
 */

import { createHash } from "node:crypto";
import { BillingError } from "./errors";

const MARKER = /^shop_credit_(si_[A-Za-z0-9_]+)$/;
const OWED = /^([1-9][0-9]{0,8}):([a-z]{3})$/;
/** A subscriber's balance has a few transactions. Past this many pages nothing is added. */
const MAX_PAGES = 10;

/** The form field the removal request sets beside the item it deletes. */
export function shopCreditMarker(itemId: string, cents: number, currency: string): [string, string] {
  return [`metadata[shop_credit_${itemId}]`, `${cents}:${currency}`];
}

export function owesShopCredit(metadata: Readonly<Record<string, string>> | null | undefined): boolean {
  return Object.entries(metadata ?? {}).some(([key, value]) => MARKER.test(key) && value !== "");
}

export interface ShopCreditStripe {
  listBalance(customer: string, after: string | null): Promise<{ readonly data: readonly { readonly id: string; readonly metadata?: Readonly<Record<string, string>> | null | undefined }[]; readonly has_more: boolean }>;
  addCredit(customer: string, params: URLSearchParams, idempotencyKey: string): Promise<unknown>;
  clearMarker(subscriptionId: string, key: string): Promise<unknown>;
}

async function alreadyAdded(stripe: ShopCreditStripe, customer: string, itemId: string): Promise<boolean> {
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const list: Awaited<ReturnType<ShopCreditStripe["listBalance"]>> = await stripe.listBalance(customer, after);
    if (list.data.some((entry) => entry.metadata?.shop_item === itemId)) return true;
    if (!list.has_more) return false;
    after = list.data.at(-1)?.id ?? null;
    if (after === null) break;
  }
  throw new BillingError("malformed_response", "The customer's balance history could not be read to its end. No credit was added.");
}

/** Adds every credit the metadata still records, each once. Throws while one is still owed. */
export async function payShopCredits(
  stripe: ShopCreditStripe,
  sub: { readonly id: string; readonly status: string; readonly customer: string; readonly metadata: Readonly<Record<string, string>> | null | undefined },
): Promise<void> {
  for (const [key, value] of Object.entries(sub.metadata ?? {})) {
    const itemId = MARKER.exec(key)?.[1];
    if (itemId === undefined || value === "") continue;
    const owed = OWED.exec(value);
    if (owed === null) throw new BillingError("malformed_response", "A recorded store add-on credit could not be read. No credit was added.");
    if (!(await alreadyAdded(stripe, sub.customer, itemId))) {
      await stripe.addCredit(
        sub.customer,
        new URLSearchParams([
          ["amount", `-${owed[1]}`],
          ["currency", owed[2]!],
          ["metadata[shop_item]", itemId],
          ["metadata[subscription]", sub.id],
        ]),
        `cr_addon_credit_${createHash("sha256").update(["addon.credit.v1", sub.id, itemId].join("\n"), "utf8").digest("hex")}`,
      );
    }
    // The credit is on the balance. A marker left behind is found and cleared next time.
    if (sub.status === "canceled") continue;
    await stripe.clearMarker(sub.id, key).catch((error: unknown) => {
      if (!(error instanceof BillingError)) throw error;
    });
  }
}
