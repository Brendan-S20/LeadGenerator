import { describe, expect, it } from "vitest";
import { fakeBillingProvider } from "./fake";
import { isBillingError } from "./errors";
import type { BillingEvent } from "./events";
import { tierById } from "./tiers";

function collector() {
  const events: BillingEvent[] = [];
  return { events, handler: (e: BillingEvent) => void events.push(e) };
}

describe("fakeBillingProvider", () => {
  it("opens a TEST session whose redirectPath points at the fake checkout route", async () => {
    const billing = fakeBillingProvider();
    const session = await billing.createCheckoutSession({ tenantSlug: "woodward-plumbing", tier: "foundation" });
    expect(session.sessionId).toMatch(/^cs_test_/);
    expect(session.redirectPath).toBe(`/checkout/fake/${session.sessionId}`);
  });

  it("rejects an unknown tier before minting a session", async () => {
    const billing = fakeBillingProvider();
    await expect(
      billing.createCheckoutSession({ tenantSlug: "woodward-plumbing", tier: "enterprise" as never }),
    ).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "unknown_tier");
  });

  it("issue #62: sells every tier, Growth and Command included, since it only runs where no money moves", async () => {
    const billing = fakeBillingProvider();
    for (const tier of ["growth", "command"] as const) {
      const opened = await billing.createCheckoutSession({ tenantSlug: "woodward-plumbing", tier });
      expect(opened.live).toBe(false);
    }
  });

  it("rejects an unknown tier before minting a session", async () => {
    const billing = fakeBillingProvider();
    await expect(
      billing.createCheckoutSession({ tenantSlug: "woodward-plumbing", tier: "enterprise" as never }),
    ).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "unknown_tier");
  });

  it("rejects an empty tenantSlug", async () => {
    const billing = fakeBillingProvider();
    await expect(billing.createCheckoutSession({ tenantSlug: "  ", tier: "foundation" })).rejects.toSatisfy(
      (err: unknown) => isBillingError(err) && err.kind === "invalid_request",
    );
  });

  it("round trips: createCheckoutSession, then completeCheckout delivers checkout.completed to the registered handler", async () => {
    const billing = fakeBillingProvider();
    const { events, handler } = collector();
    billing.onEvent(handler);

    const session = await billing.createCheckoutSession({ tenantSlug: "eight-mile-roofing", tier: "foundation" });
    await billing.completeCheckout(session.sessionId);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "checkout.completed",
      sessionId: session.sessionId,
      tenantSlug: "eight-mile-roofing",
      tier: "foundation",
      test: true,
    });
    expect(events[0]?.occurredAt).toBeInstanceOf(Date);
  });

  it("throws not_configured if completeCheckout is called before any handler is registered", async () => {
    const billing = fakeBillingProvider();
    const session = await billing.createCheckoutSession({ tenantSlug: "rouge-valley-hvac", tier: "foundation" });
    await expect(billing.completeCheckout(session.sessionId)).rejects.toSatisfy(
      (err: unknown) => isBillingError(err) && err.kind === "not_configured",
    );
  });

  it("throws unknown_session for a session id it never minted", async () => {
    const billing = fakeBillingProvider();
    billing.onEvent(() => {});
    await expect(billing.completeCheckout("cs_test_never_existed")).rejects.toSatisfy(
      (err: unknown) => isBillingError(err) && err.kind === "unknown_session",
    );
  });

  it("refuses to complete the same session twice", async () => {
    const billing = fakeBillingProvider();
    billing.onEvent(() => {});
    const session = await billing.createCheckoutSession({ tenantSlug: "troy-overhead-door", tier: "foundation" });
    await billing.completeCheckout(session.sessionId);
    await expect(billing.completeCheckout(session.sessionId)).rejects.toSatisfy(
      (err: unknown) => isBillingError(err) && err.kind === "already_completed",
    );
  });

  it("delivers subscription.canceled for a completed session", async () => {
    const billing = fakeBillingProvider();
    const { events, handler } = collector();
    billing.onEvent(handler);
    const session = await billing.createCheckoutSession({ tenantSlug: "sterling-fence-deck", tier: "foundation" });
    await billing.completeCheckout(session.sessionId);
    await billing.cancelSubscription(session.sessionId);

    expect(events.map((e) => e.type)).toEqual(["checkout.completed", "subscription.canceled"]);
    expect(events[1]).toMatchObject({
      sessionId: session.sessionId,
      tenantSlug: "sterling-fence-deck",
      tier: "foundation",
      test: true,
    });
  });

  it("delivers payment.failed for a completed session", async () => {
    const billing = fakeBillingProvider();
    const { events, handler } = collector();
    billing.onEvent(handler);
    const session = await billing.createCheckoutSession({ tenantSlug: "downriver-drain-doctors", tier: "foundation" });
    await billing.completeCheckout(session.sessionId);
    await billing.failPayment(session.sessionId);

    expect(events.map((e) => e.type)).toEqual(["checkout.completed", "payment.failed"]);
  });

  it("refuses to cancel or fail-payment a session that never completed", async () => {
    const billing = fakeBillingProvider();
    billing.onEvent(() => {});
    const session = await billing.createCheckoutSession({ tenantSlug: "livonia-locksmith", tier: "foundation" });
    await expect(billing.cancelSubscription(session.sessionId)).rejects.toSatisfy(
      (err: unknown) => isBillingError(err) && err.kind === "invalid_request",
    );
    await expect(billing.failPayment(session.sessionId)).rejects.toSatisfy(
      (err: unknown) => isBillingError(err) && err.kind === "invalid_request",
    );
  });

  it("registering a new handler with onEvent replaces the old one rather than adding a second listener", async () => {
    const billing = fakeBillingProvider();
    const first = collector();
    const second = collector();
    billing.onEvent(first.handler);
    billing.onEvent(second.handler);

    const session = await billing.createCheckoutSession({ tenantSlug: "southfield-pest-control", tier: "foundation" });
    await billing.completeCheckout(session.sessionId);

    expect(first.events).toHaveLength(0);
    expect(second.events).toHaveLength(1);
  });
});

