/**
 * The live billing adapter: Stripe, over its REST API with `fetch`.
 *
 * CHECKOUT AND WEBHOOK DELIVERY: IMPLEMENTED, GATED, TEST MODE (2026-10-17,
 * ADR-0031). Unexercised against Stripe until Brendan's first 4242 run.
 *   create  `createCheckoutSession({ tenantSlug, tier, returnUrl })`:
 *           POST /v1/checkout/sessions  mode=subscription,
 *                line_items[0][price]=<STRIPE_PRICE_FOUNDATION> (the tier's
 *                variable), line_items[0][quantity]=1,
 *                client_reference_id=<slug>, metadata[slug], metadata[tier],
 *                subscription_data[metadata][slug] and [tier],
 *                cancel_url = the account page, success_url = the account
 *                page with checkout_session={CHECKOUT_SESSION_ID}
 *           The gate first; only a tier this mode sells (`tierSellable`,
 *           issue #62): a live key only an available tier, a test key every
 *           tier with BILLING_TEST_TIERS_OPEN=true. `redirectPath` is the session's
 *           hosted `url`, never logged. CONTRACT: `client_reference_id` is
 *           the tenant slug; `invoicePaidEvent` and the webhook find the
 *           tenant through it.
 *   context `checkoutSessionContext(sessionId)`:
 *           GET  /v1/checkout/sessions/:cs   (slug, tier, mode, status, url)
 *           what the summary page shows, read from Stripe, not a disk cache.
 *   recent  `recentCheckoutsFor(slug)`:
 *           GET  /v1/checkout/sessions?created[gte]=<now - 25 h>&limit=100
 *           one tenant's open and paid sessions, so Choose Foundation reuses
 *           an open one and never opens a second purchase.
 *   completed `hasCompletedCheckout(slug)`:
 *           GET  /v1/checkout/sessions?status=complete&limit=100
 *           whether one tenant ever paid, before a page says nothing was charged.
 *   webhook `receiveWebhook({ rawBody, signature })`: STRIPE_WEBHOOK_SECRET
 *           verifies `Stripe-Signature` (`./webhook-signature`), then the
 *           mapping in `./stripe-webhook.ts` (checkout.session.completed,
 *           customer.subscription.deleted, invoice.payment_failed,
 *           invoice.paid), then the handler `onEvent` registered. A live
 *           event is refused while BILLING_LIVE_ENABLED is off.
 *           GET  /v1/checkout/sessions?subscription=:sub&limit=1  for a
 *                canceled subscription or a failed invoice (the session id
 *                and our slug).
 *           customer.subscription.updated (issue #62) maps to
 *           `subscription.updated`, the tier of the one item's price.
 *           GET  /v1/checkout/sessions/:cs/line_items  for a completed
 *                checkout while the tier's STRIPE_PRICE_* is set: one line,
 *                that price, or the event is ignored (`price_mismatch`).
 *
 * TWO READS FOR THE APP, IMPLEMENTED, GATED (sprint 2026-09-27-hh wave C).
 * Both pass the lifecycle's gate at call time, and a live-mode id, session or
 * invoice is `live_disabled` while live billing is off.
 *   status  `checkoutSessionStatus(sessionId)`:
 *           GET  /v1/checkout/sessions/:cs   (`status`, `livemode`)
 *           `open`, `complete` or `expired`; a null or other status is
 *           `malformed_response`, never a guess.
 *   paid    `invoicePaidEvent(event)`: maps a Stripe `invoice.paid` event to
 *           ours. The event body is NOT trusted: only its type and invoice id
 *           are read. The signed route still hands it the envelope only
 *           (INV-28, sprint hh condition), so everything else is re-read:
 *           GET  /v1/invoices/:in   (`status` must be `paid`; `amount_paid`,
 *                `currency`, `billing_reason`, `status_transitions.paid_at`,
 *                `parent.subscription_details.subscription`, and the
 *                subscription line's `pricing.price_details.price`, mapped to
 *                a tier by STRIPE_PRICE_FOUNDATION, _GROWTH, _COMMAND, null
 *                when it maps to none)
 *           GET  /v1/checkout/sessions?subscription=:sub&limit=1
 *                (the session id and our slug from `client_reference_id`)
 *           Verified against docs.stripe.com on 2026-09-28 (`./stripe-invoice`);
 *           unexercised against Stripe.
 *
 * SUBSCRIPTION LIFECYCLE: IMPLEMENTED, GATED (`subscriptions`, console slice
 * 6, ADR-0022 decision 6d). Cancel, pause collection, resume collection, for
 * the subscription a Checkout Session started. Every call passes the gate in
 * `./lifecycle` first, at call time: no usable STRIPE_SECRET_KEY is
 * `not_configured`; a live-mode key (or a live-mode session id or object) is
 * `live_disabled` unless BILLING_LIVE_ENABLED is exactly `true`. Test-mode keys
 * are allowed. Unexercised against Stripe: no key has been used. The request
 * shapes below were verified against docs.stripe.com on 2026-09-27, not
 * memory, and the tests pin them against a scripted `fetch`; "verified against
 * the docs" is not "exercised against the service".
 *
 *   read    GET  /v1/checkout/sessions/:cs?expand[]=subscription
 *           (`subscription` is the id, or the object when expanded; `livemode`)
 *           GET  /v1/subscriptions/:sub   when the expand did not come back
 *   cancel immediately
 *           DELETE /v1/subscriptions/:sub?invoice_now=false&prorate=false
 *             (DELETE carries its parameters in the query string, as
 *             stripe-node sends them; both are Stripe's defaults, sent anyway
 *             so no default is hidden: no final invoice, no proration)
 *           GET  /v1/invoices?subscription=:sub&status=open&limit=100
 *           POST /v1/invoices/:in/void   for each, so none can be collected
 *   cancel at period end
 *           POST /v1/subscriptions/:sub  cancel_at_period_end=true
 *           effective at `cancel_at`, else the latest item `current_period_end`
 *           (the period end moved onto subscription items in the 2025 Basil
 *           release)
 *           GET  /v1/invoiceitems?customer=:cus&pending=true&limit=1 first
 *             (refuse `pending_charges` if any: Stripe collects pending items,
 *             prorations included, at the period end)
 *   pause   refuse `cancel_pending` when cancel_at_period_end or cancel_at is set
 *           GET  /v1/invoices?subscription=:sub&status=open&limit=1  (refuse if any)
 *           GET  /v1/invoices?subscription=:sub&status=draft&limit=1 (refuse if any)
 *           POST /v1/subscriptions/:sub  pause_collection[behavior]=void
 *                                        [&pause_collection[resumes_at]=<unix>]
 *   resume  POST /v1/subscriptions/:sub  pause_collection=   (empty unsets it)
 *   inspect the session read, then the open invoice read (limit=10, for the
 *           earliest `next_payment_attempt`), the draft invoice and pending
 *           invoice item reads above (limit=1), then, unless the subscription
 *           has ended or its collection is paused,
 *           POST /v1/invoices/create_preview  subscription=:sub
 *             (a preview: Stripe creates no invoice and nothing can be paid
 *             from it. Its `next_payment_attempt` is the next scheduled
 *             charge, null when it is null or `amount_due` is 0; an
 *             `invoice_upcoming_none` answer is no charge. The only POST in
 *             inspect, and it changes nothing at Stripe. The field on a
 *             preview is unverified against the service: until a test-mode
 *             run confirms it, a null here means the line drops, never a
 *             guessed date.)
 *   portal  (`./portal`, INV-28 L10-gg5: the customer updates their card)
 *           GET  /v1/checkout/sessions/:cs   (`customer`, `livemode`)
 *           GET  /v1/billing_portal/configurations/:bpc   when
 *                STRIPE_PORTAL_CONFIGURATION_ID is set, else
 *           GET  /v1/billing_portal/configurations?is_default=true&limit=1
 *             (an allowlist: refuse `portal_misconfigured` unless active,
 *             payment method update on, and every other feature off except
 *             read-only invoice history, including features Stripe adds later)
 *           POST /v1/billing_portal/sessions  customer=:cus&return_url=:url
 *                                             &configuration=:bpc
 *             (the configuration just checked, always sent, so the session
 *             cannot open under a different one; the answer's `url` is
 *             returned and never logged, since it carries a secret)
 *           Verified against docs.stripe.com/api/customer_portal on
 *           2026-09-27; unexercised against Stripe.
 *
 *   plan    (`./plan-change`, issue #62, ADR-0037) the session read, then
 *           the open, draft and pending item reads (each refuses
 *           `plan_not_changeable` when any exists), then
 *           POST /v1/invoices/create_preview  subscription, subscription_details
 *                [items][0][id|price], [proration_behavior]=always_invoice,
 *                [proration_date]   (preview: Stripe changes nothing)
 *           POST /v1/subscriptions/:sub  items[0][id|price],
 *                proration_behavior=always_invoice, proration_date (the
 *                preview's), payment_behavior=pending_if_incomplete, under a
 *                derived Idempotency-Key. A `pending_update` in the answer is
 *                `payment_failed`: Stripe kept the old price.
 *           Shapes from docs.stripe.com/billing/subscriptions/prorations,
 *           read 2026-10-27; unexercised against Stripe.
 *
 * Invoice items have no subscription filter (docs.stripe.com/api/invoiceitems/list,
 * read 2026-09-27: `customer`, `invoice`, `pending`, `created`, paging), and a
 * customer's pending items ride on that customer's next invoice, so the
 * pending read is by the subscription's customer. One customer per Checkout
 * subscription here, so that is this plan's next invoice. The customer id is
 * an opaque identifier; it is never logged.
 *
 * No code here posts `/pay` or `/finalize` or sends `auto_advance=true`
 * (ADR-0025): a scan in stripe.test.ts fails if one appears.
 *
 * Every request: `Authorization: Bearer <key>`, a pinned `Stripe-Version`
 * (`STRIPE_API_VERSION`) so the response shapes parsed here cannot drift with
 * the account default, `cache: "no-store"`, and a per-attempt deadline.
 * Every POST carries an `Idempotency-Key`, one per logical call and reused on
 * its retries (Stripe ignores the key on GET and DELETE, which are idempotent
 * by definition). 429, 409 (a concurrent request on the same idempotency
 * key), 5xx, timeouts and transport faults are retried with full jitter; a
 * `Stripe-Should-Retry: false` header stops the retry. A DELETE whose answer
 * was lost is reconciled by reading the subscription before trying again.
 *
 * Logging and errors carry the op, the attempt, our timing, the HTTP status,
 * Stripe's error `code` (an identifier) and the checkout session id (ours, and
 * opaque), never the key, never a response body, never Stripe's error message,
 * and never a customer's name, email or card.
 */

import { createHash } from "node:crypto";
import { z } from "zod";
import type { BillingProvider, CheckoutSessionResult, CheckoutSessionStatus } from "../types";
import type { BillingEvent, BillingEventHandler, InvoicePaidEvent } from "./events";
import { BillingError, isRetryable, markNothingChanged, type BillingErrorKind, type BillingRefusalCode } from "./errors";
import {
  assertCancelTiming,
  assertResumesAt,
  assertSessionId,
  gatedSecretKey,
  liveBillingEnabled,
  stripeTermsUrlSet,
  liveDisabled,
  SUBSCRIPTION_STATUSES,
  tierSaleOf,
  type BillingEnv,
  type SubscriptionCancelResult,
  type SubscriptionControls,
  type SubscriptionInspection,
  type SubscriptionPauseResult,
  type SubscriptionResumeResult,
  type SubscriptionStatus,
} from "./lifecycle";
import { defaultBillingLogger, type BillingLogger, type BillingLogRecord } from "./log";
import {
  assertReturnUrl,
  controlDomainOf,
  PORTAL_CONFIGURATION_ID,
  PORTAL_FEATURES_TOLERATED,
  portalMisconfiguration,
  STRIPE_PORTAL_CONFIGURATION_ID_ENV,
  type PortalSessionResult,
  type SubscriptionPortal,
} from "./portal";
import {
  billingReasonOf,
  CheckoutSessionList,
  InvoicePaidEnvelope,
  STRIPE_PRICE_ENV,
  StripeInvoiceBody,
  subscriptionOfInvoice,
  subscriptionPriceOf,
  tenantSlugOf,
  tierOfPrice,
} from "./stripe-invoice";
import {
  CheckoutCompletedObject,
  checkoutPaid,
  failedInvoicePrice,
  failedInvoiceSubscription,
  isHandledStripeEventType,
  metadataTier,
  PaymentFailedObject,
  StripeEventEnvelope,
  subscriptionEndOf,
  subscriptionItemPrice,
  SubscriptionDeletedObject,
  SubscriptionUpdatedObject,
  type StripeEvent,
} from "./stripe-webhook";
import { owesShopCredit, payShopCredits, shopCreditMarker } from "./shop-addon-credit";
import { assertProrationDate, splitProration, type PlanChangePreview, type PlanChangeResult, type ShopAddonPreview, type SubscriptionPlanChange, type SubscriptionShopAddon } from "./plan-change";
import {
  SHOP_ADDON_PLAN,
  SHOP_ADDON_UNIT_AMOUNT_CENTS,
  shopAddonPriceLine,
  shopAddonSellable,
  tierRank,
  tierSellable,
  type TierId,
  type TierSale,
  TIERS,
} from "./tiers";
import { STRIPE_WEBHOOK_SECRET_ENV, verifyStripeSignature, type WebhookSignatureProblem } from "./webhook-signature";

/** The API version every request pins. Stripe's current version on 2026-09-27 (docs.stripe.com/api/versioning). */
export const STRIPE_API_VERSION = "2026-08-26.dahlia";

const STRIPE_API = "https://api.stripe.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const MAX_ATTEMPTS_CEILING = 5;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 4_000;
/** Invoices voided per cancel, at most. A monthly plan with more open invoices than this is a case for a person. */
const VOID_LIMIT = 100;

/**
 * Issue #12: whether our own pending usage items (metadata `ledger_row_id`)
 * let a plan change or a cancel at period end through. A code flag, false.
 * Carried, they go on the proration invoice or the period's last one. Do not
 * flip it before the account and notice words say so: "You won't be charged
 * after that" and the downgrade line are untrue with usage pending.
 */
export const PENDING_USAGE_CARRY_LIVE: boolean = false;

export interface StripeBillingOptions {
  /** Defaults to PENDING_USAGE_CARRY_LIVE. */
  carryPendingUsage?: boolean;
  /** Overrides STRIPE_SECRET_KEY. Still passes the gate. */
  secretKey?: string;
  webhookSecret?: string;
  /** Where STRIPE_SECRET_KEY and BILLING_LIVE_ENABLED are read, at call time. Defaults to `process.env`. */
  env?: BillingEnv;
  fetchImpl?: typeof fetch;
  /** Per-attempt deadline. Defaults to 10 s. */
  timeoutMs?: number;
  /** Total attempts per request, 1 to 5. Defaults to 3. */
  maxAttempts?: number;
  logger?: BillingLogger;
  /** Injected so a retry test runs without real waiting. */
  sleep?: (ms: number) => Promise<void>;
  /** Returns [0, 1). Injected so jitter is deterministic in tests. */
  random?: () => number;
  /** Injected so a test can pin the Idempotency-Key. */
  idempotencyKey?: () => string;
  now?: () => Date;
}

