/**
 * Subscription lifecycle controls: cancel, pause and resume a subscription on
 * the billing provider (ADR-0022 decision 6d, console slice 6, "build now,
 * gated"). Types, the argument checks both adapters run, and the gate that
 * decides whether a live-money call may be made at all.
 *
 * The vocabulary is ours, not Stripe's (ADR-0005): a timing, a resume date, a
 * checkout session id. The Stripe adapter maps these onto
 * `cancel_at_period_end`, `DELETE /v1/subscriptions/:id` and
 * `pause_collection`; the fake keeps the same states in memory.
 *
 * THE GATE. Nothing here charges, cancels or pauses real money until Brendan
 * turns it on. A lifecycle call on the live adapter refuses:
 *   not_configured  STRIPE_SECRET_KEY unset, empty, or not a Stripe secret or
 *                   restricted key (a publishable key is refused here too);
 *   live_disabled   a live-mode key (`sk_live_`, `rk_live_`), or a live-mode
 *                   session id or object, while BILLING_LIVE_ENABLED is not
 *                   exactly `true`.
 * Test-mode keys (`sk_test_`, `rk_test_`) are allowed: they move no money.
 * The gate is read at call time, so flipping the flag needs no redeploy of
 * this code, only of the environment.
 */

import { BillingError } from "./errors";
import type { TierSale } from "./tiers";

/**
 * When a cancel takes effect. There is no default on purpose: an operator
 * choosing between "the customer keeps what they paid for" and "service stops
 * now" must say which.
 *   at_period_end  service continues to the end of the paid period, then the
 *                  subscription ends. Nothing is refunded or prorated, because
 *                  nothing unused is taken away.
 *   immediately    the subscription ends now. Stripe's defaults apply and are
 *                  relied on by name: no proration credit and no final invoice
 *                  (`prorate` and `invoice_now` both default to false per
 *                  docs.stripe.com/api/subscriptions/cancel, read 2026-09-27).
 *                  A refund is a separate act this interface does not offer.
 */
export type SubscriptionCancelTiming = "at_period_end" | "immediately";

export const SUBSCRIPTION_CANCEL_TIMINGS: readonly SubscriptionCancelTiming[] = Object.freeze(["at_period_end", "immediately"]);

export interface CancelSubscriptionArgs {
  /** The tenant's `activeSessionId`: the Checkout Session that started the subscription. */
  readonly sessionId: string;
  readonly timing: SubscriptionCancelTiming;
}

export interface SubscriptionCancelResult {
  readonly sessionId: string;
  readonly timing: SubscriptionCancelTiming;
  /** When service ends: the moment of cancel for `immediately`, the paid period's end for `at_period_end`. */
  readonly effectiveAt: Date;
  /**
   * `immediately` only: the subscription's open (finalized, unpaid) invoices
   * voided after the cancel, so none can ever be collected, by retry or by
   * hand. Stripe already stops automatic collection on a cancel
   * (`auto_advance` false on open and draft invoices), but an open invoice
   * can still be paid manually; voiding makes "You won't be charged again"
   * true without a condition. Always 0 for `at_period_end`, where the paid
   * period continues and an overdue invoice for it is still owed until the
   * end. Drafts are not voided (Stripe cannot void a draft) and are never
   * finalized once the subscription is canceled.
   */
  readonly voidedInvoices: number;
  /** False when the subscription was already in the requested state and nothing changed (a repeated click). */
  readonly changed: boolean;
  /** True for a Stripe test-mode (or fake) subscription: no real money moved. */
  readonly test: boolean;
}

/**
 * Pause pauses COLLECTION, not service: Stripe's `pause_collection`, with
 * behavior `void`, fixed. While paused, invoices the subscription generates are
 * voided, so the customer owes nothing for the paused time, now or later.
 * `keep_as_draft` (bill the paused time later) and `mark_uncollectible` are
 * not offered: a pause that quietly builds a debt is not month to month. The
 * subscription stays `active` at Stripe; whether the site keeps serving while
 * paused is the platform's decision, not the billing provider's.
 *
 * A pause is REFUSED (`invalid_request`, code `open_invoice`) while the
 * subscription has an open invoice: Stripe keeps retrying invoices created
 * before a pause (docs.stripe.com/billing/subscriptions/pause-payment, read
 * 2026-09-27), so the customer could be charged during the pause. Forgiving
 * that invoice is a money decision this interface does not make.
 */