describe("fakeBillingProvider subscriptions (operator lifecycle, console slice 6)", () => {
  const NOW = new Date("2026-09-27T12:00:00.000Z");

  async function subscribed(now: () => Date = () => NOW) {
    const billing = fakeBillingProvider({ now, logger: () => {} });
    const { events, handler } = collector();
    billing.onEvent(handler);
    const session = await billing.createCheckoutSession({ tenantSlug: "alpha-roofing", tier: "foundation" });
    await billing.completeCheckout(session.sessionId);
    events.length = 0;
    return { billing, events, sessionId: session.sessionId };
  }

  async function refusal(run: () => Promise<unknown>) {
    const error = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(isBillingError(error)).toBe(true);
    return error as import("./errors").BillingError;
  }

  it("cancel immediately ends it now, delivers subscription.canceled like Stripe's webhook, and a repeat changes nothing", async () => {
    const { billing, events, sessionId } = await subscribed();
    const result = await billing.subscriptions.cancel({ sessionId, timing: "immediately" });
    expect(result).toEqual({ sessionId, timing: "immediately", effectiveAt: NOW, voidedInvoices: 0, changed: true, test: true });
    expect(events.map((e) => e.type)).toEqual(["subscription.canceled"]);
    expect(await billing.subscriptions.cancel({ sessionId, timing: "immediately" })).toMatchObject({ changed: false, effectiveAt: NOW });
    expect(events).toHaveLength(1);
  });

  it("cancel at period end keeps the paid month, delivers nothing until reachPeriodEnd, and is idempotent", async () => {
    const { billing, events, sessionId } = await subscribed();
    const periodEnd = new Date("2026-10-27T12:00:00.000Z");
    expect(await billing.subscriptions.cancel({ sessionId, timing: "at_period_end" })).toEqual({
      sessionId,
      timing: "at_period_end",
      effectiveAt: periodEnd,
      voidedInvoices: 0,
      changed: true,
      test: true,
    });
    expect(await billing.subscriptions.cancel({ sessionId, timing: "at_period_end" })).toMatchObject({ changed: false, effectiveAt: periodEnd });
    expect(events).toEqual([]);
    await billing.reachPeriodEnd(sessionId);
    expect(events.map((e) => e.type)).toEqual(["subscription.canceled"]);
    expect((await refusal(() => billing.subscriptions.cancel({ sessionId, timing: "at_period_end" }))).code).toBe("subscription_canceled");
  });

  it("an immediate cancel voids the open invoices a failed payment left, so none can be collected", async () => {
    const { billing, sessionId } = await subscribed();
    await billing.failPayment(sessionId);
    expect(await billing.subscriptions.cancel({ sessionId, timing: "immediately" })).toMatchObject({ voidedInvoices: 1, changed: true });
    expect(await billing.subscriptions.cancel({ sessionId, timing: "immediately" })).toMatchObject({ voidedInvoices: 0, changed: false });
  });

  it("pause and resume: void collection with an explicit resume date or none, idempotent both ways", async () => {
    const { billing, sessionId } = await subscribed();
    const resumesAt = new Date("2026-11-01T00:00:00.000Z");
    expect(await billing.subscriptions.pause({ sessionId, resumesAt })).toEqual({ sessionId, resumesAt, changed: true, test: true });
    expect(await billing.subscriptions.pause({ sessionId, resumesAt })).toMatchObject({ changed: false });
    expect(await billing.subscriptions.pause({ sessionId, resumesAt: null })).toMatchObject({ resumesAt: null, changed: true });
    expect(await billing.subscriptions.resume({ sessionId })).toEqual({ sessionId, changed: true, test: true });
    expect(await billing.subscriptions.resume({ sessionId })).toMatchObject({ changed: false });
  });

  it("a pause whose resume date has passed reads as resumed, as Stripe resumes it by itself", async () => {
    let now = NOW;
    const { billing, sessionId } = await subscribed(() => now);
    await billing.subscriptions.pause({ sessionId, resumesAt: new Date("2026-10-01T00:00:00.000Z") });
    now = new Date("2026-10-02T00:00:00.000Z");
    expect(await billing.subscriptions.resume({ sessionId })).toMatchObject({ changed: false });
  });

  it("refusals: an open invoice blocks a pause, a canceled plan cannot pause or resume, an unsettled session has no subscription", async () => {
    const { billing, sessionId } = await subscribed();
    await billing.failPayment(sessionId);
    expect(await refusal(() => billing.subscriptions.pause({ sessionId, resumesAt: null }))).toMatchObject({ kind: "invalid_request", code: "open_invoice" });
    await billing.subscriptions.cancel({ sessionId, timing: "immediately" });
    expect((await refusal(() => billing.subscriptions.pause({ sessionId, resumesAt: null }))).code).toBe("subscription_canceled");
    expect((await refusal(() => billing.subscriptions.resume({ sessionId }))).code).toBe("subscription_canceled");

    const open = await billing.createCheckoutSession({ tenantSlug: "bravo-heating", tier: "foundation" });
    expect((await refusal(() => billing.subscriptions.cancel({ sessionId: open.sessionId, timing: "immediately" }))).code).toBe("no_subscription");
    expect((await refusal(() => billing.subscriptions.resume({ sessionId: "cs_test_never_minted" }))).kind).toBe("unknown_session");
  });

  it("the same argument checks as Stripe: explicit timing, a future or null resume date, a checkout session id", async () => {
    const { billing, sessionId } = await subscribed();
    for (const call of [
      () => billing.subscriptions.cancel({ sessionId } as never),
      () => billing.subscriptions.cancel({ sessionId, timing: "later" } as never),
      () => billing.subscriptions.pause({ sessionId } as never),
      () => billing.subscriptions.pause({ sessionId, resumesAt: new Date("2026-09-01T00:00:00Z") }),
      () => billing.subscriptions.resume({ sessionId: "sub_123" }),
    ]) {
      expect((await refusal(call)).kind).toBe("invalid_request");
    }
  });
  it("inspect reads the facts the console's preflight rests on: status (past_due), pause, scheduled cancel, invoices, pending items", async () => {
    const { billing, sessionId } = await subscribed();
    const base = {
      sessionId,
      status: "active",
      paused: false,
      resumesAt: null,
      cancelAtPeriodEnd: false,
      cancelAt: null,
      cancelScheduled: false,
      hasOpenInvoice: false,
      hasDraftInvoice: false,
      hasPendingItems: false,
      test: true,
      live: false,
      nextChargeAt: new Date("2026-10-27T12:00:00.000Z"),
      nextPaymentAttemptAt: null,
    };
    expect(await billing.subscriptions.inspect({ sessionId })).toEqual(base);

    const resumesAt = new Date("2026-11-01T00:00:00.000Z");
    await billing.subscriptions.pause({ sessionId, resumesAt });
    // Paused collection: nothing is scheduled to charge.
    expect(await billing.subscriptions.inspect({ sessionId })).toEqual({ ...base, paused: true, resumesAt, nextChargeAt: null });
    await billing.subscriptions.resume({ sessionId });

    billing.stageInvoices(sessionId, { draftInvoices: 1, pendingItems: 2 });
    expect(await billing.subscriptions.inspect({ sessionId })).toMatchObject({ hasDraftInvoice: true, hasPendingItems: true });
    billing.stageInvoices(sessionId, { draftInvoices: 0, pendingItems: 0 });

    await billing.failPayment(sessionId);
    // The fake's retry convention: three days after the failure; stageInvoices overrides it.
    expect(await billing.subscriptions.inspect({ sessionId })).toMatchObject({ status: "past_due", hasOpenInvoice: true, nextPaymentAttemptAt: new Date("2026-09-30T12:00:00.000Z") });
    billing.stageInvoices(sessionId, { nextPaymentAttemptAt: null });
    expect(await billing.subscriptions.inspect({ sessionId })).toMatchObject({ nextPaymentAttemptAt: null });
    billing.stageInvoices(sessionId, { nextPaymentAttemptAt: new Date("2026-10-01T00:00:00.000Z") });
    expect(await billing.subscriptions.inspect({ sessionId })).toMatchObject({ nextPaymentAttemptAt: new Date("2026-10-01T00:00:00.000Z") });
    await billing.subscriptions.cancel({ sessionId, timing: "immediately" });
    expect(await billing.subscriptions.inspect({ sessionId })).toMatchObject({ status: "canceled", hasOpenInvoice: false, cancelScheduled: false, nextChargeAt: null, nextPaymentAttemptAt: null });

    const other = await subscribed();
    await other.billing.subscriptions.cancel({ sessionId: other.sessionId, timing: "at_period_end" });
    expect(await other.billing.subscriptions.inspect({ sessionId: other.sessionId })).toMatchObject({
      status: "active",
      cancelAtPeriodEnd: true,
      cancelScheduled: true,
      cancelAt: new Date("2026-10-27T12:00:00.000Z"),
      nextChargeAt: null,
    });
    expect((await refusal(() => billing.subscriptions.inspect({ sessionId: "cs_test_never_minted" }))).kind).toBe("unknown_session");
  });

  it("L4: a pause is refused cancel_pending on a subscription set to cancel, even when already paused, and nothing changes", async () => {
    const { billing, sessionId } = await subscribed();
    await billing.subscriptions.pause({ sessionId, resumesAt: null });
    await billing.subscriptions.cancel({ sessionId, timing: "at_period_end" });
    expect(await refusal(() => billing.subscriptions.pause({ sessionId, resumesAt: null }))).toMatchObject({ kind: "invalid_request", code: "cancel_pending" });
    const fresh = await subscribed();
    await fresh.billing.subscriptions.cancel({ sessionId: fresh.sessionId, timing: "at_period_end" });
    expect((await refusal(() => fresh.billing.subscriptions.pause({ sessionId: fresh.sessionId, resumesAt: new Date("2026-11-01T00:00:00Z") }))).code).toBe("cancel_pending");
    expect(await fresh.billing.subscriptions.inspect({ sessionId: fresh.sessionId })).toMatchObject({ paused: false, cancelScheduled: true });
  });

  it("L4a: a pause is refused draft_invoice while any draft exists, and the draft is left exactly where it was", async () => {
    const { billing, sessionId } = await subscribed();
    billing.stageInvoices(sessionId, { draftInvoices: 1 });
    expect(await refusal(() => billing.subscriptions.pause({ sessionId, resumesAt: null }))).toMatchObject({ kind: "invalid_request", code: "draft_invoice" });
    expect(await billing.subscriptions.inspect({ sessionId })).toMatchObject({ paused: false, hasDraftInvoice: true });
    billing.stageInvoices(sessionId, { draftInvoices: 0 });
    expect(await billing.subscriptions.pause({ sessionId, resumesAt: null })).toMatchObject({ changed: true });
  });

  it("L6: a cancel at period end is refused pending_charges while the customer has pending items, even on a repeat; an immediate cancel is not", async () => {
    const { billing, sessionId } = await subscribed();
    billing.stageInvoices(sessionId, { pendingItems: 1 });
    expect(await refusal(() => billing.subscriptions.cancel({ sessionId, timing: "at_period_end" }))).toMatchObject({ kind: "invalid_request", code: "pending_charges" });
    expect(await billing.subscriptions.inspect({ sessionId })).toMatchObject({ cancelScheduled: false, status: "active" });

    billing.stageInvoices(sessionId, { pendingItems: 0 });
    await billing.subscriptions.cancel({ sessionId, timing: "at_period_end" });
    billing.stageInvoices(sessionId, { pendingItems: 1 });
    expect((await refusal(() => billing.subscriptions.cancel({ sessionId, timing: "at_period_end" }))).code).toBe("pending_charges");
    expect(await billing.subscriptions.cancel({ sessionId, timing: "immediately" })).toMatchObject({ changed: true });
  });

  it("stageInvoices takes whole non-negative counts for a completed session only", async () => {
    const { billing, sessionId } = await subscribed();
    expect(() => billing.stageInvoices(sessionId, { draftInvoices: -1 })).toThrow();
    expect(() => billing.stageInvoices(sessionId, { pendingItems: 1.5 })).toThrow();
    const open = await billing.createCheckoutSession({ tenantSlug: "bravo-heating", tier: "foundation" });
    expect(() => billing.stageInvoices(open.sessionId, { draftInvoices: 1 })).toThrow();
  });
});

