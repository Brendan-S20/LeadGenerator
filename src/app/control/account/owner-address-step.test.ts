import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ACCOUNT_STATE_COPY } from "@/app/_lib/accounts/copy";
import type { OwnerAddressView } from "@/app/_lib/accounts/owner-address";
import { OWNER_ADDRESS_HEADING, OWNER_ADDRESS_SAVED_LINE } from "@/app/_lib/accounts/owner-address-copy";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { AccountView, type AccountViewProps } from "./view";

/**
 * Issue #227: the owner address step through the real `AccountView`. It sits
 * in the facts step, shows with or without the confirm gate (an active plan
 * that must publish has none), and under a sale hold for no site.
 */

const noop = async () => {};
const NEEDED: OwnerAddressView = { kind: "needed", stateName: "Michigan", citation: "R 338.1532(1)", city: "Grosse Pointe Woods", region: "MI", postalCode: "48236" };

function render(state: SubscriptionState, address: AccountViewProps["ownerAddress"], over: Partial<AccountViewProps> = {}): string {
  const subscription: SubscriptionRecord = { ...emptySubscription("alpha-roofing"), state, ownerEmail: "owner@alpha.test", tier: state === "active" ? "growth" : null };
  return renderToStaticMarkup(
    createElement(AccountView, {
      businessName: "Alpha Roofing",
      email: "owner@alpha.test",
      subscription,
      previewLink: null,
      renewal: null,
      receiptRows: [],
      statusView: { state: state === "active" ? "active" : "claimed", line: ACCOUNT_STATE_COPY.claimed, canceledSiteLine: null, exportProfile: null, exportSite: null },
      query: {},
      cancelAction: noop,
      chooseTierAction: noop,
      updateCardAction: noop,
      confirmFactsAction: noop,
      reportFactsAction: noop,
      ownerAddress: address,
      ...over,
    }),
  );
}

describe("the owner address step on /account", () => {
  it("shows on an active plan with no confirm gate, inside the facts section", () => {
    const html = render("active", { view: NEEDED, action: noop });
    expect(html).toContain(OWNER_ADDRESS_HEADING);
    expect(html).toContain('id="owner-address"');
    expect(html.indexOf('aria-labelledby="facts-heading"')).toBeLessThan(html.indexOf('id="owner-address"'));
  });

  it("shows on a claimed plan beside the confirm gate", () => {
    const html = render("claimed", { view: NEEDED, action: noop }, { factsGate: { kind: "unavailable", reason: "site_out_of_date" } });
    expect(html).toContain(OWNER_ADDRESS_HEADING);
  });

  it("draws nothing when hidden, or saved without the notice; the saved line with it", () => {
    expect(render("active", { view: { kind: "hidden" }, action: noop })).not.toContain('aria-labelledby="facts-heading"');
    expect(render("active", { view: { kind: "saved", street: "19340 Mack Ave" }, action: noop })).not.toContain('aria-labelledby="facts-heading"');
    const saved = render("active", { view: { kind: "saved", street: "19340 Mack Ave" }, action: noop, notice: "saved" });
    expect(saved).toContain(OWNER_ADDRESS_SAVED_LINE.replace(/'/g, "&#x27;"));
  });

  it("is drawn under a sale hold for no site (the build waits on the street), with the confirm step still hidden", () => {
    const html = render("claimed", { view: NEEDED, action: noop }, { heldLine: "Plans are held.", factsGate: { kind: "unavailable", reason: "no_site" } });
    expect(html).toContain(OWNER_ADDRESS_HEADING);
    expect(html).not.toContain('name="attest"');
  });

  it("is not drawn while a payment confirms", () => {
    expect(render("claimed", { view: NEEDED, action: noop }, { paymentConfirming: true })).not.toContain(OWNER_ADDRESS_HEADING);
  });
});
