import { describe, expect, it } from "vitest";
import type { CheckoutSessionResult, CheckoutSessionStatus } from "@/lib/providers";
import { fakeBillingProvider } from "@/lib/providers/billing";
import { checkoutSessionLive, contextLive, isHostedCheckoutUrl } from "./checkout-context";
import { backWithoutPayingLine, checkoutLines, statusReaderOf } from "./checkout-lines";
import {
  CHECKOUT_BUTTON_LABEL,
  CHECKOUT_LEFT_LINE,
  FAKE_CHECKOUT_BUTTON_LABEL,
  FAKE_TEST_MODE_BANNER,
  LIVE_CHECKOUT_BANNER,
  LIVE_CHECKOUT_BUTTON_LABEL,
  TEST_MODE_BANNER,
} from "./copy";

/**
 * docs/copy-funnel-spec.md 4 and 4.1 under docs/03 INV-28, "Ruling 2026-09-27
 * (sprint hh), the live billing lines": keyed on the checkout session's own
 * flag, three ways; the back-without-paying line only on the provider's own
 * read of the session on the cancel return.
 */

describe("checkoutLines, three ways", () => {
  it("Stripe test: the TEST MODE banner names Stripe's test page, and the button continues to it", () => {
    expect(checkoutLines(false, true)).toEqual({ banner: { text: TEST_MODE_BANNER, tone: "test" }, button: CHECKOUT_BUTTON_LABEL });
    expect(TEST_MODE_BANNER).toBe("TEST MODE. Next is a test checkout page run by the company that takes card payments. Use a test card. No real card is charged.");
    expect(CHECKOUT_BUTTON_LABEL).toBe("Continue to Payment, Test Mode");
  });

  it("fake test: no Stripe page follows, so nothing names one or asks for a card", () => {
    expect(checkoutLines(false, false)).toEqual({ banner: { text: FAKE_TEST_MODE_BANNER, tone: "test" }, button: FAKE_CHECKOUT_BUTTON_LABEL });
    expect(FAKE_TEST_MODE_BANNER).toBe("TEST MODE. No card is asked for and no real card is charged. This confirms a test plan.");
    expect(FAKE_CHECKOUT_BUTTON_LABEL).toBe("Confirm Plan, Test Mode");
    expect(JSON.stringify(checkoutLines(false, false))).not.toMatch(/Stripe|Payment|test card/);
  });

  it("no version says the checkout starts a site", () => {
    for (const lines of [checkoutLines(false, true), checkoutLines(false, false), checkoutLines(true, true)]) {
      expect(JSON.stringify(lines).toLowerCase()).not.toMatch(/start(s)? (my|your) site/);
    }
  });

  it("live: banner A in body colors and button A, verbatim; nothing test-worded", () => {
    expect(checkoutLines(true, true)).toEqual({ banner: { text: LIVE_CHECKOUT_BANNER, tone: "body" }, button: LIVE_CHECKOUT_BUTTON_LABEL });
    expect(LIVE_CHECKOUT_BANNER).toBe("Next, you enter your card on a checkout page run by the company that takes card payments. Nothing is charged until you confirm there.");
    expect(LIVE_CHECKOUT_BUTTON_LABEL).toBe("Continue to Payment");
    expect(JSON.stringify(checkoutLines(true, true)).toLowerCase()).not.toContain("test");
  });

  it("missing: neither version and no button, so the session cannot be submitted", () => {
    expect(checkoutLines(null, true)).toEqual({ banner: null, button: null });
    expect(checkoutLines(null, false)).toEqual({ banner: null, button: null });
  });
});

describe("the session's own flag", () => {
  it("the session's own reported flag is read as is (the fake reports false); a result missing it is unknown", async () => {
    const fake = fakeBillingProvider({ logger: () => undefined });
    const result = await fake.createCheckoutSession({ tenantSlug: "acme-hvac", tier: "foundation" });
    expect(checkoutSessionLive(result)).toBe(false);
    expect(checkoutSessionLive({ sessionId: "cs_live_1", redirectPath: "https://checkout.stripe.com/c/pay/cs_live_1", live: true })).toBe(true);
    expect(checkoutSessionLive({ sessionId: "cs_live_1", redirectPath: "/x", live: false })).toBe(false);
    // A result that crosses the boundary without the flag (a mapping bug) is unknown, never guessed from the adapter.
    const missing = { sessionId: "cs_live_1", redirectPath: "https://checkout.stripe.com/c/pay/cs_live_1" } as unknown as CheckoutSessionResult;
    expect(checkoutSessionLive(missing)).toBeNull();
  });

  it("a context without the flag, or with a non-boolean, is unknown", () => {
    const ctx = { sessionId: "s", tenantSlug: "t", tier: "foundation" as const, createdAt: "2026-09-27T00:00:00.000Z" };
    expect(contextLive(ctx)).toBeNull();
    expect(contextLive({ ...ctx, live: "true" as unknown as boolean })).toBeNull();
    expect(contextLive({ ...ctx, live: false })).toBe(false);
    expect(contextLive(null)).toBeNull();
  });

  it("only an absolute https URL is a hosted checkout page", () => {
    expect(isHostedCheckoutUrl("https://checkout.stripe.com/c/pay/cs_live_1")).toBe(true);
    expect(isHostedCheckoutUrl("/checkout/fake/cs_test_fake_1")).toBe(false);
    expect(isHostedCheckoutUrl("http://checkout.stripe.com/x")).toBe(false);
    expect(isHostedCheckoutUrl("https://u:p@checkout.stripe.com/x")).toBe(false);
  });
});

describe("backWithoutPayingLine", () => {
  const reader = (status: CheckoutSessionStatus | Error) => ({
    async checkoutSessionStatus() {
      if (status instanceof Error) throw status;
      return status;
    },
  });

  it("on the cancel return, open or expired at the provider: the approved line", async () => {
    expect(CHECKOUT_LEFT_LINE).toBe("You left the payment page. Nothing was charged.");
    expect(await backWithoutPayingLine("cs_live_1", true, reader("open"))).toBe(CHECKOUT_LEFT_LINE);
    expect(await backWithoutPayingLine("cs_live_1", true, reader("expired"))).toBe(CHECKOUT_LEFT_LINE);
  });

  it("never on complete, a failed read, no reader, or the URL parameter alone", async () => {
    expect(await backWithoutPayingLine("cs_live_1", true, reader("complete"))).toBeNull();
    expect(await backWithoutPayingLine("cs_live_1", true, reader(new Error("down")))).toBeNull();
    expect(await backWithoutPayingLine("cs_live_1", true, null)).toBeNull();
    expect(await backWithoutPayingLine("cs_live_1", false, reader("open"))).toBeNull();
  });

  it("sprint hh wave C: the fake adapter now offers the status read, so the line renders from the provider's own answer", async () => {
    const fake = fakeBillingProvider({ logger: () => undefined });
    fake.onEvent(() => undefined);
    const reader = statusReaderOf(fake);
    expect(reader).not.toBeNull();
    const left = await fake.createCheckoutSession({ tenantSlug: "acme-hvac", tier: "foundation" });
    expect(await backWithoutPayingLine(left.sessionId, true, reader)).toBe(CHECKOUT_LEFT_LINE);
    const paid = await fake.createCheckoutSession({ tenantSlug: "acme-hvac", tier: "foundation" });
    await fake.completeCheckout(paid.sessionId);
    expect(await backWithoutPayingLine(paid.sessionId, true, reader)).toBeNull();
    expect(await backWithoutPayingLine("cs_test_fake_unknown", true, reader)).toBeNull();
    expect(statusReaderOf(null)).toBeNull();
  });
});