describe("fakeBillingProvider, sprint hh wave C: live, checkout status and invoice.paid", () => {
  const NOW = new Date("2026-09-27T12:00:00.000Z");

  async function refusal(run: () => Promise<unknown>) {
    const error = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(isBillingError(error)).toBe(true);
    return error as import("./errors").BillingError;
  }

  it("every session it opens answers live false, and every inspection live false with both dates present", async () => {
    const billing = fakeBillingProvider({ now: () => NOW, logger: () => {} });
    billing.onEvent(() => {});
    const session = await billing.createCheckoutSession({ tenantSlug: "alpha-roofing", tier: "foundation" });
    expect(session.live).toBe(false);
    await billing.completeCheckout(session.sessionId);
    const inspection = await billing.subscriptions.inspect({ sessionId: session.sessionId });
    expect(inspection.live).toBe(false);
    expect(inspection).toHaveProperty("nextChargeAt");
    expect(inspection).toHaveProperty("nextPaymentAttemptAt", null);
  });

  it("checkoutSessionStatus: open, then complete; expired after expireCheckout, which then cannot be completed; unknown ids refused", async () => {
    const billing = fakeBillingProvider({ now: () => NOW, logger: () => {} });
    billing.onEvent(() => {});
    const a = await billing.createCheckoutSession({ tenantSlug: "alpha-roofing", tier: "foundation" });
    expect(await billing.checkoutSessionStatus(a.sessionId)).toBe("open");
    await billing.completeCheckout(a.sessionId);
    expect(await billing.checkoutSessionStatus(a.sessionId)).toBe("complete");
    expect(() => billing.expireCheckout(a.sessionId)).toThrow();
    const b = await billing.createCheckoutSession({ tenantSlug: "bravo-heating", tier: "foundation" });
    billing.expireCheckout(b.sessionId);
    expect(await billing.checkoutSessionStatus(b.sessionId)).toBe("expired");
    expect((await refusal(() => billing.completeCheckout(b.sessionId))).kind).toBe("invalid_request");
    expect((await refusal(() => billing.checkoutSessionStatus("cs_test_fake_never"))).kind).toBe("unknown_session");
    expect((await refusal(() => billing.checkoutSessionStatus("not-a-session"))).kind).toBe("invalid_request");
  });

  it("invoicePaid delivers invoice.paid with the tier's price in cents, usd, subscription_cycle, TEST, and a fresh invoice id each time", async () => {
    const billing = fakeBillingProvider({ now: () => NOW, logger: () => {} });
    const { events, handler } = collector();
    billing.onEvent(handler);
    const session = await billing.createCheckoutSession({ tenantSlug: "alpha-roofing", tier: "foundation" });
    await billing.completeCheckout(session.sessionId);
    events.length = 0;
    const first = await billing.invoicePaid(session.sessionId);
    const second = await billing.invoicePaid(session.sessionId);
    expect(events).toEqual([first, second]);
    expect(first).toMatchObject({
      type: "invoice.paid",
      sessionId: session.sessionId,
      tenantSlug: "alpha-roofing",
      amountPaidCents: tierById("foundation").priceUsd * 100,
      currency: "usd",
      tier: "foundation",
      billingReason: "subscription_cycle",
      occurredAt: NOW,
      test: true,
    });
    expect(first.invoiceId).toMatch(/^in_test_fake_[a-z0-9]+$/);
    expect(second.invoiceId).not.toBe(first.invoiceId);
  });

  it("invoicePaid after a failed payment pays the open invoice: past_due reads active again and the retry date clears", async () => {
    const billing = fakeBillingProvider({ now: () => NOW, logger: () => {} });
    billing.onEvent(() => {});
    const { sessionId } = await billing.createCheckoutSession({ tenantSlug: "alpha-roofing", tier: "foundation" });
    await billing.completeCheckout(sessionId);
    await billing.failPayment(sessionId);
    expect(await billing.subscriptions.inspect({ sessionId })).toMatchObject({ status: "past_due", hasOpenInvoice: true });
    await billing.invoicePaid(sessionId);
    expect(await billing.subscriptions.inspect({ sessionId })).toMatchObject({ status: "active", hasOpenInvoice: false, nextPaymentAttemptAt: null });
  });

  it("invoicePaid is refused for an open session, a canceled subscription and paused collection, and delivers nothing", async () => {
    const billing = fakeBillingProvider({ now: () => NOW, logger: () => {} });
    const { events, handler } = collector();
    billing.onEvent(handler);
    const open = await billing.createCheckoutSession({ tenantSlug: "alpha-roofing", tier: "foundation" });
    expect((await refusal(() => billing.invoicePaid(open.sessionId))).code).toBe("no_subscription");
    const paused = await billing.createCheckoutSession({ tenantSlug: "bravo-heating", tier: "foundation" });
    await billing.completeCheckout(paused.sessionId);
    await billing.subscriptions.pause({ sessionId: paused.sessionId, resumesAt: null });
    expect((await refusal(() => billing.invoicePaid(paused.sessionId))).kind).toBe("invalid_request");
    const ended = await billing.createCheckoutSession({ tenantSlug: "charlie-electric", tier: "foundation" });
    await billing.completeCheckout(ended.sessionId);
    await billing.subscriptions.cancel({ sessionId: ended.sessionId, timing: "immediately" });
    events.length = 0;
    expect((await refusal(() => billing.invoicePaid(ended.sessionId))).code).toBe("subscription_canceled");
    expect(events).toEqual([]);
  });
});
