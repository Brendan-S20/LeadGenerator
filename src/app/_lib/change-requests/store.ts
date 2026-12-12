import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { ownerTimeZoneOf } from "@/app/_lib/accounts/tenant-state";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { TierId } from "@/lib/providers/billing";
import type { ChangeRequestRow, ChangeRequestsTable } from "@/lib/providers/db";
import { CHANGE_REQUEST_ALLOWANCE, businessDayDueDate, periodRange } from "./allowance";
import { memoryChangeRequests } from "./memory";

const BACKEND = selectDataBackend();

export const CHANGE_REQUEST_LIMIT_MESSAGE =
  "You've used this period's included site changes. We can take another request when the next period starts.";

/**
 * Issue #255: while the plan is paused the public site is offline (#251), so
 * no change is made and no turnaround is promised. Shown in place of the form
 * and as the refusal message. New owner copy: pending compliance approval.
 */
export const CHANGE_REQUEST_PAUSED_MESSAGE =
  "Your plan is paused, so we aren't taking site changes right now. You can send a request here once your plan turns back on.";

export function changeRequestStore(): ChangeRequestsTable {
  return BACKEND === "postgres" ? storeDb().changeRequests : memoryChangeRequests();
}

/** A request as the owner sees it: its due date while open, null once done (issue #63). */
export interface OwnerChangeRequestRow extends ChangeRequestRow {
  readonly dueAt: string | null;
}

export interface OwnerChangeRequestView {
  readonly tier: TierId;
  readonly allowance: (typeof CHANGE_REQUEST_ALLOWANCE)[TierId];
  readonly used: number;
  readonly periodLabel: string;
  readonly rows: readonly OwnerChangeRequestRow[];
}

export function changeRequestsAvailable(subscription: Pick<SubscriptionRecord, "state" | "tier">): boolean {
  return (subscription.state === "active" || subscription.state === "past_due") && subscription.tier !== null;
}

export async function ownerChangeRequestView(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  opts: { now?: Date; store?: ChangeRequestsTable } = {},
): Promise<OwnerChangeRequestView | null> {
  if (!changeRequestsAvailable(subscription)) return null;
  const now = opts.now ?? new Date();
  const tier = subscription.tier as TierId;
  const range = periodRange(tier, now);
  const store = opts.store ?? changeRequestStore();
  const [used, rows] = await Promise.all([store.countForTenant(slug, range), store.listForTenant(slug)]);
  const timeZone = await ownerTimeZoneOf(slug);
  const withDue = rows.map(
    (row): OwnerChangeRequestRow => ({
      ...row,
      dueAt: row.status === "done" ? null : businessDayDueDate(new Date(row.requestedAt), tier, timeZone).toISOString(),
    }),
  );
  return { tier, allowance: CHANGE_REQUEST_ALLOWANCE[tier], used, periodLabel: range.label, rows: withDue };
}

export type SubmitChangeRequestResult = { ok: true; row: ChangeRequestRow } | { ok: false; reason: "unavailable" | "paused" | "limit" };

export async function submitOwnerChangeRequest(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  input: { requestedBy: string; summary: string; pagePath: string; detail: string | null },
  opts: { now?: Date; store?: ChangeRequestsTable; paused?: boolean } = {},
): Promise<SubmitChangeRequestResult> {
  if (!changeRequestsAvailable(subscription)) return { ok: false, reason: "unavailable" };
  // Issue #255: a paused plan takes no request, so ops gets no due date for one.
  if (opts.paused === true) return { ok: false, reason: "paused" };
  const now = opts.now ?? new Date();
  const tier = subscription.tier as TierId;
  const store = opts.store ?? changeRequestStore();
  const range = periodRange(tier, now);
  const used = await store.countForTenant(slug, range);
  if (used >= CHANGE_REQUEST_ALLOWANCE[tier].limit) return { ok: false, reason: "limit" };
  const row = await store.insert(slug, { ...input, requestedAt: now });
  return { ok: true, row };
}