/** The Stripe adapter's own type: `subscriptions` is always present here, with its read and the card update portal. */
export interface StripeBillingProvider extends BillingProvider {
  readonly subscriptions: SubscriptionControls & SubscriptionPortal & SubscriptionPlanChange & SubscriptionShopAddon;
  /** The checkout session's status now. Gated as the lifecycle is. */
  checkoutSessionStatus(sessionId: string): Promise<CheckoutSessionStatus>;
  /**
   * A Stripe `invoice.paid` webhook event, mapped to ours. Reads only the
   * event's type and invoice id, then re-reads the invoice and its checkout
   * session from Stripe under our key. Refusals, all `BillingError`: the gate
   * (`not_configured`, `live_disabled`); `invalid_request` for a body that is
   * not an `invoice.paid` event, an invoice that is not `paid`, or one no
   * subscription generated (code `no_subscription`); `unknown_session` when no
   * checkout session of ours started the subscription; `malformed_response`
   * when Stripe's answers disagree on mode or name no paid time.
   */
  invoicePaidEvent(event: unknown): Promise<InvoicePaidEvent>;
  /**
   * A subscription-mode Checkout Session for one tier. `returnUrl` is where
   * Stripe sends the buyer back, paid or not (the account page); it is held
   * to the portal's return URL rule. Absent, it is `https://<CONTROL_DOMAIN>/account`.
   */
  createCheckoutSession(args: StripeCheckoutArgs): Promise<CheckoutSessionResult>;
  /**
   * What the checkout summary page shows for a Stripe session, read from the
   * session itself: Stripe's copy is the record, so nothing is cached on a
   * server's disk. Gated as the status read is. `unknown_session` when the
   * session names no tenant or tier of ours.
   */
  checkoutSessionContext(sessionId: string): Promise<StripeCheckoutContext>;
  /**
   * Every Checkout Session of ours for one tenant opened in the last 25 hours
   * (Stripe closes an open one after 24), newest first, read from Stripe:
   *   GET /v1/checkout/sessions?created[gte]=<now - 25 h>&limit=100
   * paged up to 5 times, kept where `client_reference_id` is the slug and the
   * metadata names a tier. Choose Foundation reads it before opening a
   * session, so an open one is reused and a paid one not yet applied blocks a
   * second purchase. Gated as the status read is; `invalid_request` when more
   * pages remain than it reads.
   */
  recentCheckoutsFor(tenantSlug: string): Promise<StripeCheckoutContext[]>;
  /**
   * Issue #799: whether this tenant ever completed a checkout, of any age and
   * whatever its metadata. Read only:
   *   GET /v1/checkout/sessions?status=complete&limit=100
   * paged up to 5 times. Gated as the status read is; `invalid_request` when
   * more pages remain than it reads, so "no" is never a guess.
   */
  hasCompletedCheckout(tenantSlug: string): Promise<boolean>;
  /**
   * Issue #38: what a completed, paid checkout charged, for the owner's
   * receipt. Read from Stripe under our key, never from a webhook body:
   *   GET /v1/checkout/sessions/:cs?expand[]=subscription  (status, payment
   *       status, the first invoice id, the subscription)
   *   GET /v1/invoices/:in   (status `paid`, `amount_paid`, `currency`,
   *       `status_transitions.paid_at`)
   *   GET /v1/subscriptions/:sub   only when the expand did not come back
   * The next charge is the subscription's period end while it is active or
   * trialing, not paused and not set to cancel; otherwise null and the
   * receipt drops that line. Gated as the status read is. Refusals, all
   * `BillingError`: `invalid_request` for a session that is not complete and
   * paid or has no invoice yet; `malformed_response` when the answers
   * disagree on mode or the invoice is not paid.
   */
  checkoutReceiptFacts(sessionId: string): Promise<CheckoutReceiptFacts>;
  /**
   * One signed webhook delivery: verify, map, hand the mapped event to the
   * handler `onEvent` registered. See `StripeWebhookOutcome`. Throws (the
   * route answers 500, so Stripe retries) on a read that failed, a signed
   * object that is not the shape expected, no registered handler, or a
   * handler error.
   */
  receiveWebhook(delivery: StripeWebhookDelivery): Promise<StripeWebhookOutcome>;
}

export interface StripeCheckoutArgs {
  readonly tenantSlug: string;
  readonly tier: TierId;
  readonly returnUrl?: string;
  /**
   * Issue #38: one Stripe session for simultaneous requests. When set, the
   * create's Idempotency-Key is derived (`checkoutIdempotencyKey`) from the
   * tenant, the tier, the price, the return URL, this scope and the current
   * `CHECKOUT_DEDUPE_WINDOW_S` window. Two requests that agree on all of them
   * get Stripe's one saved answer, the same session, even when both started
   * before either finished. The caller passes the record's last checkout
   * session id (or "none"), so a buyer who canceled and buys again inside
   * the window gets a new session.
   */
  readonly dedupeScope?: string;
  /**
   * Issue #181: add the $79 a month store add-on as a second line. Only with
   * SHOP_ENABLED on and in a mode that sells it (`shopAddonSellable`), and
   * only once STRIPE_PRICE_SHOP_ADDON names an active monthly USD Price whose
   * amount is `SHOP_ADDON_UNIT_AMOUNT_CENTS`; anything else refuses with
   * nothing created. Absent or false: the request is exactly the one-line
   * checkout it was before #181.
   */
  readonly shopAddon?: boolean;
}

/** SHOP_ENABLED, read here by name: the adapter does not import app code. `stripe-shop-addon.test.ts` ties it to the app's flag. */
export const SHOP_ENABLED_ENV_NAME = "SHOP_ENABLED";
/** The add-on's recurring Stripe Price id (issue #181). Not set anywhere in the repo; Brendan creates the test Price. */
export const STRIPE_PRICE_SHOP_ADDON_ENV = "STRIPE_PRICE_SHOP_ADDON";

/** The window one derived checkout key covers. Stripe keeps a key's answer for 24 hours, far longer. */
export const CHECKOUT_DEDUPE_WINDOW_S = 10 * 60;

/**
 * The Idempotency-Key for a checkout create (issue #38): a sha256 over every
 * input that shapes the request, plus the window number. Every input is in
 * the hash, so two requests with one key always send the same parameters
 * (Stripe refuses a reused key with different ones). Two requests that
 * straddle a window edge get two keys; the recent-session read before the
 * create and the paid-duplicate alert cover that case.
 */
export function checkoutIdempotencyKey(args: {
  readonly tenantSlug: string;
  readonly tier: TierId;
  readonly price: string;
  readonly returnUrl: string;
  readonly scope: string;
  readonly at: Date;
  /** Issue #181: the add-on's Price id when the checkout carries one. Absent: the key is the one it was before. */
  readonly addonPrice?: string;
}): string {
  const window = Math.floor(args.at.getTime() / 1000 / CHECKOUT_DEDUPE_WINDOW_S);
  const parts = ["checkout.v1", args.tenantSlug, args.tier, args.price, args.returnUrl, args.scope, String(window)];
  if (args.addonPrice !== undefined) parts.push(`shop:${args.addonPrice}`);
  const material = parts.join("\n");
  return `cr_checkout_${createHash("sha256").update(material, "utf8").digest("hex")}`;
}

export interface StripeCheckoutContext {
  readonly sessionId: string;
  readonly tenantSlug: string;
  readonly tier: TierId;
  readonly live: boolean;
  readonly status: CheckoutSessionStatus;
  /** Complete and paid (`payment_status` paid or no_payment_required): the buyer finished paying. Activates nothing by itself. */
  readonly paid: boolean;
  /** Stripe's hosted page while the session is open, else null. A bearer link: never logged. */
  readonly hostedUrl: string | null;
  readonly createdAt: Date;
  /**
   * Present, as "elements", only for a session opened with `ui_mode=elements`
   * (embedded billing, ADR-0067). Absent for a hosted session, so a hosted
   * read is exactly what it was. An elements session has no `hostedUrl`.
   */
  readonly uiMode?: "elements";
}

/** A completed checkout's first charge, as Stripe reports it. No customer name, email or card. */
export interface CheckoutReceiptFacts {
  readonly sessionId: string;
  readonly live: boolean;
  readonly invoiceId: string;
  /** `amount_paid`, integer minor units. */
  readonly amountPaidCents: number;
  /** Lowercase ISO 4217 code. */
  readonly currency: string;
  readonly paidAt: Date;
  /** The subscription's next scheduled charge, or null when none is scheduled. */
  readonly nextChargeAt: Date | null;
}

export interface StripeWebhookDelivery {
  /** The request body exactly as received. */
  readonly rawBody: string | Uint8Array;
  /** The `Stripe-Signature` header, or null when absent. */
  readonly signature: string | null;
}

/**
 *   refused    the signature, the envelope or the mode gate failed: the route
 *              answers 400 with no detail.
 *   ignored    a verified event this app does not act on (another type, a
 *              session that is not ours, an unpaid checkout): 200, nothing
 *              changes.
 *   delivered  mapped and handed to the handler, which applied it or found
 *              it already applied: 200.
 */
export type StripeWebhookOutcome =
  | { readonly outcome: "refused"; readonly reason: WebhookSignatureProblem | "malformed_event" | "live_disabled" }
  | { readonly outcome: "ignored"; readonly eventId: string; readonly type: string; readonly reason: string }
  | { readonly outcome: "delivered"; readonly eventId: string; readonly type: string; readonly event: BillingEvent };

const PRICE_ID = /^price_[A-Za-z0-9_]{1,200}$/;

/** Metadata key an embedded session carries once the owner ticked CustomerReady's Terms box (ADR-0067). */
export const TERMS_EMBEDDED_METADATA = "terms_embedded";

// ------------------------------------------------------------ response shapes

const Unix = z.number().int().nonnegative();

/** Only what the lifecycle reads. Zod strips the rest, so no other field (a customer's name, an email) travels on. */
const SubscriptionBody = z.object({
  id: z.string().regex(/^sub_[A-Za-z0-9_]+$/),
  livemode: z.boolean(),
  status: z.string(),
  cancel_at: Unix.nullable().optional(),
  cancel_at_period_end: z.boolean(),
  canceled_at: Unix.nullable().optional(),
  ended_at: Unix.nullable().optional(),
  pause_collection: z.object({ behavior: z.string(), resumes_at: Unix.nullable().optional() }).nullable().optional(),
  items: z
    .object({
      data: z.array(
        z.object({
          current_period_end: Unix.optional(),
          /** Read by plan switching only: the item whose price changes, and that price. */
          id: z.string().regex(/^si_[A-Za-z0-9_]+$/).optional(),
          price: z.union([z.string().regex(PRICE_ID), z.object({ id: z.string().regex(PRICE_ID) })]).nullable().optional(),
        }),
      ),
      has_more: z.boolean().optional(),
    })
    .optional(),
  /** Set while a `pending_if_incomplete` change waits on its payment. Read by plan switching only. */
  pending_update: z.unknown().nullable().optional(),
  /** Read only for a store add-on credit still owed (`./shop-addon-credit`). */
  metadata: z.record(z.string(), z.string()).nullable().optional(),
  /** The id, or the object when expanded. Read for the pending invoice item read and the add-on credit. */
  customer: z.union([z.string().regex(/^cus_[A-Za-z0-9_]+$/), z.object({ id: z.string().regex(/^cus_[A-Za-z0-9_]+$/) })]).optional(),
});
type Subscription = z.infer<typeof SubscriptionBody>;

const CustomerRef = z.union([z.string().regex(/^cus_[A-Za-z0-9_]+$/), z.object({ id: z.string().regex(/^cus_[A-Za-z0-9_]+$/) })]);

const SessionBody = z.object({
  id: z.string(),
  livemode: z.boolean(),
  subscription: z.union([z.string().regex(/^sub_[A-Za-z0-9_]+$/), SubscriptionBody]).nullable(),
  /** Read only by the portal. An opaque id, never logged. */
  customer: CustomerRef.nullable().optional(),
});

/** The status read keeps the id, the mode and the status only. A null status (Stripe's field is nullable) fails the parse. */
const CheckoutStatusBody = z.object({
  id: z.string(),
  livemode: z.boolean(),
  status: z.enum(["open", "complete", "expired"]),
});

/** The create answer: the id, the mode, the hosted page and our slug back. The url is never logged. */
/** The add-on Price as `GET /v1/prices/:id` answers it: only what proves it charges $79 a month. */
const AddonPriceBody = z.object({
  id: z.string().regex(PRICE_ID),
  object: z.literal("price"),
  livemode: z.boolean(),
  active: z.boolean(),
  currency: z.string(),
  unit_amount: z.number().int().nullable(),
  type: z.string().optional(),
  recurring: z.object({ interval: z.string(), interval_count: z.number().int() }).nullable(),
});

const CreatedSessionBody = z.object({
  id: z.string().regex(/^cs_(test|live)_[A-Za-z0-9_]{1,200}$/),
  livemode: z.boolean(),
  mode: z.literal("subscription"),
  url: z.string().min(1),
  client_reference_id: z.string().nullable().optional(),
});

/** The summary page's read. `url` is null once the session is complete or expired. */
const ContextSessionBody = z.object({
  id: z.string(),
  livemode: z.boolean(),
  status: z.enum(["open", "complete", "expired"]),
  /** `paid`, `unpaid` or `no_payment_required`. Absent reads as not paid. */
  payment_status: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  /** `hosted_page` (the default) or `elements`; absent on older answers. Read only to tell the two apart. */
  ui_mode: z.string().nullable().optional(),
  created: z.number().int().nonnegative(),
  client_reference_id: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.string()).nullable().optional(),
});

/** The receipt read (issue #38): status, payment status, the first invoice and the subscription. No customer field is kept. */
const ReceiptSessionBody = z.object({
  id: z.string(),
  livemode: z.boolean(),
  status: z.enum(["open", "complete", "expired"]),
  payment_status: z.string().nullable().optional(),
  invoice: z.union([z.string().regex(/^in_[A-Za-z0-9_]{1,200}$/), z.object({ id: z.string().regex(/^in_[A-Za-z0-9_]{1,200}$/) })]).nullable().optional(),
  subscription: z.union([z.string().regex(/^sub_[A-Za-z0-9_]+$/), SubscriptionBody]).nullable(),
});

