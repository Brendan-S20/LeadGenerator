import { findAccountById } from "@/app/_lib/accounts/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadPublishedTenantSlugs } from "@/app/_lib/ops/published-tenants";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { loadProspect } from "@/app/_lib/sites/store";
import { sendLeadReceivedEmail, transactionalEmailFromEnv } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import { hasDeliveryMethods, hasOwnerMethods, leadStore, type LeadDeliveryStore, type LeadOwnerStore, type LeadStore } from "./store";

/**
 * LF3 delivery (ADR-0028 decision 6; compliance ll3 LF3 and ll4 switch-on
 * item 1). A stored request is emailed to the tenant owner as
 * `lead_received` and nowhere else:
 *
 *   - THE RECIPIENT is the owner's ACCOUNT address, read from the account the
 *     tenant's subscription names (`defaultOwnerAccountAddress`), and nothing
 *     else: never the claim form's `ownerEmail`, never the requester. No
 *     account, no send. The provider's gate refuses a `to` equal to the
 *     requester's address besides.
 *   - THE SENDER is the transactional one (`transactionalEmailFromEnv`), through
 *     `sendLeadReceivedEmail`, whose parameter is a `TransactionalEmail`, so no
 *     outbound provider can carry it (INV-8, LF7).
 *   - THE FIRST ATTEMPT runs in `after()` once the visitor has the sent page
 *     (`handler.ts`). A delivered request is stamped `notified_at`; every
 *     attempt counts in `notify_attempts`.
 *   - THE RETRIES: `/api/cron/leads-notify`, every 15 minutes, tries each
 *     undelivered request again until four attempts in all (the first plus
 *     three retries). It leaves alone a request under 5 minutes old, which its
 *     own first attempt is still handling. After that, /ops shows it, count and
 *     age only.
 *
 * With LEAD_CAPTURE_LIVE false no form is live, nothing is stored, and so
 * nothing here ever has a row to send.
 */

export const LEAD_NOTIFY_MAX_ATTEMPTS = 4;
export const LEAD_RETRY_EVERY_MINUTES = 15;
export const LEAD_RETRY_MIN_AGE_MS = 5 * 60 * 1000;

export const CONTROL_DOMAIN = process.env.CONTROL_DOMAIN?.trim().toLowerCase() || "customerready.app";

export interface LeadDeliveryDeps {
  /** With the owner methods too: the email says "See your requests in your account:", so it is sent only where that list exists. */
  readonly store: (LeadStore & LeadDeliveryStore & LeadOwnerStore) | null;
  /** The tenant owner's account address, or null. */
  ownerAddress(slug: string): Promise<string | null>;
  /** The business name on record. */
  businessName(slug: string): Promise<string | null>;
  sender(): TransactionalEmail | null;
  /** The owner's account page, `https://<control host>/account`. */
  accountUrl(): string;
  now(): Date;
  /** Kinds and counts only. */
  log(line: string): void;
}

export type DeliveryResult = "sent" | "already" | "gone" | "exhausted" | "no_owner" | "no_sender" | "no_business" | "no_owner_list" | "failed" | "refused";

/**
 * The claimed account's own address: the account the subscription names, and
 * its email. Null when no account is attached. Never the subscription's
 * `ownerEmail` (what the claim form was given), so the address is the one the
 * owner signs in with.
 */
export async function defaultOwnerAccountAddress(
  slug: string,
  reads: {
    subscription(slug: string): Promise<{ accountId: string | null; ownerEmail: string | null }>;
    account(id: string): Promise<{ email: string } | null>;
  } = { subscription: (s) => loadSubscription(s), account: (id) => findAccountById(id) },
): Promise<string | null> {
  const sub = await reads.subscription(slug);
  if (!sub.accountId) return null;
  return (await reads.account(sub.accountId))?.email ?? null;
}