export interface PauseSubscriptionArgs {
  readonly sessionId: string;
  /**
   * When collection resumes by itself, strictly in the future, or null to stay
   * paused until `resume` is called. Required, never defaulted: an open-ended
   * pause is a choice, not an omission.
   */
  readonly resumesAt: Date | null;
}

export interface SubscriptionPauseResult {
  readonly sessionId: string;
  readonly resumesAt: Date | null;
  /** False when it was already paused with the same resume date. */
  readonly changed: boolean;
  readonly test: boolean;
}

export interface ResumeSubscriptionArgs {
  readonly sessionId: string;
}

export interface SubscriptionResumeResult {
  readonly sessionId: string;
  /** False when collection was not paused, so there was nothing to resume. */
  readonly changed: boolean;
  readonly test: boolean;
}

export interface InspectSubscriptionArgs {
  readonly sessionId: string;
}

/** Stripe's subscription statuses (docs.stripe.com/api/subscriptions/object, read 2026-09-27). Any other value is `malformed_response`, never a guess. */
export type SubscriptionStatus = "incomplete" | "incomplete_expired" | "trialing" | "active" | "past_due" | "canceled" | "unpaid" | "paused";

export const SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = Object.freeze([
  "incomplete",
  "incomplete_expired",
  "trialing",
  "active",
  "past_due",
  "canceled",
  "unpaid",
  "paused",
]);

/**
 * What the provider says about a subscription right now: the one read the
 * console's preflight and the account page's paused line rest on (INV-28 L4,
 * L4a, L6; ADR-0025). Facts only, no personal data: no customer name, email,
 * card, amount or invoice id.
 *
 * `status` is the provider's own (`past_due` included, which is what makes the
 * `payment_failed` reason offerable). Stripe's `paused` status is NOT a pause
 * of collection: it is a trial that ended without a payment method. Our pause
 * is `paused` below. `cancelAtPeriodEnd` is Stripe's flag; `cancelAt` is when a
 * scheduled cancel takes effect, set by either route (the flag, or a
 * `cancel_at` date), and `cancelScheduled` is true for either on a subscription
 * that has not ended. The three `has` fields are each one read, answered
 * truthfully or not at all: a failed read throws, it never reads as false.
 */
export interface SubscriptionInspection {
  readonly sessionId: string;
  readonly status: SubscriptionStatus;
  /** Collection is paused (`pause_collection` set). */
  readonly paused: boolean;
  /** When a paused collection resumes by itself, or null (not paused, or paused until resumed). */
  readonly resumesAt: Date | null;
  readonly cancelAtPeriodEnd: boolean;
  /** When a scheduled cancel takes effect, or null when none is scheduled. */
  readonly cancelAt: Date | null;
  /** A cancel is scheduled and the subscription has not ended yet. */
  readonly cancelScheduled: boolean;
  /** The subscription has a finalized, unpaid invoice. */
  readonly hasOpenInvoice: boolean;
  /** The subscription has a draft invoice (one that can still finalize and charge). */
  readonly hasDraftInvoice: boolean;
  /** The customer has invoice items not yet on any invoice, which the next invoice would collect. */
  readonly hasPendingItems: boolean;
  /** True for a Stripe test-mode (or fake) subscription. */
  readonly test: boolean;
  /**
   * The subscription's own mode at the provider (Stripe's `livemode`): the
   * flag a live-or-test line keys on (INV-28 L10-gg4), never an environment
   * guess. The fake is always false. Required since sprint hh wave C, as are
   * the two dates below.
   */
  readonly live: boolean;
  /**
   * When the provider will next charge the subscription, as the provider
   * schedules it (Stripe: the next invoice preview's `next_payment_attempt`),
   * never computed from the period end. Null when no charge is scheduled:
   * ended, collection paused, nothing due, or the provider names no date.
   */
  readonly nextChargeAt: Date | null;
  /**
   * When an open (unpaid) invoice is next retried, the earliest across open
   * invoices (Stripe: `next_payment_attempt`). Null when none is open or no
   * retry is scheduled.
   */
  readonly nextPaymentAttemptAt: Date | null;
}

/**
 * The read beside the lifecycle. A separate interface so a caller that only
 * pauses or cancels (and its test doubles) need not implement it; both
 * adapters implement it, and `subscriptionLifecycleFromEnv` returns both
 * together (`SubscriptionControls`). Same gate, same refusals as the lifecycle:
 * a read against a live-mode key or object refuses `live_disabled` while live
 * billing is off.
 */
