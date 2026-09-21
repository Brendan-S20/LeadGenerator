import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TierId } from "@/lib/providers/billing";
import type { SubscriptionState } from "./state";

/**
 * The subscription record, one per slug: `data/subscriptions/<slug>.json`.
 *
 * This IS the tenant record CLAUDE.md's sprint brief refers to: the one place
 * that carries claim, subscription and publish state together, mirroring how
 * `src/app/_lib/sites/store.ts` is the site record. Phase 1 has no database
 * (ADR-0001's stated gap, same as every other Phase 1 store in this repo), so
 * this is a gitignored JSON file, read and written only from Node, never the
 * Edge middleware.
 *
 * MULTI-INSTANCE WARNING, same posture as `sites/store.ts` and ADR-0012
 * decision 5: on a multi-instance deployment this file is not shared across
 * processes, and a webhook landing on instance B will not see a claim written
 * on instance A. Phase 2 replaces this with a `subscriptions` table (or a
 * `tenants` row) in Postgres before anything multi-instance ships. Pointing
 * this root at a shared volume is not that fix.
 *
 * ## Billing anchor day
 * A data-modeling decision this sprint had to make with no source in the
 * brief, so it is documented here rather than left implicit: the anchor day
 * is the calendar day-of-month of first activation (`startedAt`), clamped to
 * 1-28 so month-length arithmetic never has to decide what "the 31st" means
 * in February. `currentPeriodEnd` is the anchor day one calendar month after
 * the period it was last set from. A real renewal cron would recompute it
 * monthly; Phase 1 sets it once at `checkout.completed` and again at any
 * future reactivation, which is honest because nothing here claims to have
 * actually billed a second month.
 */

export interface StoreRoot {
  subscriptionsRoot: string;
}

export function defaultStoreRoot(): StoreRoot {
  return {
    subscriptionsRoot: process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR ?? join(process.cwd(), "data/subscriptions"),
  };
}

export interface ReceiptLine {
  readonly key: string;
  readonly type: "checkout.completed";
  readonly at: string;
  readonly tier: TierId;
  readonly priceUsd: number;
  readonly test: true;
}

export interface SubscriptionRecord {
  slug: string;
  state: SubscriptionState;
  ownerEmail: string | null;
  accountId: string | null;
  claimedAt: string | null;
  tier: TierId | null;
  startedAt: string | null;
  billingAnchorDay: number | null;
  currentPeriodEnd: string | null;
  canceledAt: string | null;
  /** Set once, the first time this slug ever reaches "active". Never cleared
   * on cancel: it is a historical fact, "this tenant was published starting
   * on X", not a live flag. Current live status is `state === "active"`. */
  publishedAt: string | null;
  /** The billing provider's checkout session id behind the current or most
   * recent subscription. The fake's `cancelSubscription`/`failPayment` are
   * keyed by session id, not tenant slug (`src/lib/providers/billing/fake.ts`),
   * so this is what the cancel action and a fail-payment simulation call
   * back with. */
  activeSessionId: string | null;
  /** Idempotency ledger for webhook-shaped events: `${type}:${sessionId}:
   * ${occurredAt}`, derived from the event's own content rather than a
   * provider-assigned id, since `BillingEvent` carries none. */
  processedEventKeys: string[];
  receipts: ReceiptLine[];
}

export function emptySubscription(slug: string): SubscriptionRecord {
  return {
    slug,
    state: "none",
    ownerEmail: null,
    accountId: null,
    claimedAt: null,
    tier: null,
    startedAt: null,
    billingAnchorDay: null,
    currentPeriodEnd: null,
    canceledAt: null,
    publishedAt: null,
    activeSessionId: null,
    processedEventKeys: [],
    receipts: [],
  };
}

function file(slug: string, root: StoreRoot): string {
  return join(root.subscriptionsRoot, `${slug}.json`);
}

export function loadSubscription(slug: string, root: StoreRoot = defaultStoreRoot()): SubscriptionRecord {
  const f = file(slug, root);
  if (!existsSync(f)) return emptySubscription(slug);
  return JSON.parse(readFileSync(f, "utf8")) as SubscriptionRecord;
}

export function saveSubscription(record: SubscriptionRecord, root: StoreRoot = defaultStoreRoot()): void {
  mkdirSync(root.subscriptionsRoot, { recursive: true });
  writeFileSync(file(record.slug, root), JSON.stringify(record, null, 2), "utf8");
}

/** Day-of-month of `date`, clamped so the anchor never lands on the 29th,
 * 30th or 31st, which is what keeps `addOneMonthClamped` simple. */
export function anchorDayFrom(date: Date): number {
  return Math.min(date.getUTCDate(), 28);
}

/** Advances `date` by one calendar month, landing on `anchorDay` in UTC. */
export function addOneMonthClamped(date: Date, anchorDay: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, anchorDay));
}
