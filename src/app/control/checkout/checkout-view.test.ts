import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
import {
  checkoutTermsConsentText,
  CANCEL_TERMS_LINE,
  CHECKOUT_BUTTON_LABEL,
  FAKE_CHECKOUT_BUTTON_LABEL,
  FAKE_TEST_MODE_BANNER,
  CHECKOUT_LEFT_LINE,
  disclosureFee,
  DISCLOSURE_GBP,
  LIVE_CHECKOUT_BANNER,
  LIVE_CHECKOUT_BUTTON_LABEL,
  TEST_MODE_BANNER,
  tierSummary,
} from "@/app/_lib/billing/copy";
import { DOMAIN_IF_WE_REGISTER } from "@/lib/render/html";
import { CheckoutView } from "./checkout-view";

/** The checkout page rendered for a live, a test and a flagless session (spec 4 and 4.1; docs/03 INV-28 sprint hh ruling). */

const tier = tierById("growth");
const noop = async () => undefined;

function render(live: boolean | null, extra: { leftLine?: string | null; failed?: boolean; hosted?: boolean } = {}): string {
  return renderToStaticMarkup(
    createElement(CheckoutView, {
      tier,
      summary: tierSummary("growth"),
      live,
      hosted: extra.hosted ?? true,
      failed: extra.failed ?? false,
      leftLine: extra.leftLine ?? null,
      action: noop,
    }),
  ).replace(/&#x27;/g, "'");
}

function expectSummary(html: string): void {
  expect(html).toContain("Growth plan");
  expect(html).toContain(disclosureFee(tier));
  expect(html).toContain(DISCLOSURE_GBP);
  expect(html).toContain(DOMAIN_IF_WE_REGISTER);
}

describe("CheckoutView", () => {
  it("Stripe test: the TEST MODE banner in the warning style and the test button", () => {
    const html = render(false);
    expect(html).toContain(`<div class="np-banner-test">${TEST_MODE_BANNER}</div>`);
    expect(html).toContain(`>${CHECKOUT_BUTTON_LABEL}</button>`);
    expect(html).not.toContain(LIVE_CHECKOUT_BANNER);
    expect(html).not.toContain(`>${LIVE_CHECKOUT_BUTTON_LABEL}</button>`);
    expect(html).not.toMatch(/starts? (my|your) site/i);
    expectSummary(html);
  });

  it("fake test: its own banner and button, naming no Stripe page", () => {
    const html = render(false, { hosted: false });
    expect(html).toContain(`<div class="np-banner-test">${FAKE_TEST_MODE_BANNER}</div>`);
    expect(html).toContain(`>${FAKE_CHECKOUT_BUTTON_LABEL}</button>`);
    expect(html).not.toContain(TEST_MODE_BANNER);
    expect(html).not.toContain(CHECKOUT_BUTTON_LABEL);
    expectSummary(html);
  });

  it("the cancel line, then the Terms consent line, sit directly above the button, in every mode with a button, and not without one", () => {
    // Issue #52: the cancel runs to the end of the paid month.
    expect(CANCEL_TERMS_LINE).toBe(
      "Cancel anytime from your account. Your plan and your site run to the end of the month you paid for. We do not refund any part of a month you already paid for.",
    );
    // Issue #55: the buyer is told before the button that paying is agreeing, with both pages linked.
    const consent =
      '<p class="np-small terms-consent">By paying you agree to our <a href="https://customerready.app/terms">Terms</a> and <a href="https://customerready.app/privacy">Privacy notice</a>.</p>';
    expect(checkoutTermsConsentText()).toBe("By paying you agree to our Terms and Privacy notice.");
    for (const html of [render(false), render(false, { hosted: false }), render(true)]) {
      const line = html.indexOf(`<p class="np-body cancel-terms">${CANCEL_TERMS_LINE}</p>`);
      expect(line).toBeGreaterThan(-1);
      const form = html.indexOf("<form");
      expect(form).toBeGreaterThan(line);
      // Nothing but the two lines sits between the cancel line and the form.
      expect(html.slice(line, form)).toBe(`<p class="np-body cancel-terms">${CANCEL_TERMS_LINE}</p>${consent}`);
    }
    expect(render(null)).not.toContain(CANCEL_TERMS_LINE);
    expect(render(null)).not.toContain("By paying you agree");
  });

  it("live: banner A in body colors (not the warning banner) and Continue to Payment; no TEST wording, no card-fields line", () => {
    const html = render(true);
    expect(html).toContain(`<p class="np-body checkout-next">${LIVE_CHECKOUT_BANNER}</p>`);
    expect(html).not.toContain("np-banner-test");
    expect(html).toContain(`>${LIVE_CHECKOUT_BUTTON_LABEL}</button>`);
    expect(html).not.toMatch(/TEST MODE|test mode|Card fields/);
    expectSummary(html);
  });

  it("missing flag: neither banner, no button and no form, the summary unchanged", () => {
    const html = render(null);
    expect(html).not.toContain(TEST_MODE_BANNER);
    expect(html).not.toContain(LIVE_CHECKOUT_BANNER);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<button");
    expectSummary(html);
  });

  it("the back-without-paying line sits in the error slot when given, and the failure line wins over it", () => {
    expect(render(true, { leftLine: CHECKOUT_LEFT_LINE })).toContain(`role="status">${CHECKOUT_LEFT_LINE}</p>`);
    const failed = render(true, { leftLine: CHECKOUT_LEFT_LINE, failed: true });
    expect(failed).toContain('role="alert"');
    expect(failed).not.toContain(CHECKOUT_LEFT_LINE);
  });
});
