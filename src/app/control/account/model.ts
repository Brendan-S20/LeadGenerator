import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { receiptRows, renewalLine, type AfterLastRetry, type BillingRead, type ReceiptRowView } from "@/app/_lib/accounts/billing-lines";
import { PAUSE_UNKNOWN, pauseOfRead, type PauseRead } from "@/app/_lib/accounts/tenant-state";
import { stateLine, type AccountDisplayState, type ClaimedFactsState } from "./status";

/**
 * What the account page shows, from the two things it reads: the
 * subscription record (with its own live flag) and the provider read. Pure,
 * so the page and its tests compose the lines one way (docs/03 INV-28,
 * "Ruling 2026-09-27 (sprint hh), the live billing lines and the past-due
 * control").
 */
export interface AccountModel {
  readonly displayState: AccountDisplayState;
  readonly pause: PauseRead | null;
  readonly line: string | null;
  readonly renewal: string | null;
  readonly receiptRows: readonly ReceiptRowView[];
}

/**
 * `facts` is the confirm step's gate kind (KK6-F2), read only by the claimed
 * line. `timeZone` is the business's own (`ownerTimeZone`, ADR-0033), for
 * every date the page states; Eastern when absent. `billLetGo` is
 * `lastBillLetGoOf`, for the canceled line only.
 */
export function accountModel(
  subscription: SubscriptionRecord,
  read: BillingRead | null,
  now: Date,
  afterLastRetry?: AfterLastRetry,
  facts?: ClaimedFactsState,
  timeZone?: string,
  billLetGo?: boolean,
): AccountModel {
  // Only an active plan can be paused (an operator pause, slice 6d); a
  // failed read is unknown, and the page then claims neither paused nor active.
  const pause = subscription.state === "active" && read ? pauseOfRead(read) : null;
  const displayState: AccountDisplayState = pause === PAUSE_UNKNOWN ? "unknown" : pause ? "paused" : subscription.state;
  return {
    displayState,
    pause,
    line: stateLine(displayState, {
      live: subscription.live,
      read,
      now,
      ...(afterLastRetry !== undefined ? { afterLastRetry } : {}),
      ...(facts !== undefined ? { facts } : {}),
      ...(billLetGo !== undefined ? { billLetGo } : {}),
      ...(timeZone !== undefined ? { timeZone } : {}),
    }),
    renewal: renewalLine({ record: subscription, read, hideRenewal: pause !== null, now, ...(timeZone !== undefined ? { timeZone } : {}) }),
    receiptRows: receiptRows(subscription.receipts, now, timeZone),
  };
}