export interface SubscriptionReader {
  inspect(args: InspectSubscriptionArgs): Promise<SubscriptionInspection>;
  /** The customer's unpaid bill, for the cancel wording. A failed read throws; it never reads as none. */
  waitingBill(args: InspectSubscriptionArgs): Promise<WaitingBill>;
  /**
   * True only when the plan ended because every card retry failed, and nothing
   * is left that the provider would charge. That last bill is let go (Brendan,
   * 2026-12-26). Any other end, or any bill it cannot be sure of, is false. A
   * failed read throws.
   */
  lastBillLetGo(args: InspectSubscriptionArgs): Promise<boolean>;
}

/**
 * The bills the customer has not paid yet, across the whole customer and not
 * only the plan, reduced to what the cancel wording can state.
 *   none     no unpaid bill;
 *   plan     exactly one, for the plan's current period, dates included;
 *   separate exactly one, not made by the plan;
 *   unclear  anything one amount cannot describe: more than one bill, an
 *            invoice item waiting beside a bill, a bill the provider will not
 *            collect by itself, or a plan bill for other dates.
 * `amountCents` is what the provider will charge, account credit or balance
 * included. No invoice id, customer field or card is kept.
 */
export type WaitingBill =
  | { readonly kind: "none" }
  | { readonly kind: "unclear" }
  | { readonly kind: "plan"; readonly amountCents: number; readonly periodStart: Date; readonly planEndsAt: Date }
  | { readonly kind: "separate"; readonly amountCents: number; readonly planEndsAt: Date };

/** The lifecycle and its read, as both adapters provide them. */
export type SubscriptionControls = SubscriptionLifecycle & SubscriptionReader;

/**
 * The lifecycle half of `BillingProvider`. A namespace rather than three
 * top-level methods because `FakeBillingProvider` already has a test-only
 * `cancelSubscription(sessionId)` that simulates Stripe's webhook, called by
 * the customer's own cancel (`src/app/control/account/actions.ts`); a second,
 * real `cancelSubscription` with a different shape on the same object would
 * not typecheck and would be one letter from the wrong call.
 *
 * Refusals, all `BillingError`: `not_configured` and `live_disabled` (the
 * gate, above); `invalid_request` (a malformed argument, a session with no
 * subscription, a canceled subscription asked to pause, resume or cancel at
 * period end); `unknown_session`; `unauthorized`; and after retries
 * `rate_limited`, `upstream`, `timeout`, `transport`.
 *
 * A pause refuses, by `code`, before any write: `subscription_canceled`;
 * `cancel_pending` when a cancel is scheduled (L4); `open_invoice` (L4);
 * `draft_invoice` when any draft invoice exists (L4a). A cancel at period end
 * refuses `pending_charges` when the customer has pending invoice items (L6).
 * The invoice and invoice item reads behind those refusals are made on every
 * such call; if one fails, the call fails with it and nothing is written.
 */
export interface SubscriptionLifecycle {
  cancel(args: CancelSubscriptionArgs): Promise<SubscriptionCancelResult>;
  pause(args: PauseSubscriptionArgs): Promise<SubscriptionPauseResult>;
  resume(args: ResumeSubscriptionArgs): Promise<SubscriptionResumeResult>;
}

// ------------------------------------------------------------------- checks

/** A Checkout Session id as Stripe mints them (`cs_test_...`, `cs_live_...`), and the fake's (`cs_test_fake_...`). Goes into a URL path, so nothing else is accepted. */
const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9_]{1,200}$/;

export function assertSessionId(sessionId: unknown): string {
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) {
    throw new BillingError("invalid_request", "A subscription lifecycle call needs a Checkout Session id (cs_test_ or cs_live_).");
  }
  return sessionId;
}

export function assertCancelTiming(timing: unknown): SubscriptionCancelTiming {
  if (typeof timing !== "string" || !(SUBSCRIPTION_CANCEL_TIMINGS as readonly string[]).includes(timing)) {
    throw new BillingError("invalid_request", "A cancel needs an explicit timing: at_period_end or immediately.");
  }
  return timing as SubscriptionCancelTiming;
}

/** Null, or a valid Date strictly after `now`. Undefined is refused: the caller must say which. */
export function assertResumesAt(resumesAt: unknown, now: Date): Date | null {
  if (resumesAt === null) return null;
  if (!(resumesAt instanceof Date) || Number.isNaN(resumesAt.getTime())) {
    throw new BillingError("invalid_request", "A pause needs resumesAt: a Date, or null to pause until resumed.");
  }
  if (resumesAt.getTime() <= now.getTime()) {
    throw new BillingError("invalid_request", "A pause's resumesAt must be in the future.");
  }
  return resumesAt;
}

