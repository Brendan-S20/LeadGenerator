/**
 * Public surface of the billing adapter. `BillingProvider` and
 * `CheckoutSessionResult` themselves live in `../types` and reach a caller
 * through `@/lib/providers`, the same split `places/index.ts` uses for
 * `PlacesProvider`.
 */

export {
  DEFAULT_TIER_ID,
  TIERS,
  TIER_PAGE_CAPS,
  isAvailableTierId,
  isTierId,
  pageCapsForTier,
  tierById,
  tierIdOrDefault,
  tierRank,
  tierSellable,
  SHOP_ADDON_PLAN,
  SHOP_ADDON_UNIT_AMOUNT_CENTS,
  SOCIAL_POSTING_BY_TIER,
  shopAddonPriceLine,
  shopAddonSellable,
  type PlanAddon,
  type Tier,
  type TierId,
  type TierSale,
  type TierPageCaps,
} from "./tiers";

export {
  type BillingEvent,
  type BillingEventType,
  type BillingEventHandler,
  type CheckoutCompletedEvent,
  type SubscriptionCanceledEvent,
  type SubscriptionUpdatedEvent,
  type PaymentFailedEvent,
  type InvoicePaidEvent,
  type InvoiceBillingReason,
} from "./events";

export {
  BillingError,
  isBillingError,
  leftNothingChanged,
  markNothingChanged,
  isRetryable,
  type BillingErrorKind,
  type BillingErrorOptions,
  type BillingRefusalCode,
} from "./errors";

export {
  BILLING_LIVE_ENABLED_ENV,
  BILLING_TEST_TIERS_OPEN_ENV,
  tierSaleOf,
  STRIPE_SECRET_KEY_ENV,
  SUBSCRIPTION_CANCEL_TIMINGS,
  billingGateOf,
  liveBillingEnabled,
  stripeTermsUrlSet,
  STRIPE_TERMS_URL_SET_ENV,
  type BillingEnv,
  type BillingGate,
  SUBSCRIPTION_STATUSES,
  type CancelSubscriptionArgs,
  type InspectSubscriptionArgs,
  type SubscriptionControls,
  type SubscriptionInspection,
  type SubscriptionReader,
  type SubscriptionStatus,
  type PauseSubscriptionArgs,
  type ResumeSubscriptionArgs,
  type SubscriptionCancelResult,
  type SubscriptionCancelTiming,
  type SubscriptionLifecycle,
  type SubscriptionPauseResult,
  type SubscriptionResumeResult,
} from "./lifecycle";

export {
  CONTROL_DOMAIN_ENV,
  STRIPE_PORTAL_CONFIGURATION_ID_ENV,
  type PortalSessionArgs,
  type PortalSessionResult,
  type SubscriptionPortal,
} from "./portal";

export {
  PLAN_CHANGE_PREVIEW_TTL_MS,
  assertProrationDate,
  splitProration,
  type PlanChangeArgs,
  type PlanChangePreview,
  type PlanChangeResult,
  type SubscriptionPlanChange,
  type SubscriptionShopAddon,
  type ShopAddonPreview,
} from "./plan-change";

export { billingPlanChangeFromEnv, checkoutTierSale, planChangeTierSale, billingPortalFromEnv, checkoutFakeAllowed, checkoutUsesStripe, sessionOpenedByFake, subscriptionLifecycleFromEnv } from "./select";

export {
  defaultBillingLogger,
  silentBillingLogger,
  type BillingLogger,
  type BillingLogEvent,
  type BillingLogRecord,
} from "./log";

export { fakeBillingProvider, type FakeBillingProvider, type FakeBillingOptions } from "./fake";

export {
  STRIPE_API_VERSION,
  CHECKOUT_DEDUPE_WINDOW_S,
  checkoutIdempotencyKey,
  stripeBillingProvider,
  type CheckoutReceiptFacts,
  type StripeBillingOptions,
  type StripeBillingProvider,
  type StripeCheckoutArgs,
  type StripeCheckoutContext,
  type StripeWebhookDelivery,
  type StripeWebhookOutcome,
} from "./stripe";

export { HANDLED_STRIPE_EVENT_TYPES } from "./stripe-webhook";

export {
  STRIPE_WEBHOOK_SECRET_ENV,
  WEBHOOK_TOLERANCE_SECONDS,
  stripeSignatureHeader,
  verifyStripeSignature,
  type WebhookSignatureProblem,
  type WebhookSignatureResult,
} from "./webhook-signature";

export { STRIPE_PRICE_ENV, tierOfPrice } from "./stripe-invoice";

export { embeddedStripe, EmbeddedRefusal, CANCEL_STAMP_KEY, CANCEL_STAMP_OWNER, type EmbeddedStripe, type EmbeddedStripeOptions } from "./stripe-embedded";
export { TERMS_EMBEDDED_METADATA } from "./stripe";
