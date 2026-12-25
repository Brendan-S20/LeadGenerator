/**
 * Shop refunds noted with no order (`evt_unmatched_` rows). The webhook alerts
 * on each at once, under an hourly limit; this counts every one received in the
 * window, so one that was held or unsent is still reported. Runs with
 * `/api/cron/unnotified`. The counts are whole; only the event ids written to
 * the log are capped, taken an account at a time so that one account with many
 * cannot push the others off the list.
 */

import { appStandingOrderStore } from "@/app/_lib/shop/orders-wiring";
import { shopEnabled } from "@/app/_lib/shop/flag";
import type { ShopOrderStore } from "@/lib/providers/db/shop-orders";
import { alertProductionError, type ErrorAlertInput, type ErrorAlertOutcome } from "./error-alert";

/** The run is every 6 hours, so a day covers three runs that failed before it. */
export const SHOP_REFUND_REPORT_HOURS = 24;
export const SHOP_REFUND_LISTED_IDS = 100;

export interface ShopRefundSummaryDeps {
  readonly store: () => ShopOrderStore | null;
  readonly enabled: () => boolean;
  readonly now: () => Date;
  readonly alert: (input: ErrorAlertInput) => Promise<ErrorAlertOutcome>;
  readonly log: (line: string) => void;
}

export type ShopRefundSummaryOutcome =
  | { readonly status: "none_unmatched" }
  | { readonly status: "unavailable" | "read_failed" }
  | { readonly status: ErrorAlertOutcome["status"]; readonly count: number; readonly accounts: number };

export function defaultShopRefundSummaryDeps(): ShopRefundSummaryDeps {
  return { store: appStandingOrderStore, enabled: shopEnabled, now: () => new Date(), alert: (input) => alertProductionError(input), log: (line) => console.error(line) };
}

/** Up to `SHOP_REFUND_LISTED_IDS` ids: each account's first, then each account's second, and so on. */
function listed(byAccount: ReadonlyMap<string, readonly string[]>): string[] {
  const out: string[] = [];
  let queues = [...byAccount.values()];
  for (let i = 0; queues.length > 0 && out.length < SHOP_REFUND_LISTED_IDS; i++) {
    for (const ids of queues.slice(0, SHOP_REFUND_LISTED_IDS - out.length)) out.push(ids[i]!);
    queues = queues.filter((ids) => ids.length > i + 1);
  }
  return out;
}

export async function runShopRefundSummaryAlert(deps: ShopRefundSummaryDeps = defaultShopRefundSummaryDeps()): Promise<ShopRefundSummaryOutcome> {
  let rows: readonly { eventId: string; accountId: string }[];
  try {
    const store = deps.store();
    if (!store) return { status: "none_unmatched" };
    rows = await store.unmatchedRefunds(new Date(deps.now().getTime() - SHOP_REFUND_REPORT_HOURS * 3_600_000));
  } catch (error) {
    deps.log(`[ops] shop unmatched refund check could not read: ${error instanceof Error ? error.name : "unknown"}`);
    // With the shop off, its tables may not be there; that must not fail the other checks in this run.
    return { status: deps.enabled() ? "read_failed" : "unavailable" };
  }
  if (rows.length === 0) return { status: "none_unmatched" };
  const byAccount = new Map<string, string[]>();
  for (const r of rows) {
    const ids = byAccount.get(r.accountId);
    if (ids) ids.push(r.eventId);
    else byAccount.set(r.accountId, [r.eventId]);
  }
  const ids = listed(byAccount);
  deps.log(`[ops] shop refunds with no order: ${rows.length} from ${byAccount.size} account(s); ${ids.length} listed: ${ids.join(", ")}`);
  const sent = await deps.alert({ failure: "shop_refund_summary", route: "/api/cron/unnotified", slug: null, error: "unmatched", refunds: rows.length, accounts: byAccount.size });
  return { status: sent.status, count: rows.length, accounts: byAccount.size };
}

export function shopRefundSummaryStatusOf(outcome: ShopRefundSummaryOutcome): number {
  return ["read_failed", "no_recipient", "no_sender", "send_failed"].includes(outcome.status) ? 500 : 200;
}