// --------------------------------------------------------------------- gate

export const STRIPE_SECRET_KEY_ENV = "STRIPE_SECRET_KEY";
export const BILLING_LIVE_ENABLED_ENV = "BILLING_LIVE_ENABLED";

export type BillingEnv = Readonly<Record<string, string | undefined>>;

/**
 * What a lifecycle call would meet, without making one: for a console
 * preflight that refuses by name before the confirm page. Never carries the
 * key.
 *   unconfigured   no usable secret key;
 *   test           a test-mode key: calls go to Stripe's test mode;
 *   live_disabled  a live key while BILLING_LIVE_ENABLED is not `true`;
 *   live           a live key and the flag: calls move real money.
 */
export type BillingGate = "unconfigured" | "test" | "live_disabled" | "live";

export function liveBillingEnabled(env: BillingEnv): boolean {
  return env[BILLING_LIVE_ENABLED_ENV]?.trim() === "true";
}

/**
 * Issue #55: Stripe's own required Terms checkbox (`consent_collection
 * [terms_of_service]=required`) needs a Terms URL in the Stripe account's
 * public details, and a session asked for it without one fails. So the
 * checkbox is asked for only once someone has set that URL in the account the
 * key belongs to and then set this to exactly `true`.
 */
export const STRIPE_TERMS_URL_SET_ENV = "STRIPE_TERMS_URL_SET";

export function stripeTermsUrlSet(env: BillingEnv): boolean {
  return env[STRIPE_TERMS_URL_SET_ENV]?.trim() === "true";
}

/**
 * Issue #62 (ADR-0037): set to exactly `true`, a TEST-mode key may sell and
 * switch to every tier, Growth and Command included, so their checkout and
 * plan changes can be proven against the Stripe sandbox. Ignored for a live
 * key and on Vercel Production: either sells only an `available` tier,
 * whatever this says.
 */
export const BILLING_TEST_TIERS_OPEN_ENV = "BILLING_TEST_TIERS_OPEN";

/**
 * The tiers a call in `mode` may sell (`tierSellable`). Never `every_tier`
 * for live, and never on Vercel Production (`VERCEL_ENV=production`), which
 * shares the test key with Preview today: the flag set there by mistake
 * still sells only an available tier (product review on PR #81).
 */
export function tierSaleOf(env: BillingEnv, mode: "test" | "live"): TierSale {
  if (mode !== "test" || env.VERCEL_ENV?.trim() === "production") return "available_only";
  return env[BILLING_TEST_TIERS_OPEN_ENV]?.trim() === "true" ? "every_tier" : "available_only";
}

function keyMode(key: string): "test" | "live" | null {
  if (/^(sk|rk)_test_[A-Za-z0-9]+/.test(key)) return "test";
  if (/^(sk|rk)_live_[A-Za-z0-9]+/.test(key)) return "live";
  return null;
}

export function billingGateOf(env: BillingEnv = process.env, secretKey?: string): BillingGate {
  const key = (secretKey ?? env[STRIPE_SECRET_KEY_ENV] ?? "").trim();
  const mode = key === "" ? null : keyMode(key);
  if (mode === null) return "unconfigured";
  if (mode === "test") return "test";
  return liveBillingEnabled(env) ? "live" : "live_disabled";
}

/** The key a lifecycle call may use, or the gate's refusal. The message names the variable, never the value. */
export function gatedSecretKey(env: BillingEnv, secretKey?: string): { key: string; mode: "test" | "live" } {
  const key = (secretKey ?? env[STRIPE_SECRET_KEY_ENV] ?? "").trim();
  const gate = billingGateOf(env, key);
  if (gate === "unconfigured") {
    throw new BillingError(
      "not_configured",
      key === ""
        ? `${STRIPE_SECRET_KEY_ENV} is not set, so no subscription can be changed.`
        : `${STRIPE_SECRET_KEY_ENV} is not a Stripe secret or restricted key (sk_ or rk_), so no subscription can be changed.`,
    );
  }
  if (gate === "live_disabled") throw liveDisabled();
  return { key, mode: gate === "test" ? "test" : "live" };
}

export function liveDisabled(): BillingError {
  return new BillingError(
    "live_disabled",
    `Live billing is off: a live-mode Stripe key or object is refused until ${BILLING_LIVE_ENABLED_ENV}=true is set. Nothing was changed.`,
  );
}
