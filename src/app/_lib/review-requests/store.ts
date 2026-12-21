import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { isDbError } from "@/lib/providers/db/errors";
import {
  isReviewCustomerId,
  normalizeReviewEmail,
  REVIEW_CUSTOMER_NAME_MAX,
  REVIEW_CUSTOMERS_MAX,
  REVIEW_REMINDER_AFTER_MS,
  reviewEmailOk,
} from "@/lib/providers/db/review-customers";
import { suppressionReasonsForMany } from "@/app/_lib/suppression/store";
import type { ReviewCustomerRow, SuppressionReason, ReviewCustomerSource, ReviewCustomersTable } from "@/lib/providers/db/types";
import { REVIEW_REQUESTS_ENABLED } from "./flag";
import { OWNER_STATEMENT } from "./copy";
import { reviewLinkFor } from "./link";
import { profileReviewUriFor } from "./profile-link";
import { memoryReviewCustomers } from "./memory";

/**
 * Issue #65: the owner's list of past customers for review requests. Growth
 * and Command only, on an active or past-due plan (as the gallery and the
 * offer banner), and only while REVIEW_REQUESTS_ENABLED is true. Foundation
 * never reaches it: the section does not render a form for it, and every
 * action here refuses it again on the server.
 *
 * WHAT AN ADD HOLDS. A name and an address the owner typed or uploaded, the
 * source, the account that added it, and the exact owner statement they
 * checked (`OWNER_STATEMENT`), stored on each row. No statement checked, no
 * row. Sending is not here: the cron (`./run.ts`) sends what is due, through
 * the outbound provider, whose send call checks the suppression list.
 */

const BACKEND = selectDataBackend();

export function reviewCustomersStore(): ReviewCustomersTable {
  return BACKEND === "postgres" ? storeDb().reviewCustomers : memoryReviewCustomers();
}

/** The plan half of the gate: Growth or Command, active or past due. */
export function reviewPlanAllows(subscription: Pick<SubscriptionRecord, "state" | "tier">): boolean {
  return (
    (subscription.state === "active" || subscription.state === "past_due") &&
    (subscription.tier === "growth" || subscription.tier === "command")
  );
}

export function reviewRequestsAvailable(subscription: Pick<SubscriptionRecord, "state" | "tier">, enabled = REVIEW_REQUESTS_ENABLED): boolean {
  return enabled && reviewPlanAllows(subscription);
}

export type ReviewAddRefusal = "unavailable" | "statement" | "invalid" | "empty" | "full" | "failed";

export type ReviewResult =
  | { readonly ok: true; readonly added: number; readonly duplicates: number }
  | { readonly ok: false; readonly reason: ReviewAddRefusal };

export interface ReviewStoreDeps {
  readonly table?: ReviewCustomersTable;
  readonly enabled?: boolean;
  readonly now?: Date;
  /** The profile's own review link, or null. Default: `profileReviewUriFor`. For tests. */
  readonly profileReviewUri?: (slug: string) => Promise<string | null>;
  /**
   * The suppression reasons on record for a page of addresses, in one call,
   * keyed by normalized address. Default: the suppression store's
   * `suppressionReasonsForMany`. For tests.
   */
  readonly suppressionReasons?: (emails: readonly string[]) => Promise<ReadonlyMap<string, readonly SuppressionReason[]>>;
}

/**
 * Adds customers for this tenant. `statementChecked` is the owner's box; the
 * stored statement is always `OWNER_STATEMENT`, never text from the request.
 */
