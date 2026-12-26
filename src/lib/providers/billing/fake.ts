/**
 * Fake billing adapter. Settles instantly, no network, no keys, mirroring
 * `fakePlacesProvider` and `fakeModelProvider` so `npm test` and local
 * development pass with none.
 *
 * `createCheckoutSession` opens a TEST session and hands back a path into
 * our own app rather than a real Stripe-hosted page; a dev "fake checkout"
 * route calls `completeCheckout` the way a customer submitting a Stripe test
 * card would, and that call is what actually delivers `checkout.completed`
 * to the registered handler. `cancelSubscription` and `failPayment` are the
 * test-only equivalents of the other two events a real subscription's
 * lifecycle produces; nothing outside a test or a dev tool should call them.
 *
 * `FakeBillingProvider` is a wider interface than `BillingProvider` on
 * purpose: `completeCheckout`, `cancelSubscription` and `failPayment` have no
 * live-adapter equivalent (a real integration reacts to Stripe's webhook,
 * it does not simulate one), so they live on the fake's own type rather than
 * on the interface every provider must implement.
 *
 * `subscriptions` is the operator lifecycle every provider implements
 * (`./lifecycle`): cancel with an explicit timing, pause collection, resume.
 * The fake keeps Stripe's states in memory with the same argument checks and
 * the same answers as the Stripe adapter: an immediate cancel delivers
 * `subscription.canceled` to a registered handler, as Stripe's
 * `customer.subscription.deleted` webhook would (synchronously here, so a
 * handler error surfaces from the call); a cancel at period end delivers
 * nothing until `reachPeriodEnd`. Everything it answers is `test: true`. The
 * fake does not read the environment and never refuses on the live-money gate;
 * whether it may be used at all is `checkoutFakeAllowed` (`./select`): only
 * local development and tests (not DATA_BACKEND=postgres, no VERCEL or
 * VERCEL_ENV, not NODE_ENV=production). App callers check it before they
 * install, call or settle through the fake: the checkout actions and pages
 * refuse, and `subscriptionLifecycleFromEnv` and `billingPortalFromEnv` hand
 * out the Stripe adapter instead (which refuses `not_configured` with no key).
 * The one exception is CONTROL_DOMAIN, read (unless `controlDomain` is given)
 * so `subscriptions.portalSession` checks a return URL exactly as the Stripe
 * adapter does. Its answer is the deterministic local path
 * `/billing/fake-portal/<session id>`, `test: true`; nothing on it can cancel.
 *
 * Sprint hh wave C: every session answers `live: false` on create, and
 * `checkoutSessionStatus` reads `open`, `complete` or `expired` (the last
 * only after the test-only `expireCheckout`). `invoicePaid` is the test-only
 * `invoice.paid`: the subscription's next invoice is paid, the open (failed)
 * one first, delivered with the tier's price in cents, `usd`,
 * `subscription_cycle` and `test: true`. The fake emits no `invoice.paid` for
 * a checkout's first invoice: `checkout.completed` already carries the TEST
 * first charge, and the app's handler skips a test `subscription_create`
 * receipt anyway.
 */

import type { BillingProvider, CheckoutSessionResult, CheckoutSessionStatus } from "../types";
import { BillingError } from "./errors";
import type { ExtraLocationBilling } from "./extra-location";
import type { BillingEvent, BillingEventHandler, InvoicePaidEvent } from "./events";
import {
  assertCancelTiming,
  assertResumesAt,
  assertSessionId,
  type SubscriptionCancelResult,
  type SubscriptionControls,
  type SubscriptionInspection,
  type SubscriptionPauseResult,
  type SubscriptionResumeResult,
  type WaitingBill,
} from "./lifecycle";
import { defaultBillingLogger, type BillingLogger } from "./log";
import { assertReturnUrl, controlDomainOf, type PortalSessionResult, type SubscriptionPortal } from "./portal";
import { assertProrationDate, splitProration, type PlanChangePreview, type PlanChangeResult, type SubscriptionPlanChange, type SubscriptionShopAddon } from "./plan-change";
import { isTierId, tierById, tierRank, type TierId } from "./tiers";

