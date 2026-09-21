import { describe, expect, it } from "vitest";
import { fakeBillingProvider } from "./fake";
import { isBillingError } from "./errors";
import type { BillingEvent } from "./events";

function collector() {
  const events: BillingEvent[] = [];
  return { events, handler: (e: BillingEvent) => void events.push(e) };
}

describe("fakeBillingProvider", () => {
  it("opens a TEST session whose redirectPath points at the fake checkout route", async () => {
    const billing = fakeBillingProvider();
    const session = await billing.createCheckoutSession({ tenantSlug: "woodward-plumbing", tier: "growth" });
    expect(session.sessionId).toMatch(/^cs_test_/);
    expect(session.redirectPath).toBe(`/checkout/fake/${session.sessionId}`);
  });

  it("rejects an unknown tier before minting a session", async () => {
    const billing = fakeBillingProvider();
    await expect(
      billing.createCheckoutSession({ tenantSlug: "woodward-plumbing", tier: "enterprise" as never }),
    ).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "unknown_tier");
  });

  it("rejects an empty tenantSlug", async () => {
    const billing = fakeBillingProvider();
    await expect(billing.createCheckoutSession({ tenantSlug: "  ", tier: "growth" })).rejects.toSatisfy(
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
    const session = await billing.createCheckoutSession({ tenantSlug: "rouge-valley-hvac", tier: "growth" });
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
    const session = await billing.createCheckoutSession({ tenantSlug: "troy-overhead-door", tier: "command" });
    await billing.completeCheckout(session.sessionId);
    await expect(billing.completeCheckout(session.sessionId)).rejects.toSatisfy(
      (err: unknown) => isBillingError(err) && err.kind === "already_completed",
    );
  });

  it("delivers subscription.canceled for a completed session", async () => {
    const billing = fakeBillingProvider();
    const { events, handler } = collector();
    billing.onEvent(handler);
    const session = await billing.createCheckoutSession({ tenantSlug: "sterling-fence-deck", tier: "growth" });
    await billing.completeCheckout(session.sessionId);
    await billing.cancelSubscription(session.sessionId);

    expect(events.map((e) => e.type)).toEqual(["checkout.completed", "subscription.canceled"]);
    expect(events[1]).toMatchObject({
      sessionId: session.sessionId,
      tenantSlug: "sterling-fence-deck",
      tier: "growth",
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
    const session = await billing.createCheckoutSession({ tenantSlug: "livonia-locksmith", tier: "growth" });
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

    const session = await billing.createCheckoutSession({ tenantSlug: "southfield-pest-control", tier: "growth" });
    await billing.completeCheckout(session.sessionId);

    expect(first.events).toHaveLength(0);
    expect(second.events).toHaveLength(1);
  });
});
