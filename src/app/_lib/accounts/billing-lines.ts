import { tierById } from "@/lib/providers/billing";
import type { SubscriptionInspection, WaitingBill } from "@/lib/providers/billing";
import type { ReceiptLine, SubscriptionRecord } from "@/app/_lib/billing/store";
import {
  ACCOUNT_ACTIVE_LIVE,
  ACCOUNT_STATE_COPY,
  AFTER_LAST_RETRY,
  CANCEL_BUTTON_FINE_PRINT,
  CANCEL_BUTTON_FINE_PRINT_PAUSED,
  CANCEL_FINE_PRINT_BILL_UNKNOWN,
  canceledBillLine,
  cancelFinePrintPlanBill,
  cancelFinePrintSeparateBill,
  PAST_DUE_NO_RETRY,
  PORTAL_UPDATE_CHARGES_OPEN_INVOICE,
  pastDueRetryLine,
  receiptRowLive,
  receiptRowLiveNoTier,
} from "./copy";
import { canceledSiteLine, noticeDate, RECEIPT_NOTICE } from "./notices";

/**
 * Which account page line renders, for the live billing lines and the
 * past-due control (docs/03 INV-28, "Ruling 2026-09-27 (sprint hh), the live
 * billing lines and the past-due control"; docs/copy-funnel-spec.md 6.1 and
 * 6.2). Pure: the page does the reads and hands them in.
 *
 * THE KEY. Each mode-worded line is chosen by its own object's live flag: the
 * subscription record's for the active state line and the renewal line, each
 * receipt's for its own row. Never BILLING_LIVE_ENABLED, the key prefix,
 * NODE_ENV or the host. A missing flag (null) renders NEITHER version of that
 * line, and only that line: the cancel control and its line, DISCLOSURE_FEE,
 * DISCLOSURE_GBP, the past-due line and the update-card button never wait on
 * the flag (condition (b)). A test record never renders a live line.
 */

/** The provider read the page made: an inspection, or unknown (no session, a failed or refused read, a field missing). */
export type BillingRead = { readonly kind: "read"; readonly inspection: SubscriptionInspection } | { readonly kind: "unknown" };

/**
 * A runtime guard, kept on purpose now that the provider's type requires the
 * three sprint hh fields: an adapter's answer crosses no zod schema, so a
 * value missing one (a mapping bug, a stale double) must still read as
 * unknown, never as "no charge" or "no retry". True when `live` is a boolean
 * and neither date field is undefined.
 */
export function isFullInspection(inspection: SubscriptionInspection): boolean {
  return typeof inspection.live === "boolean" && inspection.nextChargeAt !== undefined && inspection.nextPaymentAttemptAt !== undefined;
}

/** 6.1, the active state line: live A for a live record, the shipped test line for a test record, nothing without a flag. */
export function activeStateLine(live: boolean | null): string | null {
  if (live === true) return ACCOUNT_ACTIVE_LIVE;
  if (live === false) return ACCOUNT_STATE_COPY.active;
  return null;
}

const NEXT_CHARGE_TEMPLATE = entry("next_charge_line.scheduled");
const PAID_LINE_LIVE = entry("paid_line.live");

function entry(key: string): string {
  const found = RECEIPT_NOTICE.entries.find(([k]) => k === key);
  if (!found) throw new Error(`the pinned receipt has no ${key}`);
  return found[1];
}

/** "Next charge: {date}.", filled from the pinned receipt's own `next_charge_line.scheduled`, so the page and the email are byte-equal. */
export function nextChargeLine(nextChargeAt: Date, now: Date = new Date(), timeZone?: string): string {
  return NEXT_CHARGE_TEMPLATE.replace("{next_charge_on}", noticeDate(nextChargeAt, now, timeZone));
}

export interface RenewalInput {
  readonly record: Pick<SubscriptionRecord, "state" | "live" | "currentPeriodEnd">;
  readonly read: BillingRead | null;
  /** Paused, or the pause read failed: no renewal line of either mode. */
  readonly hideRenewal: boolean;
  readonly now?: Date;
  /** The business's own zone (`ownerTimeZone`, ADR-0033). Eastern when absent. */
  readonly timeZone?: string;
}

/**
 * The renewal line in the published panel. Test record: the shipped
 * synthetic line from `currentPeriodEnd`, hidden while paused or when the
 * pause read failed (unchanged). Live record: "Next charge: {date}." from the
 * provider's `nextChargeAt` through `noticeDate`, never computed, and dropped
 * when no charge is scheduled, collection is paused, a cancel is scheduled,
 * the plan is past due (6.2 owns the date then) or the read failed. No flag:
 * neither.
 */
export function renewalLine(input: RenewalInput): string | null {
  const { record, read, hideRenewal } = input;
  if (record.live === false) {
    if (!record.currentPeriodEnd || hideRenewal) return null;
    return `Next renewal (synthetic, test mode): ${new Date(record.currentPeriodEnd).toLocaleDateString()}`;
  }
  if (record.live !== true) return null;
  if (hideRenewal || record.state !== "active" || !read || read.kind !== "read") return null;
  const { inspection } = read;
  if (inspection.paused || inspection.cancelScheduled || !inspection.nextChargeAt) return null;
  return nextChargeLine(inspection.nextChargeAt, input.now, input.timeZone);
}

/** Brendan's after-last-retry setting, injectable for the tests. */
export type AfterLastRetry = (typeof AFTER_LAST_RETRY)["setting"];

