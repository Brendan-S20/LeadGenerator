import { selectDataBackend } from "@/app/_lib/data-backend";
import { stripeConnectProvider, type StripeConnectProvider } from "@/lib/providers/billing/stripe-connect";
import { memoryConnectStore, type ConnectStore } from "@/lib/providers/db/stripe-connect";

/**
 * The connected-account store for this process. Null in postgres mode until
 * migration 0055 is approved and applied: `postgresConnectStore` is written
 * and waits on that (ADR-0051). Files mode gets an in-memory store, for local
 * runs only. With no store, /account shows its unavailable line, /ops says
 * so, and the webhook answers 500 to a deauthorization so Stripe keeps
 * retrying it until a store exists.
 */

let shared: ConnectStore | null | undefined;
let override: ConnectStore | null | undefined;

export function appConnectStore(): ConnectStore | null {
  if (override !== undefined) return override;
  if (shared === undefined) shared = selectDataBackend() === "postgres" ? null : memoryConnectStore();
  return shared;
}

export function appConnectProvider(): StripeConnectProvider {
  return connectProviderOverride ?? stripeConnectProvider();
}

let connectProviderOverride: StripeConnectProvider | null = null;

/** Test hook. `undefined` restores the real store; null stands for "no store wired". */
export function setConnectStoreForTests(store: ConnectStore | null | undefined): void {
  override = store;
}

/** Test hook. Null restores the real adapter. */
export function setConnectProviderForTests(provider: StripeConnectProvider | null): void {
  connectProviderOverride = provider;
}