export async function addReviewCustomers(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  input: {
    readonly customers: readonly { readonly name: string; readonly email: string }[];
    readonly source: ReviewCustomerSource;
    readonly statementChecked: boolean;
    readonly statedBy: string;
  },
  deps: ReviewStoreDeps = {},
): Promise<ReviewResult> {
  if (!reviewRequestsAvailable(subscription, deps.enabled)) return { ok: false, reason: "unavailable" };
  if (!input.statementChecked) return { ok: false, reason: "statement" };
  if (input.customers.length === 0) return { ok: false, reason: "empty" };
  const at = deps.now ?? new Date();
  const rows = [];
  for (const c of input.customers) {
    const name = c.name.trim();
    const email = normalizeReviewEmail(c.email);
    if (name.length < 1 || name.length > REVIEW_CUSTOMER_NAME_MAX || /[\r\n<>]/.test(name) || !reviewEmailOk(email)) return { ok: false, reason: "invalid" };
    rows.push({ name, email, source: input.source, statement: OWNER_STATEMENT, statedBy: input.statedBy, at });
  }
  const table = deps.table ?? reviewCustomersStore();
  try {
    const { added, duplicates } = await table.add(slug, rows);
    return { ok: true, added: added.length, duplicates };
  } catch (error) {
    if (isDbError(error) && error.kind === "conflict") return { ok: false, reason: "full" };
    if (isDbError(error) && error.kind === "invalid_request") return { ok: false, reason: "invalid" };
    return { ok: false, reason: "failed" };
  }
}

/** Takes a customer off before their request went out. Allowed on any plan, so an owner can always take a name back. */
export async function removeReviewCustomer(slug: string, id: string, deps: ReviewStoreDeps = {}): Promise<boolean> {
  if (!isReviewCustomerId(id)) return false;
  return (deps.table ?? reviewCustomersStore()).remove(slug, id);
}

/**
 * The owner withdraws the reminder (compliance ruling on #65, item 5: consent
 * is withdrawable). Allowed on any plan, like taking a name off.
 */
export async function cancelReviewReminder(slug: string, id: string, deps: ReviewStoreDeps = {}): Promise<boolean> {
  if (!isReviewCustomerId(id)) return false;
  return (deps.table ?? reviewCustomersStore()).cancelReminder(slug, id, deps.now ?? new Date());
}

/** What /account shows for one customer, from fixed words only. */
export type ReviewCustomerStatus =
  | { readonly kind: "waiting" }
  | { readonly kind: "expired" }
  | { readonly kind: "sending" }
  | { readonly kind: "sent"; readonly sentAt: string; readonly reminderDue: string }
  | { readonly kind: "reminder_canceled"; readonly sentAt: string }
  | { readonly kind: "reminded"; readonly sentAt: string; readonly remindedAt: string }
  | { readonly kind: "reminder_not_sent"; readonly sentAt: string }
  | { readonly kind: "unsubscribed" }
  /**
   * The address is on the suppression list (#65), whatever the send columns
   * say. No more mail goes to it, so nothing here implies a retry. `sentAt`
   * and `remindedAt` keep what did go out before it was suppressed.
   */
  | { readonly kind: "stopped"; readonly reason: SuppressionReason; readonly sentAt: string | null; readonly remindedAt: string | null }
  | { readonly kind: "failed" };

/** Which reason the owner sees when an address holds more than one: the strongest first. */
const REASON_ORDER: readonly SuppressionReason[] = ["complaint", "hard_bounce", "unsubscribe", "operator"];

/**
 * Lays the suppression list over one row's status. An address that is
 * suppressed shows as stopped whatever else is true of the row, except one
 * that expired unsent (nothing was ever going to go to it).
 *
 * PRIVACY. The suppression list is global: an event has no tenant, only a
 * source label, so nothing on it proves whose mail an unsubscribe, complaint or
 * bounce came from. An owner must never learn that a person unsubscribed from
 * another business, so every suppressed address shows the same generic
 * "Stopped." (`operator`'s label), whatever the list holds. The specific
 * labels stay in copy.ts for the day a tenant column can prove origin.
 */
export function stoppedStatus(row: ReviewCustomerRow, status: ReviewCustomerStatus, reasons: readonly SuppressionReason[]): ReviewCustomerStatus {
  if (status.kind === "expired") return status;
  if (!REASON_ORDER.some((r) => reasons.includes(r))) return status;
  return {
    kind: "stopped",
    reason: "operator",
    sentAt: row.requestOutcome === "sent" ? row.requestAt : null,
    remindedAt: row.reminderOutcome === "sent" ? row.reminderAt : null,
  };
}

