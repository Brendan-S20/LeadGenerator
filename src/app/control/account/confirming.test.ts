import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StripeCheckoutContext } from "@/lib/providers/billing";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { PAYMENT_CONFIRMING_LINE, paymentConfirming } from "./confirming";
import { AccountView } from "./view";

/**
 * Product review on PR #28, item 9: back from Stripe's success page before the
 * webhook landed. The confirming state needs a Stripe read of the session
 * (paid, this tenant); the query alone never shows it, and it hides every
 * Choose button. No request leaves the process: the reader is a stub.
 */

const SLUG = "alpha-roofing";
const SESSION = "cs_test_returned1";
const ENV = { DATA_BACKEND: "postgres", STRIPE_SECRET_KEY: "sk_test_51FAKEkeyForTestsOnly0123456789" };
const claimed: SubscriptionRecord = { ...emptySubscription(SLUG), state: "claimed" };

function reader(read: Partial<StripeCheckoutContext> = {}, fail = false) {
  const asked: string[] = [];
  return {
    asked,
    async checkoutSessionContext(sessionId: string): Promise<StripeCheckoutContext> {
      asked.push(sessionId);
      if (fail) throw new Error("read failed");
      return { sessionId, tenantSlug: SLUG, tier: "foundation", live: false, status: "complete", paid: true, hostedUrl: null, createdAt: new Date("2026-10-17T00:00:00.000Z"), ...read };
    },
  };
}

describe("paymentConfirming", () => {
  it("a paid session of this tenant, read from Stripe now, while the record is still claimed or canceled", async () => {
    expect(await paymentConfirming(SLUG, SESSION, claimed, { env: ENV, reader: reader() })).toBe(true);
    expect(await paymentConfirming(SLUG, SESSION, { state: "canceled", activeSessionId: "cs_test_oldPlan" }, { env: ENV, reader: reader() })).toBe(true);
  });

  it("never from the query alone: unpaid, another tenant's, another session, or a failed read is not confirming", async () => {
    for (const r of [reader({ paid: false, status: "open" }), reader({ tenantSlug: "someone-else" }), reader({ sessionId: "cs_test_different" }), reader({}, true)]) {
      expect(await paymentConfirming(SLUG, SESSION, claimed, { env: ENV, reader: r })).toBe(false);
    }
  });

  it("no read at all without a Stripe session id, once the plan is active, for the record's own old session, or off Stripe", async () => {
    const r = reader();
    expect(await paymentConfirming(SLUG, undefined, claimed, { env: ENV, reader: r })).toBe(false);
    expect(await paymentConfirming(SLUG, "not-a-session", claimed, { env: ENV, reader: r })).toBe(false);
    expect(await paymentConfirming(SLUG, "cs_test_fake_abc", claimed, { env: ENV, reader: r })).toBe(false);
    expect(await paymentConfirming(SLUG, SESSION, { state: "active", activeSessionId: SESSION }, { env: ENV, reader: r })).toBe(false);
    expect(await paymentConfirming(SLUG, SESSION, { state: "canceled", activeSessionId: SESSION }, { env: ENV, reader: r })).toBe(false);
    expect(await paymentConfirming(SLUG, SESSION, claimed, { env: { DATA_BACKEND: "files", STRIPE_SECRET_KEY: ENV.STRIPE_SECRET_KEY }, reader: r })).toBe(false);
    expect(r.asked).toEqual([]);
  });
});

describe("/account while the payment is confirming", () => {
  const noop = async () => undefined;
  const render = (confirming: boolean) =>
    renderToStaticMarkup(
      createElement(AccountView, {
        businessName: "Alpha Roofing",
        email: "owner@alpha.example",
        subscription: claimed,
        previewLink: null,
        renewal: null,
        receiptRows: [],
        statusView: { state: "claimed", line: confirming ? PAYMENT_CONFIRMING_LINE : "Pick a plan below when you're ready.", canceledSiteLine: null, exportProfile: null, exportSite: null },
        query: {},
        cancelAction: noop,
        chooseTierAction: noop,
        updateCardAction: noop,
        paymentConfirming: confirming,
      }),
    );

  it("shows the confirming line and no plan picker, so no Choose button can start a second purchase", () => {
    const html = render(true);
    expect(PAYMENT_CONFIRMING_LINE).toBe("Payment received. Confirming your plan.");
    expect(html).toContain(PAYMENT_CONFIRMING_LINE);
    expect(html).not.toContain("Choose Foundation");
    expect(html).not.toContain("Choose a plan");
    expect(html).not.toContain('name="tier"');
  });

  it("without it, the claimed page still shows the picker", () => {
    expect(render(false)).toContain("Choose Foundation");
  });
});
