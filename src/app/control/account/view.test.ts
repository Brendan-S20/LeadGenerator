import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ACCOUNT_STATE_COPY } from "@/app/_lib/accounts/copy";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import type { AccountDisplayState } from "./status";
import { AccountView } from "./view";

/**
 * The account page as the customer sees it for an active plan, three ways: not
 * paused, paused (the approved paused line, INV-28 L4), and a pause read that
 * failed (neither line, no renewal date). The page does the reads; this is the
 * markup it renders from them.
 */

const active: SubscriptionRecord = {
  ...emptySubscription("vandenberg-roofing"),
  state: "active",
  ownerEmail: "owner@vandenberg.example",
  tier: "growth",
  startedAt: "2026-09-01T12:00:00.000Z",
  currentPeriodEnd: "2026-10-01T12:00:00.000Z",
  activeSessionId: "cs_test_fake_1",
};

const noop = async () => undefined;

function render(state: AccountDisplayState, hideRenewal: boolean): string {
  const html = renderToStaticMarkup(
    createElement(AccountView, {
      businessName: "Vandenberg Roofing",
      email: "owner@vandenberg.example",
      subscription: active,
      previewLink: "https://vandenberg-roofing.customerready.app/?k=token",
      hideRenewal,
      statusView: { state, canceledSiteLine: null, exportProfile: null, exportSite: null },
      query: {},
      cancelAction: noop,
      chooseTierAction: noop,
    }),
  );
  return html.replace(/&#x27;/g, "'");
}

describe("the account page for an active plan", () => {
  it("not paused: the active line and the renewal date", () => {
    const html = render("active", false);
    expect(html).toContain(ACCOUNT_STATE_COPY.active);
    expect(html).not.toContain(ACCOUNT_STATE_COPY.paused);
    expect(html).toContain("Next renewal");
  });

  it("paused: the approved paused line, no active line, no renewal date, and the customer's own cancel still offered", () => {
    const html = render("paused", true);
    expect(html).toContain("Your plan is paused. You won't be charged for the time it's paused, and your site stays up.");
    expect(html).not.toContain(ACCOUNT_STATE_COPY.active);
    expect(html).not.toContain("Next renewal");
    expect(html).toContain("Cancel subscription");
    expect(html).toContain("Your site:");
  });

  it("the pause read failed: neither the paused nor the active line, no renewal date; the site link and cancel remain", () => {
    const html = render("unknown", true);
    expect(html).not.toContain(ACCOUNT_STATE_COPY.paused);
    expect(html).not.toContain(ACCOUNT_STATE_COPY.active);
    expect(html).not.toContain('class="state-line"');
    expect(html).not.toContain("Next renewal");
    expect(html).toContain("Cancel subscription");
    expect(html).toContain("Your site:");
  });
});