/** The runner sends a request only within this long of the add (`./run.ts`). */
export const REVIEW_SEND_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function statusOf(row: ReviewCustomerRow, now: Date = new Date()): ReviewCustomerStatus {
  if (row.requestAt === null) return now.getTime() - new Date(row.addedAt).getTime() > REVIEW_SEND_WINDOW_MS ? { kind: "expired" } : { kind: "waiting" };
  if (row.requestOutcome === null) return { kind: "sending" };
  // A send refused as suppressed says only that the address is stopped, never why (see stoppedStatus).
  if (row.requestOutcome === "suppressed") return { kind: "stopped", reason: "operator", sentAt: null, remindedAt: null };
  if (row.requestOutcome === "failed") return { kind: "failed" };
  if (row.reminderCanceledAt !== null) return { kind: "reminder_canceled", sentAt: row.requestAt };
  if (row.reminderAt === null || row.reminderOutcome === null) {
    return { kind: "sent", sentAt: row.requestAt, reminderDue: new Date(new Date(row.requestAt).getTime() + REVIEW_REMINDER_AFTER_MS).toISOString() };
  }
  if (row.reminderOutcome === "sent") return { kind: "reminded", sentAt: row.requestAt, remindedAt: row.reminderAt };
  if (row.reminderOutcome === "suppressed") return { kind: "stopped", reason: "operator", sentAt: row.requestAt, remindedAt: null };
  return { kind: "reminder_not_sent", sentAt: row.requestAt };
}

export interface ReviewCustomerView {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly addedAt: string;
  readonly status: ReviewCustomerStatus;
  /** True while the request is not yet claimed: the owner may still take the name off. */
  readonly removable: boolean;
  /** True after the request was claimed and before the reminder was: the owner may still stop the reminder. */
  readonly reminderCancelable: boolean;
}

export type OwnerReviewView =
  | { readonly kind: "hidden" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly reviewUrl: string | null; readonly customers: readonly ReviewCustomerView[]; readonly max: number };

export async function ownerReviewView(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  deps: ReviewStoreDeps = {},
): Promise<OwnerReviewView> {
  const enabled = deps.enabled ?? REVIEW_REQUESTS_ENABLED;
  if (!enabled) return { kind: "hidden" };
  if (!reviewPlanAllows(subscription)) return { kind: "unavailable" };
  const table = deps.table ?? reviewCustomersStore();
  try {
    const [rows, placeId, profileUri] = await Promise.all([table.list(slug), table.placeIdOf(slug), (deps.profileReviewUri ?? profileReviewUriFor)(slug)]);
    // One batched read for the page (the floor and backfill checks once, not
    // per customer). A failed lookup fails the whole view (the "couldn't load"
    // line): never a list that hides a suppression.
    const lookup = deps.suppressionReasons ?? suppressionReasonsForMany;
    const reasons = rows.length === 0 ? new Map<string, readonly SuppressionReason[]>() : await lookup(rows.map((r) => r.email));
    return {
      kind: "ready",
      reviewUrl: reviewLinkFor(placeId, profileUri),
      max: REVIEW_CUSTOMERS_MAX,
      customers: rows.map((r) => {
        const status = stoppedStatus(r, statusOf(r, deps.now), reasons.get(normalizeReviewEmail(r.email)) ?? []);
        return {
          id: r.id, name: r.name, email: r.email, addedAt: r.addedAt, status,
          removable: r.requestAt === null,
          reminderCancelable:
            status.kind !== "stopped" && r.requestAt !== null && r.requestOutcome !== "suppressed" && r.requestOutcome !== "failed" && r.reminderAt === null && r.reminderCanceledAt === null,
        };
      }),
    };
  } catch {
    return { kind: "error" };
  }
}
