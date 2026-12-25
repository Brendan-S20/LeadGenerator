/**
 * Paid orders whose owner email is still unsent: a send that failed, was
 * refused, or whose process died after claiming it. Nothing is resent, so an
 * email cannot go twice; the operator is told. Runs with `/api/cron/unnotified`.
 * The alert names one tenant at most, with how many orders and shops are
 * affected; order ids go to the log. No buyer detail is read. The window runs
 * from when the order was recorded, so a late delivery is still reported.
 */

import { appStandingOrderStore } from "@/app/_lib/shop/orders-wiring";
import { shopEnabled } from "@/app/_lib/shop/flag";
import type { ShopOrderStore } from "@/lib/providers/db/shop-orders";
import { alertProductionError, type ErrorAlertInput, type ErrorAlertOutcome } from "./error-alert";

/** Long enough for Stripe's first redeliveries. */
export const SHOP_EMAIL_GRACE_MINUTES = 60;
/** The run is every 6 hours, so one unsent order is reported for two days. */
export const SHOP_EMAIL_REPORT_HOURS = 48;

export interface ShopEmailAlertDeps {
  readonly store: () => ShopOrderStore | null;
  readonly enabled: () => boolean;
  readonly now: () => Date;
  readonly alert: (input: ErrorAlertInput) => Promise<ErrorAlertOutcome>;
  readonly log: (line: string) => void;
}

export type ShopEmailAlertOutcome =
  | { readonly status: "none_unsent" }
  | { readonly status: "unavailable" | "read_failed" }
  | { readonly status: ErrorAlertOutcome["status"]; readonly count: number };

export function defaultShopEmailAlertDeps(): ShopEmailAlertDeps {
  return { store: appStandingOrderStore, enabled: shopEnabled, now: () => new Date(), alert: (input) => alertProductionError(input), log: (line) => console.error(line) };
}

export async function runShopOwnerEmailAlert(deps: ShopEmailAlertDeps = defaultShopEmailAlertDeps()): Promise<ShopEmailAlertOutcome> {
  let rows: readonly { id: string; tenantSlug: string }[];
  try {
    const store = deps.store();
    if (!store) return { status: "none_unsent" };
    const now = deps.now().getTime();
    rows = await store.unsentOwnerEmails(new Date(now - SHOP_EMAIL_REPORT_HOURS * 3_600_000), new Date(now - SHOP_EMAIL_GRACE_MINUTES * 60_000));
  } catch (error) {
    deps.log(`[ops] shop owner email check could not read: ${error instanceof Error ? error.name : "unknown"}`);
    // With the shop off, its tables may not be there; that must not fail the other checks in this run.
    return { status: deps.enabled() ? "read_failed" : "unavailable" };
  }
  if (rows.length === 0) return { status: "none_unsent" };
  deps.log(`[ops] shop owner email unsent for ${rows.length} order(s): ${rows.slice(0, 20).map((r) => r.id).join(", ")}`);
  const shops = new Set(rows.map((r) => r.tenantSlug)).size;
  const sent = await deps.alert({ failure: "shop_owner_email", route: "/api/cron/unnotified", slug: rows[0]!.tenantSlug, error: "unsent", orders: rows.length, shops });
  return { status: sent.status, count: rows.length };
}

export function shopEmailStatusOf(outcome: ShopEmailAlertOutcome): number {
  return ["read_failed", "no_recipient", "no_sender", "send_failed"].includes(outcome.status) ? 500 : 200;
}
