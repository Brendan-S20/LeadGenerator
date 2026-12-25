import { selectDataBackend } from "@/app/_lib/data-backend";
import { stripeConnectProvider, type StripeConnectProvider } from "@/lib/providers/billing/stripe-connect";
import { memoryConnectStore, type ConnectStore } from "@/lib/providers/db/stripe-connect";
import { postgresConnectStore } from "@/lib/providers/db/stripe-connect-postgres";
import { shopEnabled } from "./flag";

/**
 * The connected-account store for this process. In postgres mode it exists
 * only while SHOP_ENABLED is on (tables: migration 0055); otherwise null, and
 * nothing reads or writes them. The one exception is the signed webhook
 * (`appWebhookConnectStore`). Files mode gets an in-memory store, for local
 * runs only. With no store, /account shows its unavailable line, /ops says
 * so, and the webhook answers 500 so Stripe keeps retrying until a store
 * exists.
 */

let shared: ConnectStore | undefined;
let database: ConnectStore | undefined;
let override: ConnectStore | null | undefined;

export function appConnectStore(): ConnectStore | null {
  if (override !== undefined) return override;
  if (selectDataBackend() === "postgres") return shopEnabled() ? (database ??= postgresConnectStore()) : null;
  return (shared ??= memoryConnectStore());
}

/** For the signed webhook only: in postgres mode, the store whatever SHOP_ENABLED says. A shop in use still moves money. */
export function appWebhookConnectStore(): ConnectStore | null {
  if (override === undefined && selectDataBackend() === "postgres") return (database ??= postgresConnectStore());
  return appConnectStore();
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