/**
 * 6.2's state line for a past-due plan, three branches from the provider:
 *   a retry date     the retry line with the date ("by" only once the gg5 proof pre-approves it);
 *   no retry         "Your last payment didn't go through.";
 *   read failed      the shipped line.
 * The last two render only while the after-last-retry setting is cancel or
 * unpaid, where a plan still past due has a retry left; under left past due,
 * or while it is undecided (null), they drop. Not keyed on the live flag.
 */
export function pastDueLine(
  read: BillingRead | null,
  setting: AfterLastRetry = AFTER_LAST_RETRY.setting,
  now: Date = new Date(),
  chargesOnUpdate: boolean = PORTAL_UPDATE_CHARGES_OPEN_INVOICE,
  timeZone?: string,
): string | null {
  const shortWindow = setting === "cancel" || setting === "unpaid";
  if (read && read.kind === "read") {
    const retry = read.inspection.nextPaymentAttemptAt;
    if (retry) return pastDueRetryLine(noticeDate(retry, now, timeZone), chargesOnUpdate ? "by" : "on");
    return shortWindow ? PAST_DUE_NO_RETRY : null;
  }
  return shortWindow ? ACCOUNT_STATE_COPY.past_due : null;
}

/** One receipt row as the account page renders it. `testMarker`: the row is the test line, with its TEST marker. */
export interface ReceiptRowView {
  readonly key: string;
  readonly testMarker: boolean;
  readonly text: string;
}

/**
 * One receipt row, chosen by THAT receipt's own flag, so a tenant with test
 * history and a live plan sees each row truthfully.
 *   live: "Paid {amount_paid} on {paid_on}, {tier_name} plan." from the
 *         invoice's own amount and its own price's tier; "Paid {amount_paid}
 *         on {paid_on}." (the receipt's `paid_line.live`) when that price
 *         maps to no tier.
 *   test: the shipped "TEST {date}, {Tier} plan, ${price}.00".
 *   none: no row.
 */
export function receiptRow(receipt: ReceiptLine, now: Date = new Date(), timeZone?: string): ReceiptRowView | null {
  const live = receipt.live ?? null;
  if (live === false) {
    const tier = receipt.tier ? tierById(receipt.tier) : null;
    if (!tier) return null;
    // The price the test checkout recorded; an invoice row has only its tier's.
    const price = receipt.type === "checkout.completed" ? receipt.priceUsd : tier.priceUsd;
    return { key: receipt.key, testMarker: true, text: `${new Date(receipt.at).toLocaleDateString()}, ${tier.name} plan, $${price}.00` };
  }
  if (live !== true || receipt.type !== "invoice.paid") return null;
  if (receipt.currency !== "usd" || !Number.isInteger(receipt.amountPaidCents) || receipt.amountPaidCents < 0) return null;
  const amountPaid = `$${(receipt.amountPaidCents / 100).toFixed(2)}`;
  const paidOn = noticeDate(new Date(receipt.at), now, timeZone);
  const text = receipt.tier ? receiptRowLive(amountPaid, paidOn, tierById(receipt.tier).name) : receiptRowLiveNoTier(amountPaid, paidOn);
  return { key: receipt.key, testMarker: false, text };
}

/** Every receipt row that renders, in the record's order. */
export function receiptRows(receipts: readonly ReceiptLine[], now: Date = new Date(), timeZone?: string): ReceiptRowView[] {
  return receipts.map((r) => receiptRow(r, now, timeZone)).filter((r): r is ReceiptRowView => r !== null);
}

/** The pinned receipt's `paid_line.live`, for the test that proves the no-tier row is it. */
export const RECEIPT_PAID_LINE_LIVE = PAID_LINE_LIVE;

/**
 * Issue #52: while the plan is set to cancel at the end of the paid period,
 * the approved `site_line.takedown_scheduled` line with Stripe's `cancel_at`
 * date. Null without a read, or with no cancel scheduled; a failed read says
 * nothing and the cancel button stays, since a repeat click is answered
 * unchanged.
 */
export function scheduledCancelLine(read: BillingRead | null, now: Date, timeZone: string): string | null {
  if (!read || read.kind !== "read" || !read.inspection.cancelScheduled || !read.inspection.cancelAt) return null;
  return canceledSiteLine({ kind: "takedown_scheduled", offOn: read.inspection.cancelAt }, now, timeZone);
}

/** The provider's answer on the unpaid bill, or unknown when the read failed. */
export type BillRead = WaitingBill | { readonly kind: "unknown" };

/** A bill's amount as the owner reads it, in the receipts' form. */
export function billAmount(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * The line under the cancel button. A bill is named only when it is the one
 * charge left, so "After that, you are not charged again" stays true; any
 * other bill, a failed read, or a bill beside a site that is already offline
 * (whose "stay up" would be false) takes the line that names no amount.
 */
export function cancelFinePrint(bill: BillRead, siteOffline: boolean, now: Date, timeZone: string): string {
  if (bill.kind === "none") return siteOffline ? CANCEL_BUTTON_FINE_PRINT_PAUSED : CANCEL_BUTTON_FINE_PRINT;
  if (siteOffline || bill.kind === "unclear" || bill.kind === "unknown") return CANCEL_FINE_PRINT_BILL_UNKNOWN;
  const amount = billAmount(bill.amountCents);
  const endDate = noticeDate(bill.planEndsAt, now, timeZone);
  return bill.kind === "plan" ? cancelFinePrintPlanBill(amount, noticeDate(bill.periodStart, now, timeZone), endDate) : cancelFinePrintSeparateBill(amount, endDate);
}

/** The line added once a cancel is scheduled: only for the one bill still to be charged. */
export function afterCancelBillLine(bill: BillRead): string | null {
  return bill.kind === "plan" || bill.kind === "separate" ? canceledBillLine(billAmount(bill.amountCents)) : null;
}
