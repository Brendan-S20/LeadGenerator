import type { SubscriptionState } from "@/app/_lib/billing/state";
import { defaultStoreRoot, loadSubscription, type StoreRoot } from "@/app/_lib/billing/store";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { TenantStatus } from "@/lib/providers/db/types";

/**
 * The status-aware customer accessor. ADR-0014 condition 1, sprint
 * 2026-09-28-jj.
 *
 * `tenants` holds unsold prospects and paying customers in one table, so any
 * question that means "customers" (a count, a billing sweep, a metric, a
 * mailing list) must carry a predicate that excludes prospects. That predicate
 * lives in exactly two places, which agree by test:
 *
 *   - the database: `is_customer(tenant_status, text)` and the
 *     `customer_tenants` view over it (0019). SQL that means customers reads
 *     the view, never `tenants`.
 *   - here: `isCustomer`, and `customerStatusOf(slug)`, the one read a
 *     request path uses to ask whether a tenant is a customer.
 *
 * A customer is a tenant whose status has left `preview`, or whose
 * subscription state is anything but `none`. The second clause is not
 * optional: no code moves `tenants.status` off `preview` today, because claim
 * records itself on the subscription (state `claimed`), so a claimed or paying
 * tenant still reads `status = 'preview'`. A predicate on status alone would
 * call every paying customer a prospect.
 *
 * There is no cross-tenant list here on purpose. Listing tenants is fenced to
 * the operator console (src/app/_lib/ops/fence.test.ts); a console count of
 * customers applies `isCustomer` to rows it already reads there.
 */

const BACKEND = selectDataBackend();

/** Where a tenant is in its lifecycle, as a customer query sees it. */
export type CustomerStage =
  /** Operator-created preview; nobody asked for anything. Never a customer. */
  | "prospect"
  /** Claimed through the magic link; no checkout yet. */
  | "claimed"
  /** Subscribed and paying, current or in retry. */
  | "subscribed"
  /** Subscribed once, now canceled. Still a customer: their billing history is theirs. */
  | "canceled"
  /** A tenant status past `preview` with no subscription record (publishing, live, paused, offboarding, closed). */
  | "lifecycle";

export interface CustomerStatus {
  readonly slug: string;
  /** Null when the backend holds no tenant row for the slug (files mode has no status column; see below). */
  readonly tenantStatus: TenantStatus | null;
  readonly subscriptionState: SubscriptionState;
  readonly isCustomer: boolean;
  readonly stage: CustomerStage;
}

/**
 * The one customer predicate, the mirror of 0019's `is_customer`. A tenant
 * status of null (no row) counts as `preview`: a slug the database does not
 * know is not a customer on that evidence alone.
 */
export function isCustomer(tenantStatus: TenantStatus | null, subscriptionState: SubscriptionState): boolean {
  return (tenantStatus ?? "preview") !== "preview" || subscriptionState !== "none";
}

export function customerStage(tenantStatus: TenantStatus | null, subscriptionState: SubscriptionState): CustomerStage {
  switch (subscriptionState) {
    case "claimed":
      return "claimed";
    case "active":
    case "past_due":
      return "subscribed";
    case "canceled":
      return "canceled";
    case "none":
      return (tenantStatus ?? "preview") === "preview" ? "prospect" : "lifecycle";
  }
}

/**
 * Whether one tenant is a customer, and at what stage. Tenant keyed: it reads
 * this slug's tenant row and subscription record and nothing else.
 *
 * Files mode has no tenant status (a prospect is a directory), so the status
 * reads `preview` and the subscription record decides, which is also what
 * decides in postgres today (see the module comment).
 */
export async function customerStatusOf(slug: string, root: StoreRoot = defaultStoreRoot()): Promise<CustomerStatus> {
  const tenantStatus: TenantStatus | null =
    BACKEND === "postgres" ? ((await storeDb().tenants.getBySlug(slug))?.status ?? null) : "preview";
  const { state } = await loadSubscription(slug, root);
  return {
    slug,
    tenantStatus,
    subscriptionState: state,
    isCustomer: isCustomer(tenantStatus, state),
    stage: customerStage(tenantStatus, state),
  };
}
