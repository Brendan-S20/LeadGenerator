import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
import {
  CHECKOUT_BUTTON_LABEL,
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

function render(live: boolean | null, extra: { leftLine?: string | null; failed?: boolean } = {}): string {
  return renderToStaticMarkup(
    createElement(CheckoutView, {
      tier,
      summary: tierSummary("growth", { billingLive: false }),
      live,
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
  it("test: the TEST MODE banner in the warning style and the test button", () => {
    const html = render(false);
    expect(html).toContain(`<div class="np-banner-test">${TEST_MODE_BANNER}</div>`);
    expect(html).toContain(`>${CHECKOUT_BUTTON_LABEL}</button>`);
    expect(html).not.toContain(LIVE_CHECKOUT_BANNER);
    expect(html).not.toContain(LIVE_CHECKOUT_BUTTON_LABEL);
    expectSummary(html);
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
