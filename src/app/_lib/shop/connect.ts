import type { ConnectEvent } from "@/lib/providers/billing/stripe-connect-webhook";
import type { StripeConnectProvider } from "@/lib/providers/billing/stripe-connect";
import { connectStatusOf, type ApplyOutcome, type ConnectStore } from "@/lib/providers/db/stripe-connect";
import { shopEnabled } from "./flag";

/**
 * Stripe Connect onboarding for one tenant (issue #174, ADR-0051). The owner
 * presses Connect on /account; we make (or reuse) the tenant's connected
 * account and send the owner to Stripe's hosted onboarding through a
 * one-time Account Link. Stripe sends them back to /account on the control
 * domain. Nothing here moves money, and no application fee exists anywhere.
 */

export interface ConnectDeps {
  readonly store: ConnectStore | null;
  readonly provider: StripeConnectProvider;
  /** Absolute origin on CONTROL_DOMAIN (`originFromHeaders`); the adapter checks it again. */
  readonly origin: string;
  readonly enabled?: boolean;
  readonly now?: () => Date;
}

export type StartConnectResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly reason: "disabled" | "unavailable" | "already_connected" };

/** Where Stripe sends the owner back. Both on /account, so the owner lands on the same section. */
export function connectReturnUrls(origin: string): { readonly returnUrl: string; readonly refreshUrl: string } {
  const base = origin.replace(/\/+$/, "");
  return { returnUrl: `${base}/account?shop=returned#shop`, refreshUrl: `${base}/account?shop=expired#shop` };
}

/**
 * The idempotency key for the account create: the tenant, and the account it
 * replaces. A double click or a retry makes one account; a reconnect after a
 * disconnect makes a new one.
 */
export function createAccountKey(tenantSlug: string, replacing: string | null): string {
  return `cr-connect:${tenantSlug}:${replacing ?? "first"}`;
}

export async function startConnect(tenantSlug: string, deps: ConnectDeps): Promise<StartConnectResult> {
  if (!(deps.enabled ?? shopEnabled())) return { ok: false, reason: "disabled" };
  if (!deps.store) return { ok: false, reason: "unavailable" };
  const now = deps.now ?? (() => new Date());
  const current = await deps.store.forTenant(tenantSlug);
  const status = connectStatusOf(current);
  // Onboarding done: there is nothing left to fill in, so no link is made.
  if (status === "charges_enabled" || status === "payouts_enabled") return { ok: false, reason: "already_connected" };
  let accountId = current && !current.disconnectedAt ? current.accountId : null;
  if (accountId === null) {
    const created = await deps.provider.createAccount({ tenantSlug, idempotencyKey: createAccountKey(tenantSlug, current?.accountId ?? null) });
    await deps.store.saveAccount(tenantSlug, created, now());
    accountId = created.accountId;
  }
  const link = await deps.provider.createAccountLink({ accountId, ...connectReturnUrls(deps.origin) });
  return { ok: true, url: link.url };
}

/**
 * The owner came back from Stripe. The webhook may not have landed yet, so
 * read the account once and store its flags. A failed read changes nothing;
 * the webhook still carries the same news.
 */
export async function refreshOnReturn(tenantSlug: string, deps: Omit<ConnectDeps, "origin">): Promise<ApplyOutcome | "skipped"> {
  if (!(deps.enabled ?? shopEnabled()) || !deps.store) return "skipped";
  const current = await deps.store.forTenant(tenantSlug);
  if (!current || current.disconnectedAt) return "skipped";
  const snapshot = await deps.provider.retrieveAccount(current.accountId);
  return deps.store.applyRead(snapshot, (deps.now ?? (() => new Date()))());
}

/**
 * One verified Connect event. A deauthorization is applied whatever the flag
 * says (a business leaving never waits). An update is applied only while the
 * shop is on; with it off no account can have been made, so there is nothing
 * to update.
 */
export async function handleConnectEvent(event: ConnectEvent, deps: { readonly store: ConnectStore; readonly enabled?: boolean }): Promise<ApplyOutcome | "disabled"> {
  if (event.type === "account.disconnected") return deps.store.applyDisconnect(event.eventId, event.accountId, event.occurredAt);
  if (!(deps.enabled ?? shopEnabled())) return "disabled";
  return deps.store.applyEvent(event.eventId, event.snapshot, event.occurredAt);
}
