import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * Issue #32's account line, `checkout_not_open`, with the contact inbox
 * proven live (KK10-C1's flag on, mocked here): the line names the address
 * from `CONTACT_INBOX`. The flag-off line, with no address, is pinned in
 * view.test.ts.
 */

vi.mock("@/app/control/_components/launch-flags", async (orig) => {
  const real = await orig<typeof import("@/app/control/_components/launch-flags")>();
  return { ...real, CONTACT_INBOX_LIVE: true, contactInbox: () => real.CONTACT_INBOX };
});

const { CONTACT_INBOX } = await import("@/app/control/_components/launch-flags");
const { emptySubscription } = await import("@/app/_lib/billing/store");
const { accountModel } = await import("./model");
const { AccountView } = await import("./view");

describe("checkout_not_open on /account, inbox live", () => {
  it("renders the line with the support address", () => {
    const subscription = { ...emptySubscription("alpha-roofing"), state: "claimed" as const };
    const model = accountModel(subscription, null, new Date("2026-10-17T12:00:00.000Z"));
    const noop = async () => undefined;
    const html = renderToStaticMarkup(
      createElement(AccountView, {
        businessName: "Alpha Roofing",
        email: "owner@alpha.test",
        subscription,
        previewLink: null,
        renewal: model.renewal,
        receiptRows: model.receiptRows,
        statusView: { state: model.displayState, line: model.line, canceledSiteLine: null, exportProfile: null, exportSite: null },
        query: { error: "checkout_not_open" },
        cancelAction: noop,
        chooseTierAction: noop,
        updateCardAction: noop,
      }),
    );
    expect(html).toContain(`<p class="np-error" role="alert">Checkout is not open yet. Email ${CONTACT_INBOX}.</p>`);
  });
});
