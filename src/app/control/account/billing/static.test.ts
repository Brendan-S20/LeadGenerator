import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EmbeddedBillingActions, EmbeddedRefusal } from "@/app/_lib/billing/embedded/contract";
import { CANCEL_TERMS_LINE, DISCLOSURE_GBP } from "@/app/_lib/billing/copy";
import { PayPage, BillingPage } from "./billing-pages";
import { BILLING, PAY, refusalLine, TEST_BANNER, TEST_LINE } from "./copy";
import { STRIPE_JS_URL, ELEMENT_OPTIONS, APPEARANCE, classifyError, isTestKey, returnUrl, secretKind } from "./stripe-js";
import { no, ok, view } from "./test-support/fixtures";
import { payServerParts } from "./test-support/fixtures";

const strings = (o: unknown): string[] => (typeof o === "string" ? [o] : typeof o === "function" ? [] : o && typeof o === "object" ? Object.values(o).flatMap(strings) : []);

describe("billing copy", () => {
  it("never names the card processor and has no em dashes", () => {
    const all = [...strings(PAY), ...strings(BILLING), TEST_LINE, TEST_BANNER, BILLING.chargeToday("$1.00", "A", 1), BILLING.cancelAsk("May 1, 2027"), BILLING.endsOn("May 1, 2027")];
    for (const s of all) {
      expect(s).not.toMatch(/stripe/i);
      expect(s).not.toMatch(new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`));
    }
  });

  it("every refusal has a line in our words", () => {
    const reasons: EmbeddedRefusal[] = ["signed_out", "not_enabled", "not_allowed", "invalid_plan", "already_subscribed", "checkout_open", "pending_charges", "preview_expired", "card_declined", "unavailable"];
    for (const r of reasons) expect(refusalLine(r).length).toBeGreaterThan(10);
  });
});

describe("card script settings", () => {
  it("loads the pinned release from the processor's script host only", () => {
    expect(STRIPE_JS_URL).toBe("https://js.stripe.com/dahlia/stripe.js");
  });
  it("turns off every wallet and Link where the option exists", () => {
    expect(ELEMENT_OPTIONS.wallets).toEqual({ applePay: "never", googlePay: "never", link: "never" });
  });
  it("styles from our tokens", () => {
    expect(JSON.stringify(APPEARANCE)).toContain("#12684C");
  });
  it("return url is our own page", () => {
    expect(returnUrl("https://customerready.app")).toBe("https://customerready.app/account/billing?return=1");
  });
  it("sorts secrets and keys", () => {
    expect(secretKind("cs_test_a")).toBe("checkout");
    expect(secretKind("seti_x")).toBe("setup");
    expect(secretKind("pi_x")).toBe("payment");
    expect(isTestKey("pk_test_x")).toBe(true);
    expect(isTestKey("pk_live_x")).toBe(false);
  });
  it("sorts errors", () => {
    expect(classifyError({ type: "card_error", code: "card_declined" }).kind).toBe("declined");
    expect(classifyError({ type: "invalid_request_error", code: "payment_intent_authentication_failure" }).kind).toBe("auth_failed");
    expect(classifyError({ type: "validation_error" }).kind).toBe("invalid");
    expect(classifyError({ type: "api_error" }).kind).toBe("failed");
  });
  it("a refused second confirm is never read as nothing charged (#643)", () => {
    const again = (status?: string) => classifyError({ type: "invalid_request_error", code: "payment_intent_unexpected_state", ...(status ? { payment_intent: { status } } : {}) }).kind;
    for (const status of ["processing", "succeeded", "requires_capture"]) expect(again(status)).toBe("success");
    expect(again("canceled")).toBe("failed");
    expect(again()).toBe("failed");
  });
});

const actions = (read: unknown) => new Proxy({}, { get: () => async () => read }) as unknown as EmbeddedBillingActions;

describe("pay page, server render", () => {
  it("carries our price, renewal, cancel and no-refund lines, the consent line and the domain line", async () => {
    const parts = await payServerParts();
    const all = (parts.summaryHtml + parts.termsHtml).replace(/&#x27;/g, "'").replace(/\s+/g, " ");
    expect(all).toContain("$299/mo");
    expect(all).toContain(CANCEL_TERMS_LINE.replace(/\s+/g, " "));
    expect(all).toContain(DISCLOSURE_GBP);
    expect(all).toContain("We do not offer domain registration yet.");
    expect(all).toMatch(/terms/i);
    expect(all).not.toMatch(/stripe/i);
  });

  it("not enabled: our unavailable line, no payment flow", async () => {
    const html = renderToStaticMarkup((await PayPage({ actions: actions(no("not_enabled")), tier: "growth" })) as never);
    expect(html).toContain(PAY.unavailable);
  });

  it("invalid plan: our line", async () => {
    const html = renderToStaticMarkup((await PayPage({ actions: actions(ok(view({ state: "none", tier: null }))), tier: "nope" })) as never);
    expect(html).toContain(PAY.invalidPlan);
  });

  it("already subscribed: points to billing", async () => {
    const html = renderToStaticMarkup((await PayPage({ actions: actions(ok(view())), tier: "growth" })) as never);
    expect(html).toContain(PAY.alreadyOn);
    expect(html).toContain('href="/account/billing"');
  });
});

describe("billing page, server render", () => {
  it("signed out: our line", async () => {
    const html = renderToStaticMarkup((await BillingPage({ actions: actions(no("signed_out")) })) as never);
    expect(html).toContain(PAY.signedOut);
  });

  // Issue #430: every message page has one h1, the panel's own "Billing", before the message.
  it("every message page has one h1 before the message", async () => {
    const pages = [
      await BillingPage({ actions: actions(no("signed_out")) }),
      await BillingPage({ actions: actions(no("not_enabled")) }),
      await PayPage({ actions: actions(no("not_enabled")), tier: "growth" }),
      await PayPage({ actions: actions(ok(view({ state: "none", tier: null }))), tier: "nope" }),
      await PayPage({ actions: actions(ok(view())), tier: "growth" }),
    ];
    for (const page of pages) {
      const html = renderToStaticMarkup(page as never);
      expect(html.match(/<h1[ >]/g)).toHaveLength(1);
      expect(html).toContain(`<h1 class="np-h1">${BILLING.heading}</h1>`);
      expect(html.indexOf("<h1")).toBeLessThan(html.indexOf('role="status"'));
    }
    expect(BILLING.heading).toBe("Billing");
  });
});