/** The subscription a completed session started, in Stripe's terms: `canceling` is `cancel_at_period_end`. */
interface StoredSubscription {
  state: "active" | "canceling" | "canceled";
  /** When a `canceling` subscription ends. */
  cancelAt: Date | null;
  /** When a `canceled` subscription ended. */
  endedAt: Date | null;
  /** It ended because every retry failed. Set by `exhaustRetries`. */
  retriesFailed?: boolean;
  /** Collection paused (`pause_collection`), with its resume date or null for indefinite. */
  paused: { resumesAt: Date | null } | null;
  /** Finalized, unpaid invoices (`failPayment` opens one). An immediate cancel voids them; a pause refuses while any exist. */
  openInvoices: number;
  /** When the open invoices are next retried (Stripe's `next_payment_attempt`), or null. Set by `failPayment`, overridable by `stageInvoices`. */
  retryAt: Date | null;
  /** Draft invoices. A pause refuses while any exist (L4a); nothing here deletes or voids one. */
  draftInvoices: number;
  /** The customer's invoice items on no invoice yet. A cancel at period end refuses while any exist (L6). */
  pendingItems: number;
  /** Unpaid bills the plan did not make, in cents. Set by `stageInvoices`. */
  separateBills: readonly number[];
  /** The "Extra location" line's quantity (issue #62). */
  extraLocations: number;
  /** Test-only: the next increase's charge fails. */
  failNextCharge: boolean;
}

interface StoredSession {
  readonly sessionId: string;
  readonly tenantSlug: string;
  /** Moves on a plan change (issue #62), as the Stripe subscription's price does. */
  tier: TierId;
  /** ADR-0060: the store add-on on the running plan. */
  shopAddon?: boolean;
  status: CheckoutSessionStatus;
  completedAt: Date | null;
  subscription: StoredSubscription | null;
}

export interface FakeBillingOptions {
  logger?: BillingLogger;
  now?: () => Date;
  /** Injected so a test can assert on a predictable session id. */
  idFactory?: () => string;
  /** The control domain a portal return URL must be on. Defaults to CONTROL_DOMAIN, else `customerready.app`. */
  controlDomain?: string;
}

export interface FakeBillingProvider extends BillingProvider {
  readonly subscriptions: SubscriptionControls & SubscriptionPortal & SubscriptionPlanChange & SubscriptionShopAddon;
  /** The "Extra location" quantity (issue #62). The fake only: no Stripe call exists yet. */
  readonly extraLocations: ExtraLocationBilling;
  /** Test-only: the quantity now on the subscription. */
  extraLocationQuantity(sessionId: string): number;
  /** Test-only: the next charge for an added location fails. */
  failNextExtraLocationCharge(sessionId: string): void;
  /** The session's status now: `open` until `completeCheckout` (or `expireCheckout`). Unknown id `unknown_session`. */
  checkoutSessionStatus(sessionId: string): Promise<CheckoutSessionStatus>;
  /** Test-only: an open session expires unpaid, as a Stripe session does after its expiry time. */
  expireCheckout(sessionId: string): void;
  /**
   * Test-only: the subscription's next invoice is paid, as Stripe's
   * `invoice.paid` reports it. With an open (failed) invoice, that one is
   * paid (a retry on an updated card), and the subscription reads active
   * again once none is open; else a renewal. Delivers `invoice.paid`
   * (`subscription_cycle`, the session tier's price in cents, `usd`, TEST)
   * and returns it. Refused `invalid_request` for a session with no
   * subscription, a canceled one, or one whose collection is paused (no
   * invoice is collected while paused).
   */
  invoicePaid(sessionId: string): Promise<InvoicePaidEvent>;
  /** Settles a TEST session, as a real Stripe test-mode checkout would settle once a test card is submitted. Delivers `checkout.completed`. */
  completeCheckout(sessionId: string): Promise<void>;
  /** Test-only: simulates the subscription lifecycle event Stripe would send when a completed session's subscription is canceled. */
  cancelSubscription(sessionId: string): Promise<void>;
  /** Test-only: simulates the event Stripe would send when a completed session's next invoice fails to charge. */
  failPayment(sessionId: string): Promise<void>;
  /** Test-only: the last retry fails and the plan ends, its bill left open, as Stripe does when set to cancel then. */
  exhaustRetries(sessionId: string): Promise<void>;
  /**
   * Test-only: the paid period ends for a subscription `subscriptions.cancel`
   * set to end `at_period_end`. It becomes canceled and `subscription.canceled`
   * is delivered, as Stripe's webhook would at that moment.
   */
  reachPeriodEnd(sessionId: string): Promise<void>;
  /**
   * Test-only: sets how many draft invoices the subscription has and how many
   * pending invoice items its customer has, the two facts only Stripe's
   * invoice reads would otherwise supply (L4a, L6). Open invoices come from
   * `failPayment`, as before. `nextPaymentAttemptAt` replaces the retry date
   * `failPayment` set on the open invoices (null: no retry scheduled).
   */
  stageInvoices(sessionId: string, state: { readonly draftInvoices?: number; readonly pendingItems?: number; readonly separateBills?: readonly number[]; readonly nextPaymentAttemptAt?: Date | null }): void;
}

