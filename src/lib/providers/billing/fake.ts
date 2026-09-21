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
 */

import type { BillingProvider, CheckoutSessionResult } from "../types";
import { BillingError } from "./errors";
import type { BillingEvent, BillingEventHandler } from "./events";
import { defaultBillingLogger, type BillingLogger } from "./log";
import { isTierId, type TierId } from "./tiers";

interface StoredSession {
  readonly sessionId: string;
  readonly tenantSlug: string;
  readonly tier: TierId;
  status: "open" | "complete";
}

export interface FakeBillingOptions {
  logger?: BillingLogger;
  now?: () => Date;
  /** Injected so a test can assert on a predictable session id. */
  idFactory?: () => string;
}

export interface FakeBillingProvider extends BillingProvider {
  /** Settles a TEST session, as a real Stripe test-mode checkout would settle once a test card is submitted. Delivers `checkout.completed`. */
  completeCheckout(sessionId: string): Promise<void>;
  /** Test-only: simulates the subscription lifecycle event Stripe would send when a completed session's subscription is canceled. */
  cancelSubscription(sessionId: string): Promise<void>;
  /** Test-only: simulates the event Stripe would send when a completed session's next invoice fails to charge. */
  failPayment(sessionId: string): Promise<void>;
}

let counter = 0;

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
        tier: event.tier,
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
      tier: event.tier,
    });
  }

  return {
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
      const sessionId = nextId();
      sessions.set(sessionId, { sessionId, tenantSlug: trimmedSlug, tier, status: "open" });
      log({
        event: "billing.ok",
        op: "createCheckoutSession",
        attempt: 1,
        ms: Date.now() - started,
        sessionId,
        tenantSlug: trimmedSlug,
        tier,
      });
      return { sessionId, redirectPath: `/checkout/fake/${encodeURIComponent(sessionId)}` };
    },

    onEvent(next: BillingEventHandler): void {
      handler = next;
    },

    async completeCheckout(sessionId: string): Promise<void> {
      const session = requireSession(sessionId);
      if (session.status === "complete") {
        throw new BillingError("already_completed", `TEST checkout session ${sessionId} was already completed`, {
          sessionId,
        });
      }
      session.status = "complete";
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
      await deliver({
        type: "subscription.canceled",
        sessionId: session.sessionId,
        tenantSlug: session.tenantSlug,
        tier: session.tier,
        occurredAt: now(),
        test: true,
      });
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