/** The portal session read needs the customer and the mode only. */
const PortalCheckoutBody = z.object({
  id: z.string(),
  livemode: z.boolean(),
  customer: CustomerRef.nullable().optional(),
});

const Enabled = z.object({ enabled: z.boolean() });

/**
 * The features the portal check reads. One of the three named ones missing
 * fails the parse (`malformed_response`) rather than reading as off; customer
 * update is absent only when the account has never had it. Every other key is
 * kept (catchall), so a pause feature or one Stripe adds later is seen, and
 * refused when on.
 */
const PortalConfigurationBody = z.object({
  id: z.string().regex(PORTAL_CONFIGURATION_ID),
  active: z.boolean(),
  livemode: z.boolean(),
  features: z
    .object({
      payment_method_update: Enabled,
      subscription_cancel: Enabled,
      subscription_update: Enabled,
      customer_update: Enabled.optional(),
    })
    .catchall(z.unknown()),
});

const NAMED_PORTAL_FEATURES: ReadonlySet<string> = new Set(["payment_method_update", "subscription_cancel", "subscription_update", "customer_update"]);

/** Every feature outside the named four and the tolerated list that reports itself enabled. */
function otherEnabledFeatures(features: Record<string, unknown>): string[] {
  return Object.entries(features)
    .filter(([name]) => !NAMED_PORTAL_FEATURES.has(name) && !PORTAL_FEATURES_TOLERATED.includes(name))
    .filter(([, value]) => typeof value === "object" && value !== null && (value as { enabled?: unknown }).enabled === true)
    .map(([name]) => name);
}
type PortalConfiguration = z.infer<typeof PortalConfigurationBody>;

const PortalConfigurationList = z.object({ data: z.array(PortalConfigurationBody) });

/** Only the id, the mode, the URL and the configuration. `customer` and `return_url` are not kept. */
const PortalSessionBody = z.object({
  id: z.string().regex(/^bps_[A-Za-z0-9_]+$/),
  livemode: z.boolean(),
  url: z.string().min(1),
  configuration: z.union([z.string(), z.object({ id: z.string() })]).nullable().optional(),
});

const InvoiceList = z.object({
  data: z.array(z.object({ id: z.string().regex(/^in_[A-Za-z0-9_]+$/), status: z.string().nullable().optional(), next_payment_attempt: Unix.nullable().optional() })),
  has_more: z.boolean().optional(),
});

/** The preview of the subscription's next invoice: when Stripe will charge it and whether there is anything to charge. No customer field is kept. */
const InvoicePreview = z.object({
  livemode: z.boolean(),
  amount_due: z.number().int(),
  next_payment_attempt: Unix.nullable().optional(),
});
/**
 * A plan change's preview (issue #62): the mode, the currency and each line's
 * amount and whether it is a proration. Only the proration lines are summed;
 * no customer field is kept.
 */
const BalanceTransactionList = z.object({
  data: z.array(z.object({ id: z.string().regex(/^cbtxn_[A-Za-z0-9_]+$/), metadata: z.record(z.string(), z.string()).nullable().optional() })),
  has_more: z.boolean(),
});

/** Stripe charges no card for less than this (USD); the invoice carries it to the next bill. */
const STRIPE_MIN_CHARGE_CENTS = 50;

const ShopAddonPreviewBody = z.object({
  livemode: z.boolean(),
  currency: z.string().regex(/^[a-z]{3}$/),
  total: z.number().int(),
  amount_due: z.number().int(),
  /** The customer's balance before this invoice: negative is credit, positive is owed. */
  starting_balance: z.number().int(),
  lines: z.object({
    data: z.array(z.object({ parent: z.object({ subscription_item_details: z.object({ proration: z.boolean().optional() }).nullable().optional() }).nullable().optional() })),
    has_more: z.boolean().optional(),
  }),
});

const PlanChangePreviewBody = z.object({
  livemode: z.boolean(),
  currency: z.string().regex(/^[a-z]{3}$/),
  lines: z.object({
    data: z.array(
      z.object({
        amount: z.number().int(),
        parent: z
          .object({
            type: z.string(),
            subscription_item_details: z.object({ proration: z.boolean().optional() }).nullable().optional(),
            invoice_item_details: z.object({ proration: z.boolean().optional() }).nullable().optional(),
          })
          .nullable()
          .optional(),
      }),
    ),
    has_more: z.boolean().optional(),
  }),
});

/** How many open invoices inspect reads for the earliest retry. A monthly plan with more is a case for a person. */
const INSPECT_OPEN_LIMIT = 10;

const InvoiceItemList = z.object({
  data: z.array(z.object({ id: z.string().regex(/^ii_[A-Za-z0-9_]+$/), metadata: z.record(z.string(), z.string()).nullable().optional() })),
  has_more: z.boolean().optional(),
});

/** The recent-session list: one page of the summary read's shape. */
const RecentSessionList = z.object({
  data: z.array(ContextSessionBody),
  has_more: z.boolean(),
});
/** Stripe expires a Checkout Session 24 hours after it opens unless told otherwise, and we never tell it otherwise. An hour more covers clock skew. */
const RECENT_CHECKOUT_WINDOW_S = 25 * 60 * 60;
/** Pages of 100 read for one tenant's recent sessions. More than this is refused, never guessed. */
const RECENT_CHECKOUT_PAGES = 5;

/** A completed checkout's line items: the price of each line, nothing else. */
const CheckoutLineItems = z.object({
  data: z.array(z.object({ price: z.union([z.string().regex(PRICE_ID), z.object({ id: z.string().regex(PRICE_ID) })]).nullable().optional() })),
  has_more: z.boolean().optional(),
});

const StripeErrorBody = z.object({ error: z.object({ code: z.string().optional(), type: z.string().optional() }).passthrough() });

type Op = BillingLogRecord["op"];

interface Call {
  readonly op: Op;
  readonly method: "GET" | "POST" | "DELETE";
  readonly path: string;
  /** GET and DELETE: the query. POST: the form body. */
  readonly params?: URLSearchParams;
  /** Told about a successful answer: whether Stripe replayed it, and on which attempt. */
  readonly answered?: (replayed: boolean, attempt: number) => void;
  /** Ours and opaque, logged. Absent on the invoice read, before the session is known. */
  readonly sessionId?: string;
  /** A 404 on this call means the session is unknown (the session read), not a malformed request. */
  readonly notFound?: BillingErrorKind;
  /** After a failure whose answer may have been lost, decides whether the call already took effect. */
  readonly reconcile?: () => Promise<unknown | null>;
  /** POST only: a key the caller derived, used instead of a fresh one (the checkout create, issue #38). */
  readonly idempotencyKey?: string;
  /** Sent once, never retried. */
  readonly once?: boolean;
}

