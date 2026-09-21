/**
 * Public surface of the billing adapter. `BillingProvider` and
 * `CheckoutSessionResult` themselves live in `../types` and reach a caller
 * through `@/lib/providers`, the same split `places/index.ts` uses for
 * `PlacesProvider`.
 */

export { TIERS, isTierId, tierById, type Tier, type TierId } from "./tiers";

export {
  type BillingEvent,
  type BillingEventType,
  type BillingEventHandler,
  type CheckoutCompletedEvent,
  type SubscriptionCanceledEvent,
  type PaymentFailedEvent,
} from "./events";

export { BillingError, isBillingError, isRetryable, type BillingErrorKind, type BillingErrorOptions } from "./errors";

export {
  defaultBillingLogger,
  silentBillingLogger,
  type BillingLogger,
  type BillingLogEvent,
  type BillingLogRecord,
} from "./log";

export { fakeBillingProvider, type FakeBillingProvider, type FakeBillingOptions } from "./fake";

export { stripeBillingProvider, type StripeBillingOptions } from "./stripe";