export function defaultDeliveryDeps(): LeadDeliveryDeps {
  const store = leadStore();
  return {
    store: store !== null && hasDeliveryMethods(store) && hasOwnerMethods(store) ? store : null,
    ownerAddress: (slug) => defaultOwnerAccountAddress(slug),
    businessName: async (slug) => (await loadProspect(slug))?.facts.displayName ?? null,
    sender: () => transactionalEmailFromEnv(),
    accountUrl: () => `https://${CONTROL_DOMAIN}/account`,
    now: () => new Date(),
    log: (line) => console.warn(line),
  };
}

/** One attempt at one request. Never throws. */
export async function deliverLead(slug: string, id: string, deps: LeadDeliveryDeps): Promise<DeliveryResult> {
  try {
    refuseSampleTenant(slug, "transactional_email");
  } catch {
    return "refused";
  }
  const store = deps.store;
  if (store === null) return "gone";
  // The email ends "See your requests in your account:" (LEAD_RECEIVED_REQUEST_LIST_LIVE):
  // never sent from a store whose owner list does not exist.
  if (!hasOwnerMethods(store)) return "no_owner_list";
  try {
    const row = await store.getForDelivery(slug, id);
    if (row === null) return "gone";
    if (row.notifiedAt !== null) return "already";
    if (row.notifyAttempts >= LEAD_NOTIFY_MAX_ATTEMPTS) return "exhausted";
    const now = deps.now();
    const miss = async (result: DeliveryResult): Promise<DeliveryResult> => {
      await store.recordAttempt(slug, id, false, now);
      deps.log(`[leads] lead_received not sent (${result})`);
      return result;
    };
    const owner = await deps.ownerAddress(slug);
    if (owner === null) return miss("no_owner");
    const businessName = await deps.businessName(slug);
    if (businessName === null) return miss("no_business");
    const sender = deps.sender();
    if (sender === null) return miss("no_sender");
    try {
      await sendLeadReceivedEmail(sender, {
        ownerAccountEmail: owner,
        tenantSlug: slug,
        businessName,
        receivedAt: new Date(row.receivedAt),
        name: row.name,
        phone: row.phone,
        email: row.email,
        message: row.message,
        extra: row.extra,
        accountUrl: deps.accountUrl(),
      });
    } catch (error) {
      deps.log(`[leads] lead_received send failed: ${error instanceof Error ? error.name : "unknown"}`);
      return miss("failed");
    }
    await store.recordAttempt(slug, id, true, now);
    return "sent";
  } catch (error) {
    deps.log(`[leads] lead_received attempt failed: ${error instanceof Error ? error.name : "unknown"}`);
    return "failed";
  }
}

export type LeadRetryOutcome =
  | { readonly status: "no_store" }
  | { readonly status: "ran"; readonly attempted: number; readonly sent: number; readonly failed: number };

/** The 15-minute retry: every published tenant's undelivered requests, under four attempts and over 5 minutes old. */
export async function runLeadRetry(deps: LeadDeliveryDeps & { tenants(): Promise<readonly string[]> }): Promise<LeadRetryOutcome> {
  const store = deps.store;
  if (store === null || !hasOwnerMethods(store)) return { status: "no_store" };
  const now = deps.now();
  const receivedBefore = new Date(now.getTime() - LEAD_RETRY_MIN_AGE_MS);
  let attempted = 0;
  let sent = 0;
  for (const slug of await deps.tenants()) {
    for (const id of await store.listUndelivered(slug, { maxAttempts: LEAD_NOTIFY_MAX_ATTEMPTS, receivedBefore })) {
      attempted += 1;
      if ((await deliverLead(slug, id, deps)) === "sent") sent += 1;
    }
  }
  return { status: "ran", attempted, sent, failed: attempted - sent };
}

export function defaultRetryDeps(): LeadDeliveryDeps & { tenants(): Promise<readonly string[]> } {
  return { ...defaultDeliveryDeps(), tenants: () => loadPublishedTenantSlugs() };
}