let counter = 0;

/** The fake's retry convention after a failed payment: three days on. Stripe's own schedule is the account's retry settings; this is only a deterministic stand-in. */
const FAKE_RETRY_MS = 3 * 24 * 60 * 60 * 1000;

function defaultIdFactory(): () => string {
  return () => {
    counter += 1;
    const random = Math.random().toString(36).slice(2, 10);
    // `cs_test_` matches the prefix a real Stripe test-mode Checkout Session
    // id carries (docs.stripe.com/api/checkout/sessions/object, verified
    // 2026-09-21), so the id alone marks the artifact as TEST the same way a
    // real test-mode id would, on top of the explicit `test: true` on every
    // event this session ever produces.
    return `cs_test_fake_${counter.toString(36)}${random}`;
  };
}

export function fakeBillingProvider(options: FakeBillingOptions = {}): FakeBillingProvider {
  const log = options.logger ?? defaultBillingLogger;
  const now = options.now ?? (() => new Date());
  const nextId = options.idFactory ?? defaultIdFactory();
  const sessions = new Map<string, StoredSession>();
  let handler: BillingEventHandler | null = null;

  function requireSession(sessionId: string): StoredSession {
    const session = sessions.get(sessionId);
    if (!session) {
      throw new BillingError("unknown_session", `No TEST checkout session ${sessionId}`, { sessionId });
    }
    return session;
  }

  async function deliver(event: BillingEvent): Promise<void> {
    const started = Date.now();
    if (!handler) {
      log({
        event: "billing.error",
        op: "deliverEvent",
        attempt: 1,
        ms: Date.now() - started,
        sessionId: event.sessionId,
        tenantSlug: event.tenantSlug,
        tier: event.tier ?? undefined,
        errorKind: "not_configured",
      });
      throw new BillingError(
        "not_configured",
        "No billing event handler registered. Call onEvent before completing a TEST checkout.",
        { sessionId: event.sessionId },
      );
    }
    await handler(event);
    log({
      event: "billing.ok",
      op: "deliverEvent",
      attempt: 1,
      ms: Date.now() - started,
      sessionId: event.sessionId,
      tenantSlug: event.tenantSlug,
      tier: event.tier ?? undefined,
    });
  }

  function canceledEvent(session: StoredSession): BillingEvent {
    return {
      type: "subscription.canceled",
      sessionId: session.sessionId,
      tenantSlug: session.tenantSlug,
      tier: session.tier,
      occurredAt: now(),
      test: true,
    };
  }

  /** The end of the paid period: the next monthly anniversary of the checkout after now. */
  function periodEnd(session: StoredSession): Date {
    const start = session.completedAt ?? now();
    const at = now().getTime();
    for (let months = 1; ; months += 1) {
      const end = new Date(start.getTime());
      end.setUTCMonth(end.getUTCMonth() + months);
      if (end.getTime() > at) return end;
    }
  }

  /** The session's live subscription, with a pause whose resume date has passed read as resumed, as Stripe does. */
  function requireSubscription(
    sessionId: string,
    op: "cancelSubscription" | "pauseSubscription" | "resumeSubscription" | "inspectSubscription" | "setExtraLocationQuantity",
  ): { session: StoredSession; sub: StoredSubscription } {
    const session = requireSession(assertSessionId(sessionId));
    const sub = session.subscription;
    if (session.status !== "complete" || !sub) {
      log({ event: "billing.error", op, attempt: 1, ms: 0, sessionId, errorKind: "invalid_request", mode: "test" });
      throw new BillingError("invalid_request", `TEST session ${sessionId} started no subscription`, { sessionId, code: "no_subscription" });
    }
    if (sub.paused?.resumesAt && sub.paused.resumesAt.getTime() <= now().getTime()) sub.paused = null;
    return { session, sub };
  }

  function refuseCanceled(sessionId: string, op: "cancelSubscription" | "pauseSubscription" | "resumeSubscription", what: string): never {
    log({ event: "billing.error", op, attempt: 1, ms: 0, sessionId, errorKind: "invalid_request", mode: "test" });
    throw new BillingError("invalid_request", `The subscription is already canceled, so it cannot ${what}.`, { sessionId, code: "subscription_canceled" });
  }

  function refuseWith(sessionId: string, op: "cancelSubscription" | "pauseSubscription", code: "cancel_pending" | "draft_invoice" | "pending_charges", message: string): never {
    log({ event: "billing.error", op, attempt: 1, ms: 0, sessionId, errorKind: "invalid_request", mode: "test" });
    throw new BillingError("invalid_request", message, { sessionId, code });
  }

  /**
   * Issue #62: the conditions the Stripe adapter checks before a plan change,
   * on the fake's own state, refused by the same codes.
   */
  function openPlanChange(args: { readonly sessionId: string; readonly tier: TierId }, op: "previewPlanChange" | "changePlan") {
    const session = requireSession(assertSessionId(args.sessionId));
    const sub = session.subscription;
    const sessionId = session.sessionId;
    const refuse = (code: "plan_not_changeable" | "same_tier" | "tier_not_for_sale", message: string): never => {
      log({ event: "billing.error", op, attempt: 1, ms: 0, sessionId, errorKind: "invalid_request", mode: "test" });
      throw new BillingError("invalid_request", message, { sessionId, code });
    };
    if (session.status !== "complete" || !sub) return refuse("plan_not_changeable", "That checkout session started no subscription. The plan was not changed.");
    if (sub.paused?.resumesAt && sub.paused.resumesAt.getTime() <= now().getTime()) sub.paused = null;
    if (sub.state !== "active" || sub.paused !== null || sub.openInvoices > 0 || sub.draftInvoices > 0 || sub.pendingItems > 0) {
      return refuse("plan_not_changeable", "The subscription cannot change plans right now. The plan was not changed.");
    }
    if (!isTierId(args.tier)) return refuse("tier_not_for_sale", "That plan cannot be bought today. The plan was not changed.");
    if (args.tier === session.tier) return refuse("same_tier", "The subscription is already on that plan. Nothing was changed.");
    return { session, fromTier: session.tier, toTier: args.tier };
  }

  /** The prorated difference, by the second, over the current paid month: the same rule Stripe applies. */
  function netProrationCents(session: StoredSession, fromTier: TierId, toTier: TierId, at: Date): number {
    const end = periodEnd(session);
    const start = new Date(end.getTime());
    start.setUTCMonth(start.getUTCMonth() - 1);
    const left = Math.max(0, end.getTime() - at.getTime()) / (end.getTime() - start.getTime());
    return Math.round((tierById(toTier).priceUsd - tierById(fromTier).priceUsd) * 100 * left);
  }

  const lifecycle: SubscriptionControls & SubscriptionPortal & SubscriptionPlanChange & SubscriptionShopAddon = {
    async shopAddonState(args): Promise<boolean | null> {
      const session = requireSession(assertSessionId(args.sessionId));
      return session.subscription?.state === "active" ? session.shopAddon === true : null;
    },

    async setShopAddon(args): Promise<{ readonly on: boolean }> {
      assertProrationDate(args.requestedAt, now());
      const session = requireSession(assertSessionId(args.sessionId));
      const sub = session.subscription;
      if (session.status !== "complete" || !sub || sub.state !== "active" || sub.paused !== null || sub.openInvoices > 0 || sub.draftInvoices > 0 || sub.pendingItems > 0) {
        throw new BillingError("invalid_request", "The subscription cannot change plans right now. The plan was not changed.", { sessionId: session.sessionId, code: "plan_not_changeable" });
      }
      session.shopAddon = args.on;
      return { on: args.on };
    },

    async previewPlanChange(args): Promise<PlanChangePreview> {
      const { session, fromTier, toTier } = openPlanChange(args, "previewPlanChange");
      const prorationDate = new Date(Math.floor(now().getTime() / 1000) * 1000);
      log({ event: "billing.ok", op: "previewPlanChange", attempt: 1, ms: 0, sessionId: session.sessionId, mode: "test" });
      return {
        sessionId: session.sessionId,
        fromTier,
        toTier,
        direction: tierRank(toTier) > tierRank(fromTier) ? "upgrade" : "downgrade",
        ...splitProration(netProrationCents(session, fromTier, toTier, prorationDate)),
        currency: "usd",
        prorationDate,
        test: true,
      };
    },

    /** Applies the change and delivers `subscription.updated`, as Stripe's `customer.subscription.updated` webhook would. */
    async changePlan(args): Promise<PlanChangeResult> {
      assertProrationDate(args.prorationDate, now());
      const { session, toTier } = openPlanChange(args, "changePlan");
      session.tier = toTier;
      log({ event: "billing.ok", op: "changePlan", attempt: 1, ms: 0, sessionId: session.sessionId, mode: "test" });
      if (handler) {
        await deliver({ type: "subscription.updated", sessionId: session.sessionId, tenantSlug: session.tenantSlug, tier: toTier, occurredAt: now(), test: true });
      }
      return { sessionId: session.sessionId, tier: toTier, test: true };
    },

    /**
     * A completed session has a customer, so it gets a portal, whatever its
     * subscription's state, as at Stripe. An open session has none and is
     * refused `no_customer`. Localhost is always allowed: everything here is
     * test mode.
     */
    async portalSession(args): Promise<PortalSessionResult> {
      const sessionId = assertSessionId(args.sessionId);
      assertReturnUrl(args.returnUrl, { controlDomain: options.controlDomain ?? controlDomainOf(process.env), allowLocalhost: true });
      const session = requireSession(sessionId);
      if (session.status !== "complete") {
        log({ event: "billing.error", op: "createPortalSession", attempt: 1, ms: 0, sessionId: session.sessionId, errorKind: "invalid_request", mode: "test" });
        throw new BillingError("invalid_request", "That checkout session names no customer, so there is no card to update. No portal session was created.", {
          sessionId: session.sessionId,
          code: "no_customer",
        });
      }
      log({ event: "billing.ok", op: "createPortalSession", attempt: 1, ms: 0, sessionId: session.sessionId, mode: "test" });
      return { url: `/billing/fake-portal/${encodeURIComponent(session.sessionId)}`, test: true };
    },

    async cancel(args): Promise<SubscriptionCancelResult> {
      const timing = assertCancelTiming(args.timing);
      const { session, sub } = requireSubscription(args.sessionId, "cancelSubscription");
      const sessionId = session.sessionId;
      // The void runs on every immediate cancel, a repeated one included, so a
      // cancel whose voiding was interrupted finishes on the next click.
      const voidOpen = (): number => {
        const voided = sub.openInvoices;
        sub.openInvoices = 0;
        sub.retryAt = null;
        return voided;
      };
      if (sub.state === "canceled") {
        if (timing === "at_period_end") refuseCanceled(sessionId, "cancelSubscription", "be set to cancel at period end");
        return { sessionId, timing, effectiveAt: new Date(sub.endedAt!.getTime()), voidedInvoices: voidOpen(), changed: false, test: true };
      }
      if (timing === "at_period_end") {
        // L6, checked before the no-change answer as in the Stripe adapter.
        if (sub.pendingItems > 0) {
          refuseWith(sessionId, "cancelSubscription", "pending_charges", "The customer has pending charges that Stripe would collect at the period end. Nothing was changed.");
        }
        if (sub.state === "canceling") return { sessionId, timing, effectiveAt: new Date(sub.cancelAt!.getTime()), voidedInvoices: 0, changed: false, test: true };
        sub.state = "canceling";
        sub.cancelAt = periodEnd(session);
        log({ event: "billing.ok", op: "cancelSubscription", attempt: 1, ms: 0, sessionId, mode: "test" });
        return { sessionId, timing, effectiveAt: new Date(sub.cancelAt.getTime()), voidedInvoices: 0, changed: true, test: true };
      }
      const endedAt = now();
      sub.state = "canceled";
      sub.endedAt = endedAt;
      sub.cancelAt = null;
      sub.paused = null;
      const voidedInvoices = voidOpen();
      log({ event: "billing.ok", op: "cancelSubscription", attempt: 1, ms: 0, sessionId, mode: "test" });
      if (handler) await deliver(canceledEvent(session));
      return { sessionId, timing, effectiveAt: new Date(endedAt.getTime()), voidedInvoices, changed: true, test: true };
    },

    async pause(args): Promise<SubscriptionPauseResult> {
      const resumesAt = assertResumesAt(args.resumesAt, now());
      const { session, sub } = requireSubscription(args.sessionId, "pauseSubscription");
      const sessionId = session.sessionId;
      if (sub.state === "canceled") refuseCanceled(sessionId, "pauseSubscription", "be paused");
      // L4, before the no-change answer, as in the Stripe adapter.
      if (sub.state === "canceling") {
        refuseWith(sessionId, "pauseSubscription", "cancel_pending", "The subscription is already set to cancel, so it cannot be paused. Nothing was changed.");
      }
      const same = sub.paused !== null && (sub.paused.resumesAt?.getTime() ?? null) === (resumesAt?.getTime() ?? null);
      if (same) {
        log({ event: "billing.ok", op: "pauseSubscription", attempt: 1, ms: 0, sessionId, mode: "test" });
        return { sessionId, resumesAt: resumesAt ? new Date(resumesAt.getTime()) : null, changed: false, test: true };
      }
      if (sub.openInvoices > 0) {
        log({ event: "billing.error", op: "pauseSubscription", attempt: 1, ms: 0, sessionId, errorKind: "invalid_request", mode: "test" });
        throw new BillingError("invalid_request", "The subscription has an unpaid invoice that would keep being retried during a pause. Nothing was changed.", {
          sessionId,
          code: "open_invoice",
        });
      }
      // L4a. Never deletes or voids the draft to get past it.
      if (sub.draftInvoices > 0) {
        refuseWith(sessionId, "pauseSubscription", "draft_invoice", "The subscription has a draft invoice that could still charge for the paused time. Nothing was changed.");
      }
      sub.paused = { resumesAt: resumesAt ? new Date(resumesAt.getTime()) : null };
      log({ event: "billing.ok", op: "pauseSubscription", attempt: 1, ms: 0, sessionId, mode: "test" });
      return { sessionId, resumesAt: resumesAt ? new Date(resumesAt.getTime()) : null, changed: true, test: true };
    },

    async inspect(args): Promise<SubscriptionInspection> {
      const { session, sub } = requireSubscription(args.sessionId, "inspectSubscription");
      const cancelScheduled = sub.state === "canceling";
      log({ event: "billing.ok", op: "inspectSubscription", attempt: 1, ms: 0, sessionId: session.sessionId, mode: "test" });
      return {
        sessionId: session.sessionId,
        // Stripe moves a subscription whose renewal failed to past_due; the
        // fake's open invoices come only from `failPayment`, so the same.
        status: sub.state === "canceled" ? "canceled" : sub.openInvoices > 0 ? "past_due" : "active",
        paused: sub.paused !== null,
        resumesAt: sub.paused?.resumesAt ? new Date(sub.paused.resumesAt.getTime()) : null,
        cancelAtPeriodEnd: cancelScheduled,
        cancelAt: cancelScheduled && sub.cancelAt ? new Date(sub.cancelAt.getTime()) : null,
        cancelScheduled,
        hasOpenInvoice: sub.openInvoices > 0,
        hasDraftInvoice: sub.draftInvoices > 0,
        hasPendingItems: sub.pendingItems > 0,
        test: true,
        live: false,
        // As Stripe: nothing is scheduled once ended, while set to cancel at
        // period end (no upcoming invoice), or while collection is paused.
        nextChargeAt: sub.state !== "active" || sub.paused !== null ? null : periodEnd(session),
        nextPaymentAttemptAt: sub.openInvoices > 0 && sub.state !== "canceled" && sub.retryAt ? new Date(sub.retryAt.getTime()) : null,
      };
    },

    async waitingBill(args): Promise<WaitingBill> {
      const { session, sub } = requireSubscription(args.sessionId, "inspectSubscription");
      const planBills = sub.state === "canceled" ? 0 : sub.openInvoices + sub.draftInvoices;
      const count = planBills + sub.separateBills.length;
      if (count === 0) return { kind: "none" };
      if (count > 1 || sub.pendingItems > 0) return { kind: "unclear" };
      const planEndsAt = sub.cancelAt ?? periodEnd(session);
      const separate = sub.separateBills[0];
      if (separate !== undefined) return { kind: "separate", amountCents: separate, planEndsAt };
      const periodStart = new Date(planEndsAt.getTime());
      periodStart.setUTCMonth(periodStart.getUTCMonth() - 1);
      return { kind: "plan", amountCents: tierById(session.tier).priceUsd * 100, periodStart, planEndsAt };
    },

    async lastBillLetGo(args): Promise<boolean> {
      const { sub } = requireSubscription(args.sessionId, "inspectSubscription");
      return sub.state === "canceled" && sub.retriesFailed === true && sub.separateBills.length === 0 && sub.pendingItems === 0;
    },

    async resume(args): Promise<SubscriptionResumeResult> {
      const { session, sub } = requireSubscription(args.sessionId, "resumeSubscription");
      const sessionId = session.sessionId;
      if (sub.state === "canceled") refuseCanceled(sessionId, "resumeSubscription", "be resumed");
      const changed = sub.paused !== null;
      sub.paused = null;
      log({ event: "billing.ok", op: "resumeSubscription", attempt: 1, ms: 0, sessionId, mode: "test" });
      return { sessionId, changed, test: true };
    },
  };

  const extraLocations: ExtraLocationBilling = {
    async setExtraLocationQuantity({ sessionId: id, quantity, at }) {
      if (!Number.isInteger(quantity) || quantity < 0) throw new BillingError("invalid_request", "The quantity must be a whole number, zero or more.", { sessionId: id });
      if (!(at instanceof Date) || !(at.getTime() <= now().getTime())) throw new BillingError("invalid_request", "The change cannot count from a moment still ahead.", { sessionId: id });
      const { session, sub } = requireSubscription(id, "setExtraLocationQuantity");
      const sessionId = session.sessionId;
      if (sub.state === "canceled") {
        throw new BillingError("invalid_request", "The subscription is canceled, so its quantity cannot change.", { sessionId, code: "subscription_canceled" });
      }
      if (quantity === sub.extraLocations) return;
      if (quantity > sub.extraLocations) {
        // As a plan change: nothing is added to a subscription that cannot be charged now.
        if (session.tier !== "command" || sub.state !== "active" || sub.paused !== null || sub.openInvoices > 0) {
          throw new BillingError("invalid_request", "The subscription cannot add a location right now.", { sessionId, code: "plan_not_changeable" });
        }
        if (sub.failNextCharge) {
          sub.failNextCharge = false;
          log({ event: "billing.error", op: "setExtraLocationQuantity", attempt: 1, ms: 0, sessionId, errorKind: "invalid_request", mode: "test" });
          throw new BillingError("invalid_request", "The charge for the extra location did not go through.", { sessionId, code: "payment_failed" });
        }
      }
      sub.extraLocations = quantity;
      log({ event: "billing.ok", op: "setExtraLocationQuantity", attempt: 1, ms: 0, sessionId, mode: "test" });
    },
  };

  function subscriptionOf(sessionId: string): StoredSubscription {
    return requireSubscription(sessionId, "inspectSubscription").sub;
  }

  return {
    extraLocations,

    extraLocationQuantity(sessionId: string): number {
      return subscriptionOf(sessionId).extraLocations;
    },

    failNextExtraLocationCharge(sessionId: string): void {
      subscriptionOf(sessionId).failNextCharge = true;
    },

    async createCheckoutSession({ tenantSlug, tier }): Promise<CheckoutSessionResult> {
      const started = Date.now();
      const trimmedSlug = tenantSlug.trim();
      if (trimmedSlug.length === 0) {
        throw new BillingError("invalid_request", "createCheckoutSession needs a non-empty tenantSlug");
      }
      if (!isTierId(tier)) {
        log({ event: "billing.error", op: "createCheckoutSession", attempt: 1, ms: Date.now() - started, errorKind: "unknown_tier" });
        throw new BillingError("unknown_tier", `Unknown tier: ${String(tier)}`);
      }
      // Issue #62: the fake sells every tier. It runs only in local
      // development and tests (`checkoutFakeAllowed`), where no money moves.
      const sessionId = nextId();
      sessions.set(sessionId, { sessionId, tenantSlug: trimmedSlug, tier, status: "open", completedAt: null, subscription: null });
      log({
        event: "billing.ok",
        op: "createCheckoutSession",
        attempt: 1,
        ms: Date.now() - started,
        sessionId,
        tenantSlug: trimmedSlug,
        tier,
      });
      return { sessionId, redirectPath: `/checkout/fake/${encodeURIComponent(sessionId)}`, live: false };
    },

    onEvent(next: BillingEventHandler): void {
      handler = next;
    },

    async checkoutSessionStatus(sessionId: string): Promise<CheckoutSessionStatus> {
      const session = requireSession(assertSessionId(sessionId));
      log({ event: "billing.ok", op: "readCheckoutStatus", attempt: 1, ms: 0, sessionId: session.sessionId, mode: "test" });
      return session.status;
    },

    expireCheckout(sessionId: string): void {
      const session = requireSession(sessionId);
      if (session.status !== "open") {
        throw new BillingError("invalid_request", `TEST checkout session ${sessionId} is not open, so it cannot expire`, { sessionId });
      }
      session.status = "expired";
    },

    async invoicePaid(sessionId: string): Promise<InvoicePaidEvent> {
      const session = requireSession(sessionId);
      const sub = session.subscription;
      if (session.status !== "complete" || !sub) {
        throw new BillingError("invalid_request", `TEST session ${sessionId} started no subscription`, { sessionId, code: "no_subscription" });
      }
      if (sub.state === "canceled") {
        throw new BillingError("invalid_request", `TEST session ${sessionId}'s subscription is canceled; no invoice of it is collected`, { sessionId, code: "subscription_canceled" });
      }
      if (sub.paused) {
        throw new BillingError("invalid_request", `TEST session ${sessionId}'s collection is paused; no invoice is collected while paused`, { sessionId });
      }
      if (sub.openInvoices > 0) {
        sub.openInvoices -= 1;
        if (sub.openInvoices === 0) sub.retryAt = null;
      }
      counter += 1;
      const event: InvoicePaidEvent = {
        type: "invoice.paid",
        sessionId: session.sessionId,
        tenantSlug: session.tenantSlug,
        invoiceId: `in_test_fake_${counter.toString(36)}${Math.random().toString(36).slice(2, 10)}`,
        amountPaidCents: tierById(session.tier).priceUsd * 100,
        currency: "usd",
        tier: session.tier,
        billingReason: "subscription_cycle",
        occurredAt: now(),
        test: true,
      };
      await deliver(event);
      return event;
    },

    async completeCheckout(sessionId: string): Promise<void> {
      const session = requireSession(sessionId);
      if (session.status === "expired") {
        throw new BillingError("invalid_request", `TEST checkout session ${sessionId} expired unpaid`, { sessionId });
      }
      if (session.status === "complete") {
        throw new BillingError("already_completed", `TEST checkout session ${sessionId} was already completed`, {
          sessionId,
        });
      }
      session.status = "complete";
      session.completedAt = now();
      session.subscription = { state: "active", cancelAt: null, endedAt: null, paused: null, openInvoices: 0, retryAt: null, draftInvoices: 0, pendingItems: 0, separateBills: [], extraLocations: 0, failNextCharge: false };
      await deliver({
        type: "checkout.completed",
        sessionId: session.sessionId,
        tenantSlug: session.tenantSlug,
        tier: session.tier,
        occurredAt: now(),
        test: true,
      });
    },

    async cancelSubscription(sessionId: string): Promise<void> {
      const session = requireSession(sessionId);
      if (session.status !== "complete") {
        throw new BillingError("invalid_request", `TEST session ${sessionId} has no active subscription to cancel`, {
          sessionId,
        });
      }
      if (session.subscription) {
        session.subscription.state = "canceled";
        session.subscription.endedAt = now();
        session.subscription.cancelAt = null;
        session.subscription.paused = null;
      }
      await deliver({
        type: "subscription.canceled",
        sessionId: session.sessionId,
        tenantSlug: session.tenantSlug,
        tier: session.tier,
        occurredAt: now(),
        test: true,
      });
    },

    async exhaustRetries(sessionId: string): Promise<void> {
      const session = requireSession(sessionId);
      const sub = session.subscription;
      if (!sub || sub.state === "canceled" || sub.openInvoices === 0) {
        throw new BillingError("invalid_request", `TEST session ${sessionId} has no failed payment to give up on`, { sessionId });
      }
      sub.state = "canceled";
      sub.retriesFailed = true;
      sub.endedAt = now();
      sub.cancelAt = null;
      sub.paused = null;
      await deliver(canceledEvent(session));
    },

    async reachPeriodEnd(sessionId: string): Promise<void> {
      const session = requireSession(sessionId);
      const sub = session.subscription;
      if (!sub || sub.state !== "canceling") {
        throw new BillingError("invalid_request", `TEST session ${sessionId} has no subscription set to cancel at period end`, { sessionId });
      }
      sub.state = "canceled";
      sub.endedAt = sub.cancelAt ?? now();
      sub.cancelAt = null;
      sub.paused = null;
      await deliver(canceledEvent(session));
    },

    subscriptions: lifecycle,

    stageInvoices(sessionId, state) {
      const sub = requireSession(sessionId).subscription;
      if (!sub) throw new BillingError("invalid_request", `TEST session ${sessionId} has no subscription`, { sessionId });
      const count = (value: number | undefined, current: number): number => {
        if (value === undefined) return current;
        if (!Number.isInteger(value) || value < 0) throw new BillingError("invalid_request", "stageInvoices takes whole non-negative counts.", { sessionId });
        return value;
      };
      sub.draftInvoices = count(state.draftInvoices, sub.draftInvoices);
      sub.pendingItems = count(state.pendingItems, sub.pendingItems);
      if (state.separateBills !== undefined) sub.separateBills = state.separateBills.map((cents) => count(cents, 0));
      if (state.nextPaymentAttemptAt !== undefined) {
        const at = state.nextPaymentAttemptAt;
        if (at !== null && (!(at instanceof Date) || Number.isNaN(at.getTime()))) throw new BillingError("invalid_request", "stageInvoices takes a Date or null for nextPaymentAttemptAt.", { sessionId });
        sub.retryAt = at === null ? null : new Date(at.getTime());
      }
    },

    async failPayment(sessionId: string): Promise<void> {
      const session = requireSession(sessionId);
      if (session.status !== "complete") {
        throw new BillingError(
          "invalid_request",
          `TEST session ${sessionId} has no active subscription to fail a payment on`,
          { sessionId },
        );
      }
      if (session.subscription) {
        session.subscription.openInvoices += 1;
        session.subscription.retryAt ??= new Date(now().getTime() + FAKE_RETRY_MS);
      }
      await deliver({
        type: "payment.failed",
        sessionId: session.sessionId,
        tenantSlug: session.tenantSlug,
        tier: session.tier,
        occurredAt: now(),
        test: true,
      });
    },
  };
}