export function stripeBillingProvider(options: StripeBillingOptions = {}): StripeBillingProvider {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = Math.min(MAX_ATTEMPTS_CEILING, Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)));
  const log = options.logger ?? defaultBillingLogger;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const newIdempotencyKey = options.idempotencyKey ?? (() => globalThis.crypto.randomUUID());
  const now = options.now ?? (() => new Date());
  const env = (): BillingEnv => options.env ?? process.env;
  const carryUsage = options.carryPendingUsage ?? PENDING_USAGE_CARRY_LIVE;

  function backoffFor(attempt: number): number {
    return Math.round(random() * Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS));
  }

  function statusKind(status: number, notFound: BillingErrorKind): BillingErrorKind {
    if (status === 401 || status === 403) return "unauthorized";
    if (status === 404) return notFound;
    if (status === 429) return "rate_limited";
    // 409: a concurrent request on the same idempotency key. Retrying later
    // with the same key returns the first request's saved result.
    if (status === 409 || status >= 500) return "upstream";
    return "invalid_request";
  }

  /**
   * One Stripe request with retries. `mode` is the key's mode, logged. The
   * body of a failed response is read only for Stripe's error `code`, an
   * identifier; its message is never read into anything that is kept.
   */
  async function request<T>(key: string, mode: "test" | "live", call: Call, parse: z.ZodType<T>): Promise<T> {
    const idempotencyKey = call.method === "POST" ? (call.idempotencyKey ?? newIdempotencyKey()) : null;
    const query = call.method !== "POST" && call.params && [...call.params].length > 0 ? `?${call.params.toString()}` : "";
    const url = `${STRIPE_API}${call.path}${query}`;
    const base = { op: call.op, sessionId: call.sessionId, mode };

    for (let attempt = 1; ; attempt += 1) {
      const started = Date.now();
      let shouldRetryHeader: string | null = null;
      let replayed = false;
      try {
        if (attempt > 1 && call.reconcile) {
          const landed = await call.reconcile();
          if (landed !== null) {
            log({ event: "billing.ok", attempt, ms: Date.now() - started, ...base });
            return parse.parse(landed);
          }
        }
        const headers: Record<string, string> = {
          Authorization: `Bearer ${key}`,
          "Stripe-Version": STRIPE_API_VERSION,
        };
        if (call.method === "POST") headers["Content-Type"] = "application/x-www-form-urlencoded";
        if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
        const res = await doFetch(url, {
          method: call.method,
          headers,
          ...(call.method === "POST" ? { body: (call.params ?? new URLSearchParams()).toString() } : {}),
          cache: "no-store",
          signal: AbortSignal.timeout(timeoutMs),
        });
        shouldRetryHeader = res.headers.get("stripe-should-retry");
        replayed = res.headers.get("idempotent-replayed") === "true";
        if (!res.ok) {
          let stripeCode: string | undefined;
          let idempotencyMismatch = false;
          try {
            const parsed = StripeErrorBody.safeParse(await res.json());
            if (parsed.success) idempotencyMismatch = parsed.data.error.type === "idempotency_error";
            if (parsed.success && parsed.data.error.code && /^[a-z_]{1,64}$/.test(parsed.data.error.code)) stripeCode = parsed.data.error.code;
          } catch {
            // Not JSON. The status is enough.
          }
          const kind = statusKind(res.status, call.notFound ?? "invalid_request");
          throw Object.assign(new BillingError(kind, `Stripe ${call.op} answered ${res.status}${stripeCode ? ` (${stripeCode})` : ""}.`, { status: res.status, sessionId: call.sessionId, attempts: attempt }), { stripeCode, idempotencyMismatch });
        }
        let body: unknown;
        try {
          body = await res.json();
        } catch (cause) {
          throw new BillingError("malformed_response", `Stripe ${call.op} returned a body that is not JSON.`, { status: res.status, sessionId: call.sessionId, attempts: attempt, cause });
        }
        const parsed = parse.safeParse(body);
        if (!parsed.success) {
          throw new BillingError("malformed_response", `Stripe ${call.op} returned a body that is not the shape asked for.`, { status: res.status, sessionId: call.sessionId, attempts: attempt });
        }
        log({ event: "billing.ok", attempt, ms: Date.now() - started, status: res.status, ...base });
        call.answered?.(replayed, attempt);
        return parsed.data;
      } catch (raw) {
        const error = asBillingError(raw, call, attempt);
        const stripeCode = (raw as { stripeCode?: string } | null)?.stripeCode;
        const retryable = isRetryable(error) && shouldRetryHeader !== "false";
        const last = call.once === true || attempt >= maxAttempts || !retryable;
        log({
          event: last ? "billing.error" : "billing.retry",
          attempt,
          ms: Date.now() - started,
          errorKind: error.kind,
          ...(error.status !== null ? { status: error.status } : {}),
          ...(stripeCode ? { stripeCode } : {}),
          ...base,
        });
        if (last) throw replayed ? Object.assign(error, { replayed }) : error;
        await sleep(backoffFor(attempt));
      }
    }
  }

  function asBillingError(raw: unknown, call: Call, attempt: number): BillingError {
    if (raw instanceof BillingError) return raw;
    const name = (raw as { name?: unknown } | null)?.name;
    if (name === "TimeoutError" || name === "AbortError") {
      return new BillingError("timeout", `Stripe ${call.op} exceeded its ${timeoutMs} ms deadline.`, { sessionId: call.sessionId, attempts: attempt });
    }
    return new BillingError("transport", `Stripe ${call.op} could not complete its request.`, { sessionId: call.sessionId, attempts: attempt, cause: raw });
  }

  function refuse(sessionId: string, code: BillingRefusalCode, message: string, op: Op, mode: "test" | "live"): never {
    log({ event: "billing.error", op, attempt: 1, ms: 0, sessionId, errorKind: "invalid_request", mode });
    throw new BillingError("invalid_request", message, { sessionId, code });
  }

  /**
   * The gate, then the session, then its subscription. A live-mode session id
   * or object is refused while live billing is off, even under a test key,
   * so a mismatched id can never be the thing that moves real money.
   */
  async function open(sessionIdArg: unknown, op: Op): Promise<{ key: string; mode: "test" | "live"; sessionId: string; sub: Subscription }> {
    const sessionId = assertSessionId(sessionIdArg);
    const { key, mode } = gatedSecretKey(env(), options.secretKey);
    const liveOn = liveBillingEnabled(env());
    if (sessionId.startsWith("cs_live_") && !liveOn) throw liveDisabled();
    const session = await request(
      key,
      mode,
      { op: "retrieveSession", method: "GET", path: `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, params: new URLSearchParams([["expand[]", "subscription"]]), sessionId, notFound: "unknown_session" },
      SessionBody,
    );
    if (session.livemode && !liveOn) throw liveDisabled();
    if (session.subscription === null) refuse(sessionId, "no_subscription", "That checkout session started no subscription. Nothing was changed.", op, mode);
    const sub =
      typeof session.subscription === "string"
        ? await request(key, mode, { op: "retrieveSubscription", method: "GET", path: `/v1/subscriptions/${session.subscription}`, sessionId }, SubscriptionBody)
        : session.subscription;
    if (sub.livemode && !liveOn) throw liveDisabled();
    return { key, mode, sessionId, sub };
  }

  function readSubscription(key: string, mode: "test" | "live", sessionId: string, subId: string, op: Op) {
    return request(key, mode, { op, method: "GET", path: `/v1/subscriptions/${subId}`, sessionId }, SubscriptionBody);
  }

  function invoicesIn(status: "open" | "draft", key: string, mode: "test" | "live", sessionId: string, subId: string, op: Op, limit: number) {
    return request(
      key,
      mode,
      {
        op,
        method: "GET",
        path: "/v1/invoices",
        params: new URLSearchParams([
          ["subscription", subId],
          ["status", status],
          ["limit", String(limit)],
        ]),
        sessionId,
      },
      InvoiceList,
    );
  }

  function openInvoices(key: string, mode: "test" | "live", sessionId: string, subId: string, op: Op, limit: number) {
    return invoicesIn("open", key, mode, sessionId, subId, op, limit);
  }

  /** The subscription's customer id, which the pending item read needs. Absent is a malformed answer, never "no items". */
  function customerOf(sub: Subscription, sessionId: string): string {
    const customer = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
    if (!customer) throw new BillingError("malformed_response", "Stripe named no customer for the subscription.", { sessionId });
    return customer;
  }

  /**
   * Whether the subscription's customer has invoice items on no invoice yet
   * that block a plan change or cancel. A failed read throws; it never reads
   * as none. With usage carried, only items that are not our usage block, and
   * more of them than one page blocks too.
   */
  async function hasPendingItems(key: string, mode: "test" | "live", sessionId: string, sub: Subscription, op: Op): Promise<boolean> {
    const list = await request(
      key,
      mode,
      {
        op,
        method: "GET",
        path: "/v1/invoiceitems",
        params: new URLSearchParams([
          ["customer", customerOf(sub, sessionId)],
          ["pending", "true"],
          ["limit", carryUsage ? "100" : "1"],
        ]),
        sessionId,
      },
      InvoiceItemList,
    );
    if (!carryUsage) return list.data.length > 0;
    return list.has_more === true || list.data.some((item) => !item.metadata?.ledger_row_id);
  }

  /** A scheduled cancel on a subscription that has not ended: the flag, or a `cancel_at` date. */
  function cancelScheduledOf(sub: Subscription): boolean {
    return sub.status !== "canceled" && (sub.cancel_at_period_end || typeof sub.cancel_at === "number");
  }

  /** Voids every open invoice of a canceled subscription. The cancel has landed, so a failure here says so by code. */
  async function voidOpenInvoices(key: string, mode: "test" | "live", sessionId: string, subId: string): Promise<number> {
    try {
      const list = await openInvoices(key, mode, sessionId, subId, "cancelSubscription", VOID_LIMIT);
      let voided = 0;
      for (const invoice of list.data) {
        if (invoice.status !== undefined && invoice.status !== null && invoice.status !== "open") continue;
        await request(key, mode, { op: "cancelSubscription", method: "POST", path: `/v1/invoices/${invoice.id}/void`, sessionId }, z.object({ id: z.string() }));
        voided += 1;
      }
      if (list.has_more) throw new BillingError("upstream", `More than ${VOID_LIMIT} open invoices; the rest were not voided.`, { sessionId });
      return voided;
    } catch (error) {
      const cause = error instanceof BillingError ? error : undefined;
      throw new BillingError(
        cause?.kind ?? "transport",
        "The subscription is canceled, but at least one open invoice could not be voided. Repeat the same cancel to finish; it changes nothing else.",
        { sessionId, code: "invoices_not_voided", ...(cause?.status != null ? { status: cause.status } : {}), cause: error },
      );
    }
  }

  /** Only a first-try 4xx says Stripe did not act. A timeout, a 5xx, a 409, a 429 or anything after a retry may have landed. */
  function refusedOutright(error: BillingError): boolean {
    return error.attempts === 1 && error.status !== null && error.status >= 400 && error.status < 500 && error.status !== 409 && error.status !== 429;
  }

  function nothingSent(error: unknown): never {
    if (error instanceof BillingError) markNothingChanged(error);
    throw error;
  }

  /** Refusals that a second request for the same change causes while it is charging. */
  const moneyMoving = new WeakSet<BillingError>();
  function whileMoneyMoves(error: unknown): never {
    if (error instanceof BillingError) moneyMoving.add(error);
    throw error;
  }

  /** Whether another request could be making this very change while this one failed. */
  function mayBeParallel(error: BillingError): boolean {
    return moneyMoving.has(error) || ["rate_limited", "upstream", "timeout", "transport", "malformed_response"].includes(error.kind);
  }

  function dateOf(unix: number | null | undefined): Date | null {
    return typeof unix === "number" ? new Date(unix * 1000) : null;
  }

  function periodEndOf(sub: Subscription): Date | null {
    const fromCancelAt = dateOf(sub.cancel_at);
    if (fromCancelAt) return fromCancelAt;
    const ends = (sub.items?.data ?? []).map((item) => item.current_period_end).filter((v): v is number => typeof v === "number");
    return ends.length > 0 ? new Date(Math.max(...ends) * 1000) : null;
  }

  async function checkoutSessionStatus(sessionIdArg: string): Promise<CheckoutSessionStatus> {
    const sessionId = assertSessionId(sessionIdArg);
    const e = env();
    const { key, mode } = gatedSecretKey(e, options.secretKey);
    const liveOn = liveBillingEnabled(e);
    if (sessionId.startsWith("cs_live_") && !liveOn) throw liveDisabled();
    const session = await request(
      key,
      mode,
      { op: "readCheckoutStatus", method: "GET", path: `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, sessionId, notFound: "unknown_session" },
      CheckoutStatusBody,
    );
    if (session.livemode && !liveOn) throw liveDisabled();
    if (session.id !== sessionId) throw new BillingError("malformed_response", "Stripe answered for a different checkout session.", { sessionId });
    return session.status;
  }

  async function invoicePaidEvent(event: unknown): Promise<InvoicePaidEvent> {
    const envelope = InvoicePaidEnvelope.safeParse(event);
    if (!envelope.success) throw new BillingError("invalid_request", "That is not a Stripe invoice.paid event with an invoice id.");
    const e = env();
    const { key, mode } = gatedSecretKey(e, options.secretKey);
    const liveOn = liveBillingEnabled(e);
    if (envelope.data.livemode === true && !liveOn) throw liveDisabled();

    const invoiceId = envelope.data.data.object.id;
    const invoice = await request(key, mode, { op: "retrieveInvoice", method: "GET", path: `/v1/invoices/${invoiceId}` }, StripeInvoiceBody);
    if (invoice.livemode && !liveOn) throw liveDisabled();
    if (invoice.id !== invoiceId) throw new BillingError("malformed_response", "Stripe answered for a different invoice.");
    if (invoice.status !== "paid") {
      log({ event: "billing.error", op: "retrieveInvoice", attempt: 1, ms: 0, errorKind: "invalid_request", mode });
      throw new BillingError("invalid_request", "Stripe does not report that invoice as paid. No event was made.");
    }
    const paidAt = invoice.status_transitions.paid_at;
    if (typeof paidAt !== "number") throw new BillingError("malformed_response", "Stripe named no paid time for a paid invoice.");
    const subscriptionId = subscriptionOfInvoice(invoice);
    if (subscriptionId === null) {
      log({ event: "billing.error", op: "retrieveInvoice", attempt: 1, ms: 0, errorKind: "invalid_request", mode });
      throw new BillingError("invalid_request", "That invoice was generated by no subscription. No event was made.", { code: "no_subscription" });
    }

    const sessions = await request(
      key,
      mode,
      {
        op: "findCheckoutSession",
        method: "GET",
        path: "/v1/checkout/sessions",
        params: new URLSearchParams([
          ["subscription", subscriptionId],
          ["limit", "1"],
        ]),
      },
      CheckoutSessionList,
    );
    const session = sessions.data[0];
    if (!session) throw new BillingError("unknown_session", "No checkout session started that invoice's subscription.");
    if (session.livemode && !liveOn) throw liveDisabled();
    if (session.livemode !== invoice.livemode) throw new BillingError("malformed_response", "Stripe reported the invoice and its checkout session in different modes.", { sessionId: session.id });
    const tenantSlug = tenantSlugOf(session.client_reference_id);
    if (tenantSlug === null) throw new BillingError("unknown_session", "The checkout session behind that invoice names no tenant of ours.", { sessionId: session.id });

    return {
      type: "invoice.paid",
      sessionId: session.id,
      tenantSlug,
      invoiceId: invoice.id,
      amountPaidCents: invoice.amount_paid,
      currency: invoice.currency,
      tier: tierOfPrice(subscriptionPriceOf(invoice, e), e),
      billingReason: billingReasonOf(invoice.billing_reason),
      occurredAt: new Date(paidAt * 1000),
      test: !invoice.livemode,
    };
  }

  /** An https URL from Stripe, or `malformed_response`. The URL itself never reaches the error. */
  function httpsUrlOf(raw: string, what: string, sessionId: string): string {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new BillingError("malformed_response", `Stripe returned a ${what} URL that does not parse.`, { sessionId });
    }
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "") {
      throw new BillingError("malformed_response", `Stripe returned a ${what} URL that is not plain https.`, { sessionId });
    }
    return url.href;
  }

  /**
   * Issue #181: the store add-on's Price id, after proving it is the $79 a
   * month in `SHOP_ADDON_PLAN`. Refuses, with nothing created, while
   * SHOP_ENABLED is off, in a mode that does not sell the add-on, without
   * STRIPE_PRICE_SHOP_ADDON, or when Stripe's Price is anything but an active,
   * monthly, USD Price of that amount in the key's own mode. One read, never a
   * write: no Price is created here.
   */
  async function shopAddonPrice(e: BillingEnv, key: string, mode: "test" | "live"): Promise<string> {
    if (!shopAddonSellable(e[SHOP_ENABLED_ENV_NAME] === "true", tierSaleOf(e, mode))) {
      throw new BillingError("invalid_request", "The store add-on cannot be bought today. No checkout was created.", { code: "addon_not_for_sale" });
    }
    const priceId = e[STRIPE_PRICE_SHOP_ADDON_ENV]?.trim() ?? "";
    if (!PRICE_ID.test(priceId)) throw new BillingError("not_configured", `${STRIPE_PRICE_SHOP_ADDON_ENV} is not set to a Stripe Price id (price_). No checkout was created.`);
    const price = await request(key, mode, { op: "readShopAddonPrice", method: "GET", path: `/v1/prices/${encodeURIComponent(priceId)}` }, AddonPriceBody);
    const monthly = price.recurring !== null && price.recurring.interval === "month" && price.recurring.interval_count === 1;
    const matches =
      price.id === priceId &&
      price.active &&
      price.livemode === (mode === "live") &&
      price.currency.toLowerCase() === "usd" &&
      price.unit_amount === SHOP_ADDON_UNIT_AMOUNT_CENTS &&
      monthly;
    if (!matches) {
      throw new BillingError("not_configured", `${STRIPE_PRICE_SHOP_ADDON_ENV} does not name an active ${shopAddonPriceLine()} USD Price in this mode. No checkout was created.`);
    }
    return priceId;
  }

  async function createCheckoutSession(args: StripeCheckoutArgs): Promise<CheckoutSessionResult> {
    const e = env();
    const { key, mode } = gatedSecretKey(e, options.secretKey);
    const liveOn = liveBillingEnabled(e);
    const tenantSlug = tenantSlugOf(args.tenantSlug);
    if (tenantSlug === null) throw new BillingError("invalid_request", "A checkout needs a tenant slug.");
    const tier = args.tier;
    // Issue #62: live mode sells only an available tier; test mode sells every
    // tier once BILLING_TEST_TIERS_OPEN=true. Refused here as well as on the form.
    if (typeof tier !== "string" || !tierSellable(tier, tierSaleOf(e, mode))) {
      throw new BillingError("invalid_request", "That tier cannot be bought today. No checkout was created.", { code: "tier_not_for_sale" });
    }
    const priceEnv = STRIPE_PRICE_ENV[tier];
    const price = e[priceEnv]?.trim() ?? "";
    if (!PRICE_ID.test(price)) throw new BillingError("not_configured", `${priceEnv} is not set to a Stripe Price id (price_). No checkout was created.`);
    const controlDomain = controlDomainOf(e);
    const returnUrl = assertReturnUrl(args.returnUrl ?? `https://${controlDomain}/account`, { controlDomain, allowLocalhost: mode === "test" });
    const addonPrice = args.shopAddon === true ? await shopAddonPrice(e, key, mode) : null;

    // One line, quantity 1, the tier's own recurring price. No trial, no
    // promotion code field, no customer email and no add-on the buyer did not
    // tick are sent (INV-28 ROSCA (2) (c): never a pre-selected add-on). The
    // store add-on is a second line only when the owner ticked it (#181). Our slug rides on the session (client_reference_id,
    // which `invoicePaidEvent` and the webhook map back from) and on the
    // subscription's own metadata, with the tier.
    const params = new URLSearchParams([
      ["mode", "subscription"],
      ["line_items[0][price]", price],
      ["line_items[0][quantity]", "1"],
      // Issue #181: the store add-on, a second recurring line on the same subscription, only when asked for and checked.
      ...(addonPrice !== null
        ? [
            ["line_items[1][price]", addonPrice],
            ["line_items[1][quantity]", "1"],
          ]
        : []),
      ["client_reference_id", tenantSlug],
      ["metadata[slug]", tenantSlug],
      ["metadata[tier]", tier],
      ["subscription_data[metadata][slug]", tenantSlug],
      ["subscription_data[metadata][tier]", tier],
      ...(addonPrice !== null
        ? [
            ["metadata[addon]", SHOP_ADDON_PLAN.id],
            ["subscription_data[metadata][addon]", SHOP_ADDON_PLAN.id],
          ]
        : []),
      // Stripe fills in the session id on the way back, so the account page
      // can say the payment is being confirmed (it re-reads the session from
      // Stripe; the query alone activates nothing).
      ["success_url", `${returnUrl}${returnUrl.includes("?") ? "&" : "?"}checkout_session={CHECKOUT_SESSION_ID}`],
      ["cancel_url", returnUrl],
    ]);
    // Issue #55: Stripe's own required Terms checkbox, only once the account has a Terms URL (`STRIPE_TERMS_URL_SET`).
    if (stripeTermsUrlSet(e)) params.append("consent_collection[terms_of_service]", "required");
    const idempotencyKey =
      typeof args.dedupeScope === "string" && args.dedupeScope !== ""
        ? checkoutIdempotencyKey({ tenantSlug, tier, price, returnUrl, scope: args.dedupeScope, at: now(), ...(addonPrice !== null ? { addonPrice } : {}) })
        : undefined;
    const session = await request(
      key,
      mode,
      { op: "createCheckoutSession", method: "POST", path: "/v1/checkout/sessions", params, ...(idempotencyKey ? { idempotencyKey } : {}) },
      CreatedSessionBody,
    );
    if (session.livemode && !liveOn) throw liveDisabled();
    if (session.livemode !== (mode === "live")) throw new BillingError("malformed_response", "Stripe opened the checkout in a mode other than the key's.", { sessionId: session.id });
    if (session.client_reference_id !== tenantSlug) throw new BillingError("malformed_response", "Stripe opened a checkout for a different tenant reference.", { sessionId: session.id });
    const url = httpsUrlOf(session.url, "checkout", session.id);
    return { sessionId: session.id, redirectPath: url, live: session.livemode };
  }

  async function checkoutSessionContext(sessionIdArg: string): Promise<StripeCheckoutContext> {
    const sessionId = assertSessionId(sessionIdArg);
    const e = env();
    const { key, mode } = gatedSecretKey(e, options.secretKey);
    const liveOn = liveBillingEnabled(e);
    if (sessionId.startsWith("cs_live_") && !liveOn) throw liveDisabled();
    const session = await request(
      key,
      mode,
      { op: "readCheckoutContext", method: "GET", path: `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, sessionId, notFound: "unknown_session" },
      ContextSessionBody,
    );
    if (session.livemode && !liveOn) throw liveDisabled();
    if (session.id !== sessionId) throw new BillingError("malformed_response", "Stripe answered for a different checkout session.", { sessionId });
    const context = contextOf(session);
    if (context === null) throw new BillingError("unknown_session", "That checkout session names no tenant and tier of ours.", { sessionId });
    return context;
  }

  /** A session read as the summary page and the account page see it, or null when it names no tenant and tier of ours. */
  function contextOf(session: z.infer<typeof ContextSessionBody>): StripeCheckoutContext | null {
    const tenantSlug = tenantSlugOf(session.client_reference_id);
    const tier = metadataTier(session.metadata);
    if (tenantSlug === null || tier === null) return null;
    const hostedUrl = session.status === "open" && session.url ? httpsUrlOf(session.url, "checkout", session.id) : null;
    const paid = session.status === "complete" && (session.payment_status === "paid" || session.payment_status === "no_payment_required");
    return {
      sessionId: session.id,
      tenantSlug,
      tier,
      live: session.livemode,
      status: session.status,
      paid,
      hostedUrl,
      createdAt: new Date(session.created * 1000),
      ...(session.ui_mode === "elements" ? { uiMode: "elements" as const } : {}),
    };
  }

  async function recentCheckoutsFor(tenantSlugArg: string): Promise<StripeCheckoutContext[]> {
    const e = env();
    const { key, mode } = gatedSecretKey(e, options.secretKey);
    const liveOn = liveBillingEnabled(e);
    const tenantSlug = tenantSlugOf(tenantSlugArg);
    if (tenantSlug === null) throw new BillingError("invalid_request", "A checkout read needs a tenant slug.");
    const since = Math.floor(now().getTime() / 1000) - RECENT_CHECKOUT_WINDOW_S;
    const found: StripeCheckoutContext[] = [];
    let after: string | null = null;
    for (let page = 0; page < RECENT_CHECKOUT_PAGES; page++) {
      const params = new URLSearchParams([
        ["created[gte]", String(since)],
        ["limit", "100"],
      ]);
      if (after !== null) params.set("starting_after", after);
      const list = await request(key, mode, { op: "listCheckoutSessions", method: "GET", path: "/v1/checkout/sessions", params }, RecentSessionList);
      for (const session of list.data) {
        if (tenantSlugOf(session.client_reference_id) !== tenantSlug) continue;
        if (session.livemode && !liveOn) throw liveDisabled();
        const context = contextOf(session);
        if (context !== null) found.push(context);
      }
      const last = list.data[list.data.length - 1];
      if (!list.has_more || !last) return found;
      after = last.id;
    }
    throw new BillingError("invalid_request", "Too many recent checkout sessions to read. No checkout was created.");
  }

  async function hasCompletedCheckout(tenantSlugArg: string): Promise<boolean> {
    const { key, mode } = gatedSecretKey(env(), options.secretKey);
    const tenantSlug = tenantSlugOf(tenantSlugArg);
    if (tenantSlug === null) throw new BillingError("invalid_request", "A checkout read needs a tenant slug.");
    let after: string | null = null;
    for (let page = 0; page < RECENT_CHECKOUT_PAGES; page++) {
      const params = new URLSearchParams([
        ["status", "complete"],
        ["limit", "100"],
      ]);
      if (after !== null) params.set("starting_after", after);
      const list = await request(key, mode, { op: "listCheckoutSessions", method: "GET", path: "/v1/checkout/sessions", params }, RecentSessionList);
      if (list.data.some((s) => s.status === "complete" && tenantSlugOf(s.client_reference_id) === tenantSlug)) return true;
      if (!list.has_more) return false;
      const last = list.data[list.data.length - 1];
      if (!last) break;
      after = last.id;
    }
    throw new BillingError("invalid_request", "Too many completed checkout sessions to read.");
  }

  async function checkoutReceiptFacts(sessionIdArg: string): Promise<CheckoutReceiptFacts> {
    const sessionId = assertSessionId(sessionIdArg);
    const e = env();
    const { key, mode } = gatedSecretKey(e, options.secretKey);
    const liveOn = liveBillingEnabled(e);
    if (sessionId.startsWith("cs_live_") && !liveOn) throw liveDisabled();
    const op: Op = "readCheckoutReceipt";
    const session = await request(
      key,
      mode,
      { op, method: "GET", path: `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, params: new URLSearchParams([["expand[]", "subscription"]]), sessionId, notFound: "unknown_session" },
      ReceiptSessionBody,
    );
    if (session.livemode && !liveOn) throw liveDisabled();
    if (session.id !== sessionId) throw new BillingError("malformed_response", "Stripe answered for a different checkout session.", { sessionId });
    const paid = session.status === "complete" && (session.payment_status === "paid" || session.payment_status === "no_payment_required");
    if (!paid) refuse(sessionId, "not_paid", "That checkout is not complete and paid. No receipt was read.", op, mode);
    const invoiceId = typeof session.invoice === "string" ? session.invoice : session.invoice?.id;
    if (!invoiceId) refuse(sessionId, "no_invoice", "That checkout names no invoice yet. No receipt was read.", op, mode);
    if (session.subscription === null) refuse(sessionId, "no_subscription", "That checkout session started no subscription. No receipt was read.", op, mode);

    const invoice = await request(key, mode, { op, method: "GET", path: `/v1/invoices/${invoiceId}`, sessionId }, StripeInvoiceBody);
    if (invoice.id !== invoiceId) throw new BillingError("malformed_response", "Stripe answered for a different invoice.", { sessionId });
    if (invoice.livemode !== session.livemode) throw new BillingError("malformed_response", "Stripe reported the checkout and its invoice in different modes.", { sessionId });
    if (invoice.status !== "paid") throw new BillingError("malformed_response", "Stripe does not report the checkout's invoice as paid.", { sessionId });
    const paidAt = invoice.status_transitions.paid_at;
    if (typeof paidAt !== "number") throw new BillingError("malformed_response", "Stripe named no paid time for a paid invoice.", { sessionId });

    const sub = typeof session.subscription === "string" ? await readSubscription(key, mode, sessionId, session.subscription, op) : session.subscription;
    if (sub.livemode !== session.livemode) throw new BillingError("malformed_response", "Stripe reported the checkout and its subscription in different modes.", { sessionId });
    const charging = (sub.status === "active" || sub.status === "trialing") && !sub.pause_collection && !cancelScheduledOf(sub);
    const ends = (sub.items?.data ?? []).map((item) => item.current_period_end).filter((v): v is number => typeof v === "number");
    const nextChargeAt = charging && ends.length > 0 ? new Date(Math.max(...ends) * 1000) : null;

    return { sessionId, live: session.livemode, invoiceId, amountPaidCents: invoice.amount_paid, currency: invoice.currency, paidAt: new Date(paidAt * 1000), nextChargeAt };
  }

  /** Every line's price on a completed checkout, or null for a cut-short list or a line with no price. */
  async function checkoutLinePrices(e: BillingEnv, sessionId: string): Promise<string[] | null> {
    const { key, mode } = gatedSecretKey(e, options.secretKey);
    const lines = await request(
      key,
      mode,
      {
        op: "readCheckoutLines",
        method: "GET",
        path: `/v1/checkout/sessions/${encodeURIComponent(sessionId)}/line_items`,
        params: new URLSearchParams([["limit", "10"]]),
        sessionId,
        notFound: "unknown_session",
      },
      CheckoutLineItems,
    );
    if (lines.has_more) return null;
    const prices: string[] = [];
    for (const line of lines.data) {
      if (!line.price) return null;
      prices.push(typeof line.price === "string" ? line.price : line.price.id);
    }
    return prices;
  }

  /**
   * Whether a completed checkout sold exactly the tier's own price, or (issue
   * #181) the tier's price and the store add-on's, the second only while
   * SHOP_ENABLED is on, the session's metadata names the add-on, and
   * STRIPE_PRICE_SHOP_ADDON is set. Before #181 this was "one line, that
   * price"; with the flag off it still is.
   */
  function soldExpectedLines(prices: readonly string[] | null, expectedPrice: string, e: BillingEnv, metadata: Readonly<Record<string, string>> | null | undefined): boolean {
    if (prices === null) return false;
    if (prices.length === 1) return prices[0] === expectedPrice;
    const addonPrice = e[STRIPE_PRICE_SHOP_ADDON_ENV]?.trim() ?? "";
    const addonAsked = e[SHOP_ENABLED_ENV_NAME] === "true" && metadata?.addon === SHOP_ADDON_PLAN.id && PRICE_ID.test(addonPrice) && addonPrice !== expectedPrice;
    return addonAsked && prices.length === 2 && prices.includes(expectedPrice) && prices.includes(addonPrice);
  }

  // ------------------------------------------------------------- webhooks

  let handler: BillingEventHandler | null = null;

  function webhookLog(outcome: "refused" | "ignored" | "delivered", reason: string, event?: StripeEvent, quiet = false): void {
    log({
      event: quiet ? "billing.ok" : outcome === "delivered" ? "billing.ok" : "billing.error",
      op: "receiveWebhook",
      attempt: 1,
      ms: 0,
      webhook: outcome,
      reason,
      ...(event ? { eventId: event.id, eventType: /^[a-z_.]{1,100}$/.test(event.type) ? event.type : "unrecognized", mode: event.livemode ? "live" : "test" } : {}),
    });
  }

  /** The Checkout Session that started a subscription, with our slug, or null when none of ours did. */
  async function sessionOfSubscription(e: BillingEnv, subscriptionId: string, livemode: boolean): Promise<{ sessionId: string; tenantSlug: string } | null> {
    const { key, mode } = gatedSecretKey(e, options.secretKey);
    const sessions = await request(
      key,
      mode,
      {
        op: "findCheckoutSession",
        method: "GET",
        path: "/v1/checkout/sessions",
        params: new URLSearchParams([
          ["subscription", subscriptionId],
          ["limit", "1"],
        ]),
      },
      CheckoutSessionList,
    );
    const session = sessions.data[0];
    if (!session) return null;
    if (session.livemode !== livemode) throw new BillingError("malformed_response", "Stripe reported the event and its checkout session in different modes.", { sessionId: session.id });
    const tenantSlug = tenantSlugOf(session.client_reference_id);
    return tenantSlug === null ? null : { sessionId: session.id, tenantSlug };
  }

  type Mapped = { readonly event: BillingEvent } | { readonly ignore: string };

  /** The tiers an event's own mode sells: a live event only an available tier, whatever the key. */
  function saleOfEvent(event: StripeEvent, e: BillingEnv): TierSale {
    return event.livemode ? "available_only" : tierSaleOf(e, "test");
  }

  function parseObject<T>(shape: z.ZodType<T>, event: StripeEvent): T {
    const parsed = shape.safeParse(event.data.object);
    if (!parsed.success) throw new BillingError("malformed_response", `A signed ${event.type} event carried an object that is not the shape expected.`);
    const live = (parsed.data as { livemode?: unknown }).livemode;
    if (live !== event.livemode) throw new BillingError("malformed_response", "A signed event and its object disagree on mode.");
    return parsed.data;
  }

  async function mapStripeEvent(event: StripeEvent, e: BillingEnv): Promise<Mapped> {
    const test = !event.livemode;
    const providerEventId = event.id;
    switch (event.type) {
      case "checkout.session.completed": {
        const session = parseObject(CheckoutCompletedObject, event);
        if (!checkoutPaid(session)) return { ignore: "not_paid" };
        const tenantSlug = tenantSlugOf(session.client_reference_id);
        if (tenantSlug === null) return { ignore: "not_ours" };
        if (session.metadata?.slug !== undefined && session.metadata.slug !== tenantSlug) {
          throw new BillingError("malformed_response", "A checkout's metadata and its client reference name different tenants.", { sessionId: session.id });
        }
        const tier = metadataTier(session.metadata);
        if (tier === null) throw new BillingError("malformed_response", "A checkout of ours names no tier.", { sessionId: session.id });
        // A tier this mode does not sell is refused here too (issue #62: live
        // mode sells only an available tier), and a session that did not sell
        // the tier's own price never activates it (product review on PR #28).
        // Only someone inside the Stripe account could make either; a retry
        // cannot change it, so it is logged and answered 200.
        if (!tierSellable(tier, saleOfEvent(event, e))) return { ignore: "tier_not_for_sale" };
        const expectedPrice = e[STRIPE_PRICE_ENV[tier]]?.trim() ?? "";
        if (PRICE_ID.test(expectedPrice) && !soldExpectedLines(await checkoutLinePrices(e, session.id), expectedPrice, e, session.metadata)) return { ignore: "price_mismatch" };
        // Stripe's own checkbox on a hosted session; an elements session has none, so CustomerReady's
        // own box (ticked before the session opened, TERMS_EMBEDDED_METADATA) stands in for it (ADR-0067).
        const termsOfService = session.consent?.terms_of_service === "accepted" || session.metadata?.[TERMS_EMBEDDED_METADATA] === "accepted" ? "accepted" : null;
        return {
          event: { type: "checkout.completed", sessionId: session.id, tenantSlug, tier, occurredAt: new Date(event.created * 1000), test, providerEventId, termsOfService },
        };
      }
      case "customer.subscription.deleted": {
        const sub = parseObject(SubscriptionDeletedObject, event);
        const owner = await sessionOfSubscription(e, sub.id, event.livemode);
        if (owner === null) return { ignore: "not_ours" };
        // The price first: a plan change (issue #62) moves the price, and the
        // checkout's metadata keeps the tier the plan started on.
        const tier = tierOfPrice(subscriptionItemPrice(sub, e), e) ?? metadataTier(sub.metadata);
        if (tier === null) throw new BillingError("malformed_response", "A canceled subscription of ours names no tier.", { sessionId: owner.sessionId });
        return { event: { type: "subscription.canceled", ...owner, tier, occurredAt: subscriptionEndOf(sub, event.created), test, providerEventId } };
      }
      case "invoice.payment_failed": {
        const invoice = parseObject(PaymentFailedObject, event);
        const subscriptionId = failedInvoiceSubscription(invoice);
        if (subscriptionId === null) return { ignore: "no_subscription" };
        const owner = await sessionOfSubscription(e, subscriptionId, event.livemode);
        if (owner === null) return { ignore: "not_ours" };
        const tier = tierOfPrice(failedInvoicePrice(invoice, e), e) ?? metadataTier(invoice.parent?.subscription_details?.metadata);
        if (tier === null) throw new BillingError("malformed_response", "A failed invoice of ours names no tier.", { sessionId: owner.sessionId });
        return { event: { type: "payment.failed", ...owner, tier, occurredAt: new Date(event.created * 1000), test, providerEventId } };
      }
      case "customer.subscription.updated": {
        // Issue #62: the plan Stripe holds now, by its one item's price. A
        // change still waiting on its payment (`pending_update`) has not
        // happened. Every other update (a renewal, a pause, a scheduled
        // cancel) maps to the same tier and changes nothing in the handler.
        const sub = parseObject(SubscriptionUpdatedObject, event);
        if (sub.pending_update) return { ignore: "pending_update" };
        const owner = await sessionOfSubscription(e, sub.id, event.livemode);
        if (owner === null) return { ignore: "not_ours" };
        const tier = tierOfPrice(subscriptionItemPrice(sub, e), e);
        if (tier === null) return { ignore: "price_unmapped" };
        if (!tierSellable(tier, saleOfEvent(event, e))) return { ignore: "tier_not_for_sale" };
        // Issue #251: whether collection is paused on this update, so the
        // handler can take a paused plan's site down and bring it back on
        // resume. A field the object omits says nothing, and moves no site.
        const paused = sub.pause_collection === undefined ? {} : { paused: sub.pause_collection !== null };
        return { event: { type: "subscription.updated", ...owner, tier, occurredAt: new Date(event.created * 1000), test, providerEventId, ...paused } };
      }
      case "invoice.paid": {
        // The envelope only (INV-28, sprint hh condition): the invoice and its
        // session are re-read under our key by `invoicePaidEvent`.
        try {
          const paid = await invoicePaidEvent({ type: event.type, livemode: event.livemode, data: { object: { id: event.data.object.id } } });
          return { event: { ...paid, providerEventId } };
        } catch (error) {
          if (error instanceof BillingError && error.kind === "unknown_session") return { ignore: "not_ours" };
          if (error instanceof BillingError && error.kind === "invalid_request") return { ignore: error.code ?? "not_paid" };
          throw error;
        }
      }
      default:
        return { ignore: "unhandled_type" };
    }
  }

  async function receiveWebhook(delivery: StripeWebhookDelivery): Promise<StripeWebhookOutcome> {
    const e = env();
    const verified = verifyStripeSignature({
      rawBody: delivery.rawBody,
      header: delivery.signature,
      secret: options.webhookSecret ?? e[STRIPE_WEBHOOK_SECRET_ENV],
      now: now(),
    });
    if (!verified.ok) {
      webhookLog("refused", verified.problem);
      return { outcome: "refused", reason: verified.problem };
    }

    let body: unknown;
    try {
      const text = typeof delivery.rawBody === "string" ? delivery.rawBody : new TextDecoder("utf-8", { fatal: true }).decode(delivery.rawBody);
      body = JSON.parse(text);
    } catch {
      webhookLog("refused", "malformed_event");
      return { outcome: "refused", reason: "malformed_event" };
    }
    const envelope = StripeEventEnvelope.safeParse(body);
    if (!envelope.success) {
      webhookLog("refused", "malformed_event");
      return { outcome: "refused", reason: "malformed_event" };
    }
    const event = envelope.data;
    // A live event is refused while live billing is off, whatever key is set.
    if (event.livemode && !liveBillingEnabled(e)) {
      webhookLog("refused", "live_disabled", event);
      return { outcome: "refused", reason: "live_disabled" };
    }
    if (!isHandledStripeEventType(event.type)) {
      webhookLog("ignored", "unhandled_type", event, true);
      return { outcome: "ignored", eventId: event.id, type: event.type, reason: "unhandled_type" };
    }

    // A credit that still cannot be added must not hold back the plan's own state, so its failure is thrown last.
    const unpaid = await payCreditFromEvent(event, e).then(
      () => null,
      (error: unknown) => ({ error }),
    );
    const mapped = await mapStripeEvent(event, e);
    if ("ignore" in mapped) {
      if (unpaid) throw unpaid.error;
      webhookLog("ignored", mapped.ignore, event);
      return { outcome: "ignored", eventId: event.id, type: event.type, reason: mapped.ignore };
    }
    if (!handler) throw new BillingError("not_configured", "No billing event handler registered. Call onEvent before receiving a webhook.");
    await handler(mapped.event);
    if (unpaid) throw unpaid.error;
    webhookLog("delivered", "applied", event);
    return { outcome: "delivered", eventId: event.id, type: event.type, event: mapped.event };
  }

  function portalRefusal(sessionId: string, mode: "test" | "live", message: string): never {
    log({ event: "billing.error", op: "createPortalSession", attempt: 1, ms: 0, sessionId, errorKind: "not_configured", mode });
    throw new BillingError("not_configured", message, { sessionId, code: "portal_misconfigured" });
  }

  /** The configuration a portal session would open under: the pinned one, else the account default. A missing one refuses. */
  async function portalConfiguration(key: string, mode: "test" | "live", sessionId: string, pinned: string | null): Promise<PortalConfiguration> {
    if (pinned !== null) {
      try {
        return await request(
          key,
          mode,
          { op: "readPortalConfiguration", method: "GET", path: `/v1/billing_portal/configurations/${pinned}`, sessionId },
          PortalConfigurationBody,
        );
      } catch (error) {
        if (error instanceof BillingError && error.status === 404) {
          portalRefusal(sessionId, mode, `Stripe has no portal configuration named by ${STRIPE_PORTAL_CONFIGURATION_ID_ENV}. No portal session was created.`);
        }
        throw error;
      }
    }
    const list = await request(
      key,
      mode,
      {
        op: "readPortalConfiguration",
        method: "GET",
        path: "/v1/billing_portal/configurations",
        params: new URLSearchParams([
          ["is_default", "true"],
          ["limit", "1"],
        ]),
        sessionId,
      },
      PortalConfigurationList,
    );
    const found = list.data[0];
    if (!found) {
      portalRefusal(sessionId, mode, "Stripe has no default customer portal configuration: save the customer portal settings in the Dashboard. No portal session was created.");
    }
    return found;
  }

  async function portalSession(args: { readonly sessionId: string; readonly returnUrl: string }): Promise<PortalSessionResult> {
    const sessionId = assertSessionId(args.sessionId);
    const e = env();
    const { key, mode } = gatedSecretKey(e, options.secretKey);
    const liveOn = liveBillingEnabled(e);
    if (sessionId.startsWith("cs_live_") && !liveOn) throw liveDisabled();
    const returnUrl = assertReturnUrl(args.returnUrl, { controlDomain: controlDomainOf(e), allowLocalhost: mode === "test" });
    const pinnedRaw = e[STRIPE_PORTAL_CONFIGURATION_ID_ENV]?.trim() ?? "";
    if (pinnedRaw !== "" && !PORTAL_CONFIGURATION_ID.test(pinnedRaw)) {
      portalRefusal(sessionId, mode, `${STRIPE_PORTAL_CONFIGURATION_ID_ENV} is not a portal configuration id (bpc_). No portal session was created.`);
    }

    const checkout = await request(
      key,
      mode,
      { op: "retrieveSession", method: "GET", path: `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, sessionId, notFound: "unknown_session" },
      PortalCheckoutBody,
    );
    if (checkout.livemode && !liveOn) throw liveDisabled();
    const customer = typeof checkout.customer === "string" ? checkout.customer : (checkout.customer?.id ?? null);
    if (customer === null) {
      log({ event: "billing.error", op: "createPortalSession", attempt: 1, ms: 0, sessionId, errorKind: "invalid_request", mode });
      throw new BillingError("invalid_request", "That checkout session names no customer, so there is no card to update. No portal session was created.", { sessionId, code: "no_customer" });
    }

    const config = await portalConfiguration(key, mode, sessionId, pinnedRaw === "" ? null : pinnedRaw);
    if (config.livemode && !liveOn) throw liveDisabled();
    if (!config.active) portalRefusal(sessionId, mode, "The Stripe customer portal configuration is not active. No portal session was created.");
    const wrong = portalMisconfiguration({
      paymentMethodUpdate: config.features.payment_method_update.enabled,
      subscriptionCancel: config.features.subscription_cancel.enabled,
      subscriptionUpdate: config.features.subscription_update.enabled,
      customerUpdate: config.features.customer_update?.enabled ?? false,
      otherEnabled: otherEnabledFeatures(config.features),
    });
    if (wrong !== null) portalRefusal(sessionId, mode, wrong);

    const portal = await request(
      key,
      mode,
      {
        op: "createPortalSession",
        method: "POST",
        path: "/v1/billing_portal/sessions",
        params: new URLSearchParams([
          ["customer", customer],
          ["return_url", returnUrl],
          ["configuration", config.id],
        ]),
        sessionId,
      },
      PortalSessionBody,
    );
    if (portal.livemode && !liveOn) throw liveDisabled();
    const usedConfig = typeof portal.configuration === "string" ? portal.configuration : (portal.configuration?.id ?? config.id);
    if (usedConfig !== config.id) portalRefusal(sessionId, mode, "Stripe opened the portal under a configuration other than the one checked. The session was not handed out.");
    let url: URL;
    try {
      url = new URL(portal.url);
    } catch {
      throw new BillingError("malformed_response", "Stripe returned a portal URL that does not parse.", { sessionId });
    }
    if (url.protocol !== "https:") throw new BillingError("malformed_response", "Stripe returned a portal URL that is not https.", { sessionId });
    return { url: url.href, test: mode === "test" && !portal.livemode };
  }

  /**
   * The provider's next scheduled charge for the subscription, or null when
   * none is scheduled: ended, collection paused (what it would bill is voided,
   * and the first charge after a resume is not known yet), Stripe answers
   * `invoice_upcoming_none`, the preview names no attempt, or the preview is
   * for nothing (`amount_due` 0). Any other failure throws; it never reads as
   * none.
   */
  async function nextCharge(key: string, mode: "test" | "live", sessionId: string, sub: Subscription, liveOn: boolean): Promise<Date | null> {
    if (sub.status === "canceled" || sub.status === "incomplete_expired" || sub.pause_collection) return null;
    let preview: z.infer<typeof InvoicePreview>;
    try {
      preview = await request(
        key,
        mode,
        { op: "inspectSubscription", method: "POST", path: "/v1/invoices/create_preview", params: new URLSearchParams([["subscription", sub.id]]), sessionId },
        InvoicePreview,
      );
    } catch (error) {
      if (error instanceof BillingError && (error as { stripeCode?: string }).stripeCode === "invoice_upcoming_none") return null;
      throw error;
    }
    if (preview.livemode && !liveOn) throw liveDisabled();
    if (preview.amount_due <= 0) return null;
    return dateOf(preview.next_payment_attempt);
  }

  // ------------------------------------------------------- plan switching

  function planRefusal(sessionId: string, op: Op, mode: "test" | "live", code: BillingRefusalCode, message: string): never {
    refuse(sessionId, code, message, op, mode);
  }

  /**
   * The gate, the session and its subscription, then every condition a plan
   * change needs (`./plan-change`), each refused by name before any write:
   * active, not paused, no cancel scheduled, no change already waiting, one
   * item on a price of ours, no open or draft invoice, no pending item, a
   * different tier, and one this subscription's mode sells with its price set.
   */
  /** The add-on's configured Price id whatever the switch says, else "". Only removal and its account-page check read it directly. */
  function configuredAddonPrice(e: BillingEnv): string {
    const id = e[STRIPE_PRICE_SHOP_ADDON_ENV]?.trim() ?? "";
    return PRICE_ID.test(id) ? id : "";
  }

  /** The add-on's Price id while the shop is on, else "": with the switch off a plan change never sets an item aside. */
  function runningAddonPrice(e: BillingEnv): string {
    return e[SHOP_ENABLED_ENV_NAME] === "true" ? configuredAddonPrice(e) : "";
  }

  /** Adding needs the switch; removing what a subscription already carries does not. */
  const addonPriceFor = (e: BillingEnv, on: boolean): string => (on ? runningAddonPrice(e) : configuredAddonPrice(e));

  const priceIdOf = (price: string | { id: string } | null | undefined): string | undefined => (typeof price === "string" ? price : price?.id);

  /**
   * The add-on set to a plan's own Price cannot be told apart from the plan's
   * item, so removing it could delete the plan. Nothing is offered or changed.
   */
  const addonIsPlanPrice = (price: string, e: BillingEnv): boolean => TIERS.some((tier) => (e[STRIPE_PRICE_ENV[tier.id]]?.trim() ?? "") === price);
  const ADDON_IS_PLAN_PRICE = "The store add-on is set to a plan's Price.";

  /**
   * A running plan that may be changed: its one plan item, and the store add-on's item when it carries one.
   * Only the add-on's own removal passes `addonPrice`.
   */
  async function openRunningPlan(sessionIdArg: string, op: Op, addonPrice: string = runningAddonPrice(env())) {
    const { key, mode, sessionId, sub } = await open(sessionIdArg, op);
    const e = env();
    const notChangeable = (why: string): never => planRefusal(sessionId, op, mode, "plan_not_changeable", `${why} The plan was not changed.`);
    if (sub.status !== "active") return notChangeable("The subscription is not active.");
    if (sub.pause_collection) return notChangeable("The subscription's collection is paused.");
    if (cancelScheduledOf(sub)) return notChangeable("The subscription is set to cancel.");
    if (sub.pending_update) {
      try {
        notChangeable("A plan change is already waiting on its payment.");
      } catch (error) {
        whileMoneyMoves(error);
      }
    }
    const items = sub.items?.data ?? [];
    const addons = addonPrice === "" ? [] : items.filter((i) => priceIdOf(i.price) === addonPrice);
    const plans = items.filter((i) => !addons.includes(i));
    const item = plans[0];
    if (sub.items?.has_more || plans.length !== 1 || addons.length > 1 || !item?.id || !item.price) return notChangeable("The subscription does not have exactly one priced item.");
    const fromPrice = priceIdOf(item.price)!;
    const fromTier = tierOfPrice(fromPrice, e);
    if (fromTier === null) return notChangeable("The subscription's price is none of the three plan prices.");
    return { key, mode, sessionId, sub, e, itemId: item.id, fromTier, addonItemId: addons[0]?.id ?? null, notChangeable };
  }

  /** No money still moving on this subscription, so a change bills only what it says. */
  async function assertSettled({ key, mode, sessionId, sub, notChangeable }: Awaited<ReturnType<typeof openRunningPlan>>, op: Op): Promise<void> {
    if ((await openInvoices(key, mode, sessionId, sub.id, op, 1)).data.length > 0) return notChangeable("The subscription has an unpaid invoice.");
    if ((await invoicesIn("draft", key, mode, sessionId, sub.id, op, 1)).data.length > 0) return notChangeable("The subscription has a draft invoice.");
    if (await hasPendingItems(key, mode, sessionId, sub, op)) return notChangeable("The customer has pending charges.");
  }

  /**
   * The gate, the session and its subscription, then every condition a plan
   * change needs (`./plan-change`), each refused by name before any write:
   * active, not paused, no cancel scheduled, no change already waiting, one
   * plan item on a price of ours, no open or draft invoice, no pending item, a
   * different tier, and one this subscription's mode sells with its price set.
   * The store add-on's item (ADR-0060), while SHOP_ENABLED is on, is left as it is.
   */
  async function openPlanChange(args: { readonly sessionId: string; readonly tier: TierId }, op: Op) {
    const running = await openRunningPlan(args.sessionId, op);
    const { key, mode, sessionId, sub, e, itemId, fromTier } = running;
    const toTier = args.tier;
    if (typeof toTier !== "string" || !tierSellable(toTier, sub.livemode ? "available_only" : tierSaleOf(e, mode))) {
      return planRefusal(sessionId, op, mode, "tier_not_for_sale", "That plan cannot be bought today. The plan was not changed.");
    }
    if (toTier === fromTier) return planRefusal(sessionId, op, mode, "same_tier", "The subscription is already on that plan. Nothing was changed.");
    const toPriceEnv = STRIPE_PRICE_ENV[toTier];
    const toPrice = e[toPriceEnv]?.trim() ?? "";
    if (!PRICE_ID.test(toPrice)) throw new BillingError("not_configured", `${toPriceEnv} is not set to a Stripe Price id (price_). The plan was not changed.`, { sessionId });
    await assertSettled(running, op);
    return { key, mode, sessionId, sub, itemId, fromTier, toTier, toPrice };
  }

  async function shopAddonState(args: { readonly sessionId: string }): Promise<boolean | null> {
    if (runningAddonPrice(env()) === "" || addonIsPlanPrice(runningAddonPrice(env()), env())) return null;
    const { sub } = await open(args.sessionId, "inspectSubscription");
    if (sub.status !== "active" || sub.items?.has_more) return null;
    return (sub.items?.data ?? []).some((i) => priceIdOf(i.price) === runningAddonPrice(env()));
  }

  /** Whether the subscription carries the add-on, shop on or off. No request at all without a configured Price. */
  async function shopAddonCarried(args: { readonly sessionId: string }): Promise<boolean | null> {
    const price = configuredAddonPrice(env());
    if (price === "" || addonIsPlanPrice(price, env())) return null;
    const { sub } = await open(args.sessionId, "inspectSubscription");
    if (sub.status !== "active" || sub.items?.has_more) return null;
    return (sub.items?.data ?? []).some((i) => priceIdOf(i.price) === price);
  }

  /** The proration's own lines only: the amount shown is for the add-on and nothing else. */
  async function previewShopAddon(args: { readonly sessionId: string; readonly on: boolean }): Promise<ShopAddonPreview | null> {
    const op: Op = "previewPlanChange";
    const addonPrice = addonPriceFor(env(), args.on);
    const running = await openRunningPlan(args.sessionId, op, addonPrice);
    const { key, mode, sessionId, sub, e, addonItemId, notChangeable } = running;
    if (addonPrice === "") return notChangeable("The store add-on is not sold here.");
    if (addonIsPlanPrice(addonPrice, e)) return notChangeable(ADDON_IS_PLAN_PRICE);
    if (args.on === (addonItemId !== null)) return null;
    if (args.on) await shopAddonPrice(e, key, mode);
    await assertSettled(running, op);
    const prorationDate = new Date(Math.floor(now().getTime() / 1000) * 1000);
    return readShopAddonPreview(running, args.on, addonPrice, prorationDate, op);
  }

  /**
   * The provider's preview of the add-on's proration from `prorationDate`. A
   * removal is previewed this way only to learn the amount: it is then made with
   * no proration and the amount goes on the customer's balance.
   */
  async function readShopAddonPreview(running: Awaited<ReturnType<typeof openRunningPlan>>, on: boolean, addonPrice: string, prorationDate: Date, op: Op): Promise<ShopAddonPreview> {
    const { key, mode, sessionId, sub, addonItemId } = running;
    const item: [string, string][] = on
      ? [["subscription_details[items][0][price]", addonPrice], ["subscription_details[items][0][quantity]", "1"]]
      : [["subscription_details[items][0][id]", addonItemId!], ["subscription_details[items][0][deleted]", "true"]];
    const preview = await request(
      key,
      mode,
      {
        op,
        method: "POST",
        path: "/v1/invoices/create_preview",
        params: new URLSearchParams([
          ["subscription", sub.id],
          ...item,
          ["subscription_details[proration_behavior]", "always_invoice"],
          ["subscription_details[proration_date]", String(prorationDate.getTime() / 1000)],
        ]),
        sessionId,
      },
      ShopAddonPreviewBody,
    );
    const unusable = (why: string) => new BillingError("malformed_response", why, { sessionId });
    if (preview.livemode !== sub.livemode) throw unusable("Stripe previewed the add-on in a mode other than the subscription's.");
    if (preview.lines.has_more || preview.lines.data.length === 0 || preview.lines.data.some((line) => line.parent?.subscription_item_details?.proration !== true)) {
      throw unusable("Stripe's preview holds more than the add-on's proration. Nothing was changed.");
    }
    // Adding: `amount_due` is the proration after any credit. Removing: the credit is the negative total.
    const amountCents = on ? preview.amount_due : -preview.total;
    if (amountCents < 0 || (on && preview.total <= 0)) throw unusable("Stripe's preview runs the wrong way for this change. Nothing was changed.");
    // An amount already owed is inside `amount_due`, so no line about Shop alone would be true.
    if (on && preview.starting_balance > 0) throw unusable("The customer owes a balance, so the preview is not the add-on's amount alone. Nothing was changed.");
    // Removing: a balance already owed that is at least the credit (an add too small to charge, say) takes all
    // of it, so it comes off the next bill and none is left as credit.
    // Adding: the preview does not apply Stripe's minimum charge, so the invoice itself carries a smaller amount to the next bill.
    const due = !on
      ? amountCents > 0 && preview.starting_balance >= amountCents
        ? "next_bill"
        : undefined
      : amountCents === 0
        ? "credit"
        : amountCents < STRIPE_MIN_CHARGE_CENTS
          ? "next_bill"
          : "card";
    return { on, amountCents, ...(due ? { due } : {}), currency: preview.currency, prorationDate, test: mode === "test" && !sub.livemode };
  }

  /** Whether a fresh read, sent once, shows the add-on. Null: the read cannot say. */
  async function addonCarriedNow(key: string, mode: "test" | "live", sessionId: string, subId: string, addonPrice: string): Promise<boolean | null> {
    try {
      const sub = await request(key, mode, { op: "retrieveSubscription", method: "GET", path: `/v1/subscriptions/${subId}`, sessionId, once: true }, SubscriptionBody);
      if (sub.items === undefined || sub.items === null || sub.items.has_more) return null;
      return sub.items.data.some((i) => priceIdOf(i.price) === addonPrice);
    } catch (error) {
      if (error instanceof BillingError) return null;
      throw error;
    }
  }

  /** The same single read, for a failure that happened before the subscription was in hand. */
  async function addonCarriedBySession(sessionIdArg: string): Promise<boolean | null> {
    try {
      const sessionId = assertSessionId(sessionIdArg);
      const addonPrice = configuredAddonPrice(env());
      if (addonPrice === "" || addonIsPlanPrice(addonPrice, env())) return null;
      const { key, mode } = gatedSecretKey(env(), options.secretKey);
      const { subscription } = await request(
        key,
        mode,
        { op: "retrieveSession", method: "GET", path: `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, params: new URLSearchParams([["expand[]", "subscription"]]), sessionId, once: true },
        SessionBody,
      );
      if (subscription === null) return null;
      if (typeof subscription === "string") return addonCarriedNow(key, mode, sessionId, subscription, addonPrice);
      if (subscription.items === undefined || subscription.items === null || subscription.items.has_more) return null;
      return subscription.items.data.some((i) => priceIdOf(i.price) === addonPrice);
    } catch (error) {
      if (error instanceof BillingError) return null;
      throw error;
    }
  }

  /**
   * Adds or removes the store add-on on a running plan (ADR-0060), prorated at
   * once like a plan change. A failed charge leaves the subscription as it was
   * (`error_if_incomplete`). Adding needs the same sale rule and Price check as
   * checkout; removing needs only the switch. A removal is not invoiced: the
   * item goes with no proration, and the amount the owner was shown is then
   * added to their balance (`creditRemovedAddon`). The answer to the change is never
   * the proof: Stripe replays a saved answer to a resent form, so success comes
   * from a read made after it. A failure that cannot be told apart from a
   * change that landed (a timeout, a 5xx, an unreadable answer) is read once
   * too, and only the state asked for settles it. So is anything a second,
   * parallel request could have caused: unsettled, it is never "nothing changed".
   */
  async function changeShopAddon(args: { readonly sessionId: string; readonly on: boolean; readonly prorationDate: Date; readonly shownCreditCents?: number }): Promise<{ readonly on: boolean }> {
    const op: Op = "changePlan";
    // Everything up to the write: a failure here changed nothing.
    const ready = await (async () => {
      const prorationDate = assertProrationDate(args.prorationDate, now());
      const addonPrice = addonPriceFor(env(), args.on);
      const running = await openRunningPlan(args.sessionId, op, addonPrice);
      if (addonPrice === "") return running.notChangeable("The store add-on is not sold here.");
      if (addonIsPlanPrice(addonPrice, running.e)) return running.notChangeable(ADDON_IS_PLAN_PRICE);
      if (args.on === (running.addonItemId !== null)) return null;
      if (args.on) await shopAddonPrice(running.e, running.key, running.mode);
      await assertSettled(running, op).catch(whileMoneyMoves);
      let credit: ShopAddonPreview | null = null;
      if (!args.on) {
        credit = await readShopAddonPreview(running, false, addonPrice, prorationDate, op);
        // The amount credited is the amount shown. A price or discount changed since shows a fresh page.
        if (credit.amountCents !== args.shownCreditCents) {
          return planRefusal(running.sessionId, op, running.mode, "preview_expired", "The store add-on's credit is no longer the amount shown. Nothing was changed.");
        }
      }
      return { running, addonPrice, prorationDate, credit };
    })().catch(async (error: unknown) => {
      if (!(error instanceof BillingError) || !mayBeParallel(error)) return nothingSent(error);
      if ((await addonCarriedBySession(args.sessionId)) === args.on) return null;
      throw error;
    });
    // Already as asked, by a read just made.
    if (ready === null) return { on: args.on };
    const { running, addonPrice, prorationDate, credit } = ready;
    const { key, mode, sessionId, sub, addonItemId } = running;
    const unix = String(Math.floor(prorationDate.getTime() / 1000));
    const item: [string, string][] = args.on
      ? [["items[0][price]", addonPrice], ["items[0][quantity]", "1"], ["payment_behavior", "error_if_incomplete"]]
      : [["items[0][id]", addonItemId!], ["items[0][deleted]", "true"]];
    const billing: [string, string][] = args.on
      ? [["proration_behavior", "always_invoice"], ["proration_date", unix]]
      : [["proration_behavior", "none"], ...(credit!.amountCents > 0 ? [shopCreditMarker(addonItemId!, credit!.amountCents, credit!.currency)] : [])];
    const outOfDate = () => new BillingError("invalid_request", "That add-on form was out of date. This request made no change.", { sessionId, code: "addon_out_of_date" });
    // True when the answer is one Stripe saved for this key before this request was made.
    let savedAnswer = false;
    try {
      const updated = await request(
        key,
        mode,
        {
          op,
          method: "POST",
          path: `/v1/subscriptions/${sub.id}`,
          answered: (replayed, attempt) => {
            savedAnswer = replayed && attempt === 1;
          },
          params: new URLSearchParams([...item, ...billing]),
          sessionId,
          idempotencyKey: `cr_addon_${createHash("sha256").update(["addon.v1", sub.id, String(args.on), unix].join("\n"), "utf8").digest("hex")}`,
        },
        SubscriptionBody,
      );
      if (updated.livemode !== sub.livemode) throw new BillingError("malformed_response", "Stripe changed the add-on in a mode other than the subscription's.", { sessionId });
    } catch (error) {
      if (!(error instanceof BillingError)) throw error;
      const replayedFirst = error.attempts === 1 && (error as { replayed?: boolean }).replayed === true;
      // 402 is the key's own saved result, whichever attempt read it: the card was declined and nothing applied.
      if (error.status === 402) {
        if ((await addonCarriedNow(key, mode, sessionId, sub.id, addonPrice)) === args.on) return { on: args.on };
        if (replayedFirst) throw markNothingChanged(outOfDate());
        throw markNothingChanged(new BillingError("invalid_request", "The charge for the add-on did not go through. Nothing was changed.", { sessionId, status: 402, code: "payment_failed" }));
      }
      // The same key sent with another item: a removal form from before Shop was added again. Stripe did nothing with it.
      if ((error as { idempotencyMismatch?: boolean }).idempotencyMismatch) {
        if ((await addonCarriedNow(key, mode, sessionId, sub.id, addonPrice)) === args.on) return { on: args.on };
        throw markNothingChanged(outOfDate());
      }
      // A refusal can be a second request arriving after the first one's change, so it is read too.
      const after = await addonCarriedNow(key, mode, sessionId, sub.id, addonPrice);
      if (after === args.on) return { on: args.on };
      if (after !== null && refusedOutright(error)) markNothingChanged(error);
      throw error;
    }
    const carried = await addonCarriedNow(key, mode, sessionId, sub.id, addonPrice);
    if (carried === null) throw new BillingError("transport", "The add-on change was sent, but the subscription could not be read after it.", { sessionId });
    if (carried !== args.on) {
      if (savedAnswer) throw outOfDate();
      // This request's own change applied, and something else changed it back before the read.
      throw new BillingError("transport", "The add-on change applied, but the subscription no longer shows it.", { sessionId });
    }
    return { on: args.on };
  }

  /** Adds whatever credit the subscription still records as owed (`./shop-addon-credit`). */
  async function payOwedShopCredit(key: string, mode: "test" | "live", sessionId: string, sub: Subscription): Promise<void> {
    if (!owesShopCredit(sub.metadata)) return;
    await payShopCredits(
      {
        listBalance: (customer, after) =>
          request(
            key,
            mode,
            { op: "listCustomerBalance", method: "GET", path: `/v1/customers/${customer}/balance_transactions`, params: new URLSearchParams([["limit", "100"], ...(after ? [["starting_after", after]] : [])]), sessionId },
            BalanceTransactionList,
          ),
        addCredit: (customer, params, idempotencyKey) =>
          request(key, mode, { op: "creditCustomerBalance", method: "POST", path: `/v1/customers/${customer}/balance_transactions`, params, sessionId, idempotencyKey }, z.object({ id: z.string() })),
        clearMarker: (subId, marker) =>
          request(key, mode, { op: "clearShopCredit", method: "POST", path: `/v1/subscriptions/${subId}`, params: new URLSearchParams([[`metadata[${marker}]`, ""], ["proration_behavior", "none"]]), sessionId }, z.object({ id: z.string() })),
      },
      { id: sub.id, status: sub.status, customer: customerOf(sub, sessionId), metadata: sub.metadata },
    );
  }

  /**
   * After a removal, and after any repeat of one. A failure says the add-on is
   * gone and its credit is not there yet: the marker stays, and Stripe's
   * subscription events try again (`payCreditFromEvent`).
   */
  async function creditRemovedAddon(sessionIdArg: string): Promise<void> {
    try {
      const { key, mode, sessionId, sub } = await open(sessionIdArg, "changePlan");
      await payOwedShopCredit(key, mode, sessionId, sub);
    } catch (error) {
      if (!(error instanceof BillingError)) throw error;
      throw new BillingError("upstream", "The add-on was removed, and its credit is not confirmed yet.", { sessionId: sessionIdArg, code: "addon_credit_pending" });
    }
  }

  async function setShopAddon(args: { readonly sessionId: string; readonly on: boolean; readonly prorationDate: Date; readonly shownCreditCents?: number }): Promise<{ readonly on: boolean }> {
    const done = await changeShopAddon(args);
    if (!args.on) await creditRemovedAddon(args.sessionId);
    return done;
  }

  /**
   * The webhook's retry of a credit still owed. The event only says which
   * subscription to read: what is owed comes from a fresh read of it.
   */
  async function payCreditFromEvent(event: StripeEvent, e: BillingEnv): Promise<void> {
    if (event.type !== "customer.subscription.updated" && event.type !== "customer.subscription.deleted") return;
    const seen = SubscriptionDeletedObject.safeParse(event.data.object);
    if (!seen.success || !owesShopCredit(seen.data.metadata)) return;
    const owner = await sessionOfSubscription(e, seen.data.id, event.livemode);
    if (owner === null) return;
    const { key, mode } = gatedSecretKey(e, options.secretKey);
    const sub = await readSubscription(key, mode, owner.sessionId, seen.data.id, "retrieveSubscription");
    if (sub.livemode !== event.livemode) throw new BillingError("malformed_response", "A signed event and its subscription disagree on mode.");
    await payOwedShopCredit(key, mode, owner.sessionId, sub);
  }

  async function previewPlanChange(args: { readonly sessionId: string; readonly tier: TierId }): Promise<PlanChangePreview> {
    const op: Op = "previewPlanChange";
    const { key, mode, sessionId, sub, itemId, fromTier, toTier, toPrice } = await openPlanChange(args, op);
    const prorationDate = new Date(Math.floor(now().getTime() / 1000) * 1000);
    const preview = await request(
      key,
      mode,
      {
        op,
        method: "POST",
        path: "/v1/invoices/create_preview",
        params: new URLSearchParams([
          ["subscription", sub.id],
          ["subscription_details[items][0][id]", itemId],
          ["subscription_details[items][0][price]", toPrice],
          ["subscription_details[proration_behavior]", "always_invoice"],
          ["subscription_details[proration_date]", String(prorationDate.getTime() / 1000)],
        ]),
        sessionId,
      },
      PlanChangePreviewBody,
    );
    if (preview.livemode !== sub.livemode) throw new BillingError("malformed_response", "Stripe previewed the plan change in a mode other than the subscription's.", { sessionId });
    if (preview.lines.has_more) throw new BillingError("malformed_response", "Stripe's plan change preview has more lines than it returned. Nothing was changed.", { sessionId });
    // Carried usage goes on the proration invoice, so it is part of the amount shown.
    const carried = (line: (typeof preview.lines.data)[number]) => carryUsage && line.parent?.type === "invoice_item_details" && line.parent.invoice_item_details?.proration !== true;
    const net = preview.lines.data.filter((line) => line.parent?.subscription_item_details?.proration === true || carried(line)).reduce((sum, line) => sum + line.amount, 0);
    return {
      sessionId,
      fromTier,
      toTier,
      direction: tierRank(toTier) > tierRank(fromTier) ? "upgrade" : "downgrade",
      ...splitProration(net),
      currency: preview.currency,
      prorationDate,
      test: mode === "test" && !sub.livemode,
    };
  }

  async function changePlan(args: { readonly sessionId: string; readonly tier: TierId; readonly prorationDate: Date }): Promise<PlanChangeResult> {
    const op: Op = "changePlan";
    const prorationDate = assertProrationDate(args.prorationDate, now());
    const { key, mode, sessionId, sub, itemId, toTier, toPrice } = await openPlanChange(args, op);
    const unix = String(Math.floor(prorationDate.getTime() / 1000));
    // A double click sends one key, so Stripe answers both with the one change.
    const idempotencyKey = `cr_plan_${createHash("sha256").update(["plan.v1", sub.id, itemId, toPrice, unix].join("\n"), "utf8").digest("hex")}`;
    const updated = await request(
      key,
      mode,
      {
        op,
        method: "POST",
        path: `/v1/subscriptions/${sub.id}`,
        params: new URLSearchParams([
          ["items[0][id]", itemId],
          ["items[0][price]", toPrice],
          ["proration_behavior", "always_invoice"],
          ["proration_date", unix],
          // An upgrade whose charge fails is not applied: Stripe keeps the old price.
          ["payment_behavior", "pending_if_incomplete"],
        ]),
        sessionId,
        idempotencyKey,
      },
      SubscriptionBody,
    );
    if (updated.livemode !== sub.livemode) throw new BillingError("malformed_response", "Stripe changed the plan in a mode other than the subscription's.", { sessionId });
    if (updated.pending_update) return planRefusal(sessionId, op, mode, "payment_failed", "The charge for the plan change did not go through. The plan was not changed.");
    const items = updated.items?.data ?? [];
    const price = (items.find((i) => i.id === itemId) ?? items[0])?.price;
    if ((typeof price === "string" ? price : price?.id) !== toPrice) throw new BillingError("malformed_response", "Stripe did not confirm the new plan's price.", { sessionId });
    return { sessionId, tier: toTier, test: mode === "test" && !updated.livemode };
  }

  const subscriptions: SubscriptionControls & SubscriptionPortal & SubscriptionPlanChange & SubscriptionShopAddon = {
    shopAddonState,
    shopAddonCarried,
    previewShopAddon,
    setShopAddon,
    portalSession,
    previewPlanChange,
    changePlan,

    async cancel(args): Promise<SubscriptionCancelResult> {
      const timing = assertCancelTiming(args.timing);
      // Issue #897: a failure before the write leaves the plan as it was.
      const { key, mode, sessionId, sub } = await open(args.sessionId, "cancelSubscription").catch(nothingSent);
      const test = mode === "test" && !sub.livemode;

      if (timing === "immediately") {
        let ended = sub;
        let changed = false;
        if (sub.status !== "canceled") {
          ended = await request(
            key,
            mode,
            {
              op: "cancelSubscription",
              method: "DELETE",
              path: `/v1/subscriptions/${sub.id}`,
              params: new URLSearchParams([
                ["invoice_now", "false"],
                ["prorate", "false"],
              ]),
              sessionId,
              // A DELETE whose answer was lost may have landed: read first.
              reconcile: async () => {
                const current = await readSubscription(key, mode, sessionId, sub.id, "cancelSubscription");
                return current.status === "canceled" ? current : null;
              },
            },
            SubscriptionBody,
          );
          changed = true;
        }
        const effectiveAt = dateOf(ended.ended_at) ?? dateOf(ended.canceled_at) ?? now();
        const voidedInvoices = await voidOpenInvoices(key, mode, sessionId, sub.id);
        return { sessionId, timing, effectiveAt, voidedInvoices, changed, test };
      }

      if (sub.status === "canceled") refuse(sessionId, "subscription_canceled", "The subscription is already canceled, so it cannot be set to cancel at period end.", "cancelSubscription", mode);
      // L6: pending items (prorations included) are collected at the period
      // end, so "You won't be charged after that" would be false. Checked on
      // a repeat too, before the no-change answer, so a held notice is never
      // released over a charge still to come.
      if (await hasPendingItems(key, mode, sessionId, sub, "cancelSubscription").catch(nothingSent)) {
        refuse(sessionId, "pending_charges", "The customer has pending charges that Stripe would collect at the period end. Nothing was changed.", "cancelSubscription", mode);
      }
      if (sub.cancel_at_period_end) {
        const effectiveAt = periodEndOf(sub);
        if (!effectiveAt) throw new BillingError("malformed_response", "Stripe named no period end for a subscription set to cancel.", { sessionId });
        return { sessionId, timing, effectiveAt, voidedInvoices: 0, changed: false, test };
      }
      const updated = await request(
        key,
        mode,
        { op: "cancelSubscription", method: "POST", path: `/v1/subscriptions/${sub.id}`, params: new URLSearchParams([["cancel_at_period_end", "true"]]), sessionId },
        SubscriptionBody,
      ).catch((error: unknown) => {
        if (error instanceof BillingError && refusedOutright(error)) markNothingChanged(error);
        throw error;
      });
      const effectiveAt = periodEndOf(updated);
      if (!updated.cancel_at_period_end || !effectiveAt) {
        throw new BillingError("malformed_response", "Stripe did not confirm the cancel at period end.", { sessionId });
      }
      return { sessionId, timing, effectiveAt, voidedInvoices: 0, changed: true, test };
    },

    async pause(args): Promise<SubscriptionPauseResult> {
      const resumesAt = assertResumesAt(args.resumesAt, now());
      const { key, mode, sessionId, sub } = await open(args.sessionId, "pauseSubscription");
      const test = mode === "test" && !sub.livemode;
      if (sub.status === "canceled" || sub.status === "incomplete_expired") {
        refuse(sessionId, "subscription_canceled", "The subscription is already canceled, so it cannot be paused.", "pauseSubscription", mode);
      }
      // L4: a cancel-scheduled subscription is refused, before the no-change
      // answer, so a repeat never re-confirms a pause the cancel will end.
      if (cancelScheduledOf(sub)) {
        refuse(sessionId, "cancel_pending", "The subscription is already set to cancel, so it cannot be paused. Nothing was changed.", "pauseSubscription", mode);
      }
      const wanted = resumesAt ? Math.floor(resumesAt.getTime() / 1000) : null;
      const current = sub.pause_collection ?? null;
      if (current && current.behavior === "void" && (current.resumes_at ?? null) === wanted) {
        return { sessionId, resumesAt: dateOf(wanted), changed: false, test };
      }
      const unpaid = await openInvoices(key, mode, sessionId, sub.id, "pauseSubscription", 1);
      if (unpaid.data.length > 0) {
        refuse(sessionId, "open_invoice", "The subscription has an unpaid invoice that would keep being retried during a pause. Nothing was changed.", "pauseSubscription", mode);
      }
      // L4a: a draft made before the pause is outside `void`'s reach and can
      // finalize and charge for the paused time. Any draft refuses; a failed
      // read throws above and refuses too. Nothing here deletes, voids or
      // finalizes the draft to get past this: that is a money decision.
      const drafts = await invoicesIn("draft", key, mode, sessionId, sub.id, "pauseSubscription", 1);
      if (drafts.data.length > 0) {
        refuse(sessionId, "draft_invoice", "The subscription has a draft invoice that could still charge for the paused time. Nothing was changed.", "pauseSubscription", mode);
      }
      const params = new URLSearchParams([["pause_collection[behavior]", "void"]]);
      if (wanted !== null) params.append("pause_collection[resumes_at]", String(wanted));
      else if (current?.resumes_at != null) params.append("pause_collection[resumes_at]", "");
      const updated = await request(key, mode, { op: "pauseSubscription", method: "POST", path: `/v1/subscriptions/${sub.id}`, params, sessionId }, SubscriptionBody);
      if (updated.pause_collection?.behavior !== "void") throw new BillingError("malformed_response", "Stripe did not confirm the pause.", { sessionId });
      return { sessionId, resumesAt: dateOf(updated.pause_collection.resumes_at), changed: true, test };
    },

    async inspect(args): Promise<SubscriptionInspection> {
      const { key, mode, sessionId, sub } = await open(args.sessionId, "inspectSubscription");
      const status = sub.status as SubscriptionStatus;
      if (!(SUBSCRIPTION_STATUSES as readonly string[]).includes(status)) {
        throw new BillingError("malformed_response", "Stripe reported a subscription status this adapter does not know.", { sessionId });
      }
      const unpaid = await openInvoices(key, mode, sessionId, sub.id, "inspectSubscription", INSPECT_OPEN_LIMIT);
      const drafts = await invoicesIn("draft", key, mode, sessionId, sub.id, "inspectSubscription", 1);
      const pending = await hasPendingItems(key, mode, sessionId, sub, "inspectSubscription");
      const cancelScheduled = cancelScheduledOf(sub);
      const attempts = unpaid.data.map((invoice) => invoice.next_payment_attempt).filter((v): v is number => typeof v === "number");
      const nextChargeAt = await nextCharge(key, mode, sessionId, sub, liveBillingEnabled(env()));
      return {
        live: sub.livemode,
        nextChargeAt,
        nextPaymentAttemptAt: attempts.length > 0 ? new Date(Math.min(...attempts) * 1000) : null,
        sessionId,
        status,
        paused: Boolean(sub.pause_collection),
        resumesAt: dateOf(sub.pause_collection?.resumes_at),
        cancelAtPeriodEnd: sub.cancel_at_period_end,
        cancelAt: cancelScheduled ? periodEndOf(sub) : null,
        cancelScheduled,
        hasOpenInvoice: unpaid.data.length > 0,
        hasDraftInvoice: drafts.data.length > 0,
        hasPendingItems: pending,
        test: mode === "test" && !sub.livemode,
      };
    },

    async resume(args): Promise<SubscriptionResumeResult> {
      const { key, mode, sessionId, sub } = await open(args.sessionId, "resumeSubscription");
      const test = mode === "test" && !sub.livemode;
      if (sub.status === "canceled" || sub.status === "incomplete_expired") {
        refuse(sessionId, "subscription_canceled", "The subscription is already canceled, so it cannot be resumed.", "resumeSubscription", mode);
      }
      if (!sub.pause_collection) return { sessionId, changed: false, test };
      const updated = await request(
        key,
        mode,
        { op: "resumeSubscription", method: "POST", path: `/v1/subscriptions/${sub.id}`, params: new URLSearchParams([["pause_collection", ""]]), sessionId },
        SubscriptionBody,
      );
      if (updated.pause_collection) throw new BillingError("malformed_response", "Stripe did not confirm the resume.", { sessionId });
      return { sessionId, changed: true, test };
    },
  };

  return {
    createCheckoutSession,
    onEvent(next: BillingEventHandler): void {
      handler = next;
    },
    checkoutSessionContext,
    recentCheckoutsFor,
    hasCompletedCheckout,
    checkoutReceiptFacts,
    receiveWebhook,
    checkoutSessionStatus,
    invoicePaidEvent,
    subscriptions,
  };
}
