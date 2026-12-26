import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { tierById, type SubscriptionInspection } from "@/lib/providers/billing";
import {
  ACCOUNT_ACTIVE_LIVE,
  ACCOUNT_PRIVATE_LINK_LINE,
  ACCOUNT_STATE_COPY,
  PAST_DUE_NO_RETRY,
  PORTAL_FAILED_LINE,
  UPDATE_CARD_BUTTON,
  UPDATE_CARD_LINE,
  CANCEL_BUTTON_FINE_PRINT,
  CANCEL_BUTTON_FINE_PRINT_PAUSED,
  CANCEL_PENDING_CHARGES_LINE,
} from "@/app/_lib/accounts/copy";
import { scheduledCancelLine, type AfterLastRetry, type BillingRead } from "@/app/_lib/accounts/billing-lines";
import { disclosureFee, DISCLOSURE_GBP } from "@/app/_lib/billing/copy";
import { emptySubscription, type ReceiptLine, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { accountModel } from "./model";
import { AccountView, checkoutNotOpenLine } from "./view";
import { CONTACT_INBOX, CONTACT_INBOX_LIVE } from "@/app/control/_components/launch-flags";

/**
 * The account page as the customer sees it, composed exactly as `page.tsx`
 * composes it (`accountModel` over the record and the provider read). The
 * sprint hh lines (docs/03 INV-28, "Ruling 2026-09-27 (sprint hh), the live
 * billing lines and the past-due control"): every mode-worded line three
 * ways, live, test and missing, each keyed on its own object's flag; a
 * missing flag never hides the cancel control, DISCLOSURE_FEE,
 * DISCLOSURE_GBP, the past-due line or the update-card button.
 */

const NOW = new Date("2026-09-27T15:00:00.000Z");
const NEXT_CHARGE = new Date("2026-10-27T16:00:00.000Z");
const RETRY = new Date("2026-09-30T16:00:00.000Z");
const LINK = "https://vandenberg-roofing.customerready.app/?k=token";
const GROWTH_PRICE = tierById("growth").priceUsd;
const GROWTH_CENTS = GROWTH_PRICE * 100;

const testReceipt: ReceiptLine = { key: "k1", type: "checkout.completed", at: "2026-09-01T12:00:00.000Z", tier: "growth", priceUsd: GROWTH_PRICE, test: true, live: false };
const legacyReceipt: ReceiptLine = { key: "k0", type: "checkout.completed", at: "2026-08-01T12:00:00.000Z", tier: "growth", priceUsd: GROWTH_PRICE, test: true };
const liveInvoice = (over: Partial<Extract<ReceiptLine, { type: "invoice.paid" }>> = {}): ReceiptLine => ({
  key: "invoice.paid:in_1",
  type: "invoice.paid",
  at: "2026-09-27T14:00:00.000Z",
  invoiceId: "in_1",
  amountPaidCents: GROWTH_CENTS,
  currency: "usd",
  tier: "growth",
  live: true,
  ...over,
});

function record(live: boolean | null, over: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return {
    ...emptySubscription("vandenberg-roofing"),
    state: "active",
    ownerEmail: "owner@vandenberg.example",
    tier: "growth",
    startedAt: "2026-09-01T12:00:00.000Z",
    currentPeriodEnd: "2026-10-01T12:00:00.000Z",
    activeSessionId: "cs_test_fake_1",
    live,
    receipts: [testReceipt],
    ...over,
  };
}

function inspection(over: Partial<SubscriptionInspection> = {}): BillingRead {
  return {
    kind: "read",
    inspection: {
      sessionId: "cs_test_fake_1",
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
      nextChargeAt: NEXT_CHARGE,
      nextPaymentAttemptAt: null,
      ...over,
    },
  };
}

const UNKNOWN: BillingRead = { kind: "unknown" };
const noop = async () => undefined;

function render(
  subscription: SubscriptionRecord,
  read: BillingRead | null,
  opts: { previewLink?: string | null; query?: { error?: string }; afterLastRetry?: AfterLastRetry; cancelScheduledLine?: string | null; canceledBillLine?: string; cancelLine?: string; shopAddonOn?: boolean } = {},
): string {
  const model = accountModel(subscription, read, NOW, opts.afterLastRetry);
  const html = renderToStaticMarkup(
    createElement(AccountView, {
      businessName: "Vandenberg Roofing",
      email: "owner@vandenberg.example",
      subscription,
      previewLink: opts.previewLink === undefined ? LINK : opts.previewLink,
      renewal: model.renewal,
      receiptRows: model.receiptRows,
      statusView: { state: model.displayState, line: model.line, canceledSiteLine: null, exportProfile: null, exportSite: null },
      cancelScheduledLine: opts.cancelScheduledLine ?? null,
      canceledBillLine: opts.canceledBillLine ?? null,
      cancelLine: opts.cancelLine,
      query: opts.query ?? {},
      cancelAction: noop,
      chooseTierAction: noop,
      updateCardAction: noop,
      ...(opts.shopAddonOn === undefined ? {} : { shopAddon: { on: opts.shopAddonOn, requestedAt: NOW.toISOString(), action: noop } }),
    }),
  );
  return html.replace(/&#x27;/g, "'");
}

const CANCEL_LINE = CANCEL_BUTTON_FINE_PRINT;
const FEE = disclosureFee(tierById("growth"));

/** What never waits on a flag, on any active or past-due page. */
function expectNeverHidden(html: string): void {
  expect(html).toContain("Cancel subscription");
  expect(html.replace(/\s+/g, " ")).toContain(CANCEL_LINE);
  expect(html).toContain(FEE);
  expect(html).toContain(DISCLOSURE_GBP);
}

describe("the account page for an active test plan (unchanged)", () => {
  it("shows the cancel line it is given, and the bill line only beside a scheduled cancel", () => {
    expect(render(record(false), inspection(), { cancelLine: "GIVEN LINE", canceledBillLine: "BILL LINE" })).toMatch(/GIVEN LINE(?![\s\S]*BILL LINE)/);
    const after = render(record(false), inspection(), { cancelScheduledLine: "ENDS LINE", canceledBillLine: "BILL LINE" });
    expect(after).toMatch(/ENDS LINE[\s\S]*BILL LINE/);
  });

  it("not paused: the test active line and the synthetic renewal date", () => {
    const html = render(record(false), inspection());
    expect(html).toContain(ACCOUNT_STATE_COPY.active);
    expect(html).not.toContain(ACCOUNT_STATE_COPY.paused);
    expect(html).toContain("Next renewal (synthetic, test mode)");
  });

  it("paused: the approved paused line, no active line, no renewal date, and the customer's own cancel still offered", () => {
    const html = render(record(false), inspection({ paused: true, nextChargeAt: null }));
    expect(html).toContain("Your plan is paused. You won't be charged for the time it's paused. Your public site is offline until your plan turns back on. If your site changed while it was paused, it can go back up after you review it. Your private link still works.");
    expect(html).not.toContain(ACCOUNT_STATE_COPY.active);
    expect(html).not.toContain("Next renewal");
    expect(html).toContain("Cancel subscription");
    expect(html).toContain("Your site:");
  });

  it("issue #251: paused shows the paused cancel fine print, never the general line's \"stay up\"", () => {
    const html = render(record(false), inspection({ paused: true, nextChargeAt: null })).replace(/\s+/g, " ");
    expect(html).toContain(CANCEL_BUTTON_FINE_PRINT_PAUSED);
    expect(html).not.toContain(CANCEL_LINE);
    expect(html).not.toMatch(/site stay up/);
    const running = render(record(false), inspection()).replace(/\s+/g, " ");
    expect(running).toContain(CANCEL_LINE);
    expect(running).not.toContain(CANCEL_BUTTON_FINE_PRINT_PAUSED);
  });

  it("the read failed: neither the paused nor the active line, no renewal date; the site link and cancel remain", () => {
    const html = render(record(false), UNKNOWN);
    expect(html).not.toContain(ACCOUNT_STATE_COPY.paused);
    expect(html).not.toContain(ACCOUNT_STATE_COPY.active);
    expect(html).not.toContain('class="state-line"');
    expect(html).not.toContain("Next renewal");
    expect(html).toContain("Cancel subscription");
    expect(html).toContain("Your site:");
  });
});

describe("L10-gg4: the active state line, three ways, keyed on the record's own flag", () => {
  it("live: live A, never the test line", () => {
    const html = render(record(true, { receipts: [liveInvoice()] }), inspection({ live: true, test: false }));
    expect(html).toContain(ACCOUNT_ACTIVE_LIVE);
    expect(ACCOUNT_ACTIVE_LIVE).toBe("Your plan is active. Your site is built and paid for.");
    expect(html).not.toContain(ACCOUNT_STATE_COPY.active);
    expect(html).not.toMatch(/test mode/i);
    expectNeverHidden(html);
  });

  it("test: the shipped test line, never the live line", () => {
    const html = render(record(false), inspection());
    expect(html).toContain("Billed in test mode. Your site is built and paid for.");
    expect(html).not.toContain(ACCOUNT_ACTIVE_LIVE);
    expectNeverHidden(html);
  });

  it("missing: neither line, and nothing else hidden", () => {
    const html = render(record(null), inspection());
    expect(html).not.toContain(ACCOUNT_ACTIVE_LIVE);
    expect(html).not.toContain(ACCOUNT_STATE_COPY.active);
    expect(html).not.toContain('class="state-line"');
    expectNeverHidden(html);
    expect(html).toContain(ACCOUNT_PRIVATE_LINK_LINE);
  });

  it("the key is the record's flag, not the provider read's: a test record with a live read still renders the test line", () => {
    const html = render(record(false), inspection({ live: true, test: false }));
    expect(html).toContain(ACCOUNT_STATE_COPY.active);
    expect(html).not.toContain(ACCOUNT_ACTIVE_LIVE);
  });
});

describe("L10-gg4: the renewal line, three ways", () => {
  it("live: 'Next charge: {date}.' from the provider's next charge through noticeDate, never currentPeriodEnd", () => {
    const html = render(record(true, { currentPeriodEnd: "2026-10-01T12:00:00.000Z" }), inspection({ live: true, nextChargeAt: NEXT_CHARGE }));
    expect(html).toContain("Next charge: Tuesday, October 27.");
    expect(html).not.toContain("October 1");
    expect(html).not.toContain("Next renewal");
  });

  it("live: dropped when no charge is scheduled, paused, a cancel is scheduled, the read failed, or the plan is past due", () => {
    for (const read of [
      inspection({ live: true, nextChargeAt: null }),
      inspection({ live: true, paused: true }),
      inspection({ live: true, cancelScheduled: true, cancelAtPeriodEnd: true }),
      UNKNOWN,
    ]) {
      expect(render(record(true), read)).not.toContain("Next charge");
    }
    expect(render(record(true, { state: "past_due" }), inspection({ live: true, nextPaymentAttemptAt: RETRY }))).not.toContain("Next charge");
  });

  it("test: the synthetic line; missing: neither", () => {
    expect(render(record(false), inspection())).toContain("Next renewal (synthetic, test mode)");
    expect(render(record(false), inspection())).not.toContain("Next charge");
    const missing = render(record(null), inspection());
    expect(missing).not.toContain("Next renewal");
    expect(missing).not.toContain("Next charge");
  });
});

describe("L10-gg4: receipt rows, each keyed on its own receipt's flag", () => {
  it("live: 'Paid {amount_paid} on {paid_on}, {tier_name} plan.' from the invoice's own amount and its own price's tier", () => {
    const html = render(record(true, { tier: "command", receipts: [liveInvoice({ amountPaidCents: 12345, tier: "foundation" })] }), inspection({ live: true }));
    expect(html).toContain("<li>Paid $123.45 on Sunday, September 27, Foundation plan.</li>");
    expect(html).not.toContain("TEST");
  });

  it("live, a price that maps to no tier: the receipt's paid_line.live alone", () => {
    const html = render(record(true, { receipts: [liveInvoice({ tier: null })] }), inspection({ live: true }));
    expect(html).toContain(`<li>Paid $${GROWTH_PRICE}.00 on Sunday, September 27.</li>`);
  });

  it("mixed history: the test row keeps its TEST marker, the live row has none, and a row with no flag is left out", () => {
    const html = render(record(true, { receipts: [legacyReceipt, testReceipt, liveInvoice()] }), inspection({ live: true }));
    expect(html).toContain('<span class="test-marker">TEST</span>');
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html).toContain(`Paid $${GROWTH_PRICE}.00 on Sunday, September 27, Growth plan.`);
    expect(html).not.toContain(new Date(legacyReceipt.at).toLocaleDateString());
  });

  it("missing on every row: no rows and no heading, and DISCLOSURE_GBP still renders", () => {
    const html = render(record(null, { receipts: [legacyReceipt, liveInvoice({ live: null })] }), inspection());
    expect(html).not.toContain("<li>");
    expect(html).not.toContain(">Receipts<");
    expect(html).toContain(DISCLOSURE_GBP);
  });

  it("a test invoice row never renders a live row", () => {
    const html = render(record(false, { receipts: [liveInvoice({ live: false })] }), inspection());
    expect(html).toContain('<span class="test-marker">TEST</span>');
    expect(html).not.toContain("Paid $");
  });
});

describe("L10-gg5: past due, the three branches and the update-card control", () => {
  const pastDue = (live: boolean | null) => record(live, { state: "past_due" });

  it("a retry scheduled: the retry line with the provider's date, the button and its line; in both modes and without a flag", () => {
    for (const live of [true, false, null]) {
      const html = render(pastDue(live), inspection({ nextPaymentAttemptAt: RETRY, nextChargeAt: null }));
      expect(html, String(live)).toContain(
        "Your last payment didn't go through. Update your card and we'll try again on Wednesday, September 30. Nothing on your site changes while we retry.",
      );
      expect(html, String(live)).toContain(`>${UPDATE_CARD_BUTTON}</button>`);
      expect(html, String(live)).toContain(UPDATE_CARD_LINE);
      expect(UPDATE_CARD_LINE).toBe("This opens a page run by the company that takes card payments.");
      expectNeverHidden(html);
    }
  });

  it("the read failed: the shipped line only under cancel or unpaid; undecided or left past due drops it, and the button stays", () => {
    for (const setting of ["cancel", "unpaid"] as const) {
      expect(render(pastDue(true), UNKNOWN, { afterLastRetry: setting })).toContain(ACCOUNT_STATE_COPY.past_due);
    }
    for (const setting of [null, "left_past_due"] as const) {
      const html = render(pastDue(true), UNKNOWN, { afterLastRetry: setting });
      expect(html).not.toContain("Your last payment didn't go through");
      expect(html).toContain(UPDATE_CARD_BUTTON);
      expectNeverHidden(html);
    }
  });

  it("no retry scheduled: the one sentence only under cancel or unpaid; the button stays either way", () => {
    const read = inspection({ nextPaymentAttemptAt: null, nextChargeAt: null });
    const short = render(pastDue(false), read, { afterLastRetry: "cancel" });
    expect(short).toMatch(new RegExp(`<span[^>]*></span>${PAST_DUE_NO_RETRY.replace(/[.']/g, "\\$&")}</p>`));
    const undecided = render(pastDue(false), read, { afterLastRetry: null });
    expect(undecided).not.toContain(PAST_DUE_NO_RETRY);
    expect(undecided).toContain(UPDATE_CARD_BUTTON);
  });

  it("the button is past due only", () => {
    expect(render(record(true), inspection({ live: true }))).not.toContain(UPDATE_CARD_BUTTON);
    expect(render(record(false), inspection())).not.toContain(UPDATE_CARD_LINE);
  });

  it("the portal failure: the approved alert, and nothing anywhere says a card was updated", () => {
    const html = render(pastDue(true), inspection({ nextPaymentAttemptAt: RETRY }), { query: { error: "portal_unavailable" } });
    expect(html).toContain(`<p class="np-error" role="alert">${PORTAL_FAILED_LINE}</p>`);
    expect(PORTAL_FAILED_LINE).toBe("We couldn't open the card update page. Nothing was changed. Try again later.");
    expect(html.toLowerCase()).not.toContain("card updated");
    expect(render(pastDue(true), inspection({ nextPaymentAttemptAt: RETRY })).toLowerCase()).not.toContain("updated");
  });
});

describe("checkout_not_open (issue #32)", () => {
  it("names the support address from CONTACT_INBOX once the inbox is live", () => {
    expect(checkoutNotOpenLine(CONTACT_INBOX)).toBe(`Checkout is not open yet. Email ${CONTACT_INBOX}.`);
  });

  it("with CONTACT_INBOX_LIVE on (#134) the page names the address; off, the line names none (KK10-C1)", () => {
    expect(CONTACT_INBOX_LIVE).toBe(true);
    const html = render({ ...emptySubscription("vandenberg-roofing"), state: "claimed" }, null, { query: { error: "checkout_not_open" } });
    expect(html).toContain(`<p class="np-error" role="alert">Checkout is not open yet. Email ${CONTACT_INBOX}.</p>`);
    expect(checkoutNotOpenLine(null)).toBe("Checkout is not open yet.");
    expect(checkoutNotOpenLine(null)).not.toContain(CONTACT_INBOX);
  });
});

/**
 * INV-28 ruling 2026-09-27 (sprint gg) item 3: the published panel's line is
 * the approved text, and renders only when there is a link below it to point
 * at. The retired "goes live at your own domain" line is gone.
 */
describe("the published panel's private-link line", () => {
  it("is the approved text, above the link, when the preview link exists", () => {
    expect(ACCOUNT_PRIVATE_LINK_LINE).toBe("For now your site is at the private link below. Only people with the link can see it.");
    const html = render(record(false), inspection());
    expect(html).toContain(`<p class="np-body">${ACCOUNT_PRIVATE_LINK_LINE}</p>`);
    expect(html.indexOf(ACCOUNT_PRIVATE_LINK_LINE)).toBeLessThan(html.indexOf("Your site:"));
  });

  it("does not render when the preview link is null", () => {
    const html = render(record(false), inspection(), { previewLink: null });
    expect(html).not.toContain(ACCOUNT_PRIVATE_LINK_LINE);
    expect(html).not.toContain("private link below");
    expect(html).not.toContain("Your site:");
  });

  it("the retired line is gone", () => {
    const html = render(record(false), inspection());
    expect(html).not.toContain("goes live at your own domain");
    expect(html).not.toContain("once we finish connecting domains");
  });
});

describe("issue #52: a cancel scheduled for the end of the paid period", () => {
  const OFF_ON = new Date("2026-10-27T16:00:00.000Z");

  it("reads the takedown line, with Stripe's cancel_at date, only from a read that says a cancel is scheduled", () => {
    const scheduled = inspection({ cancelAtPeriodEnd: true, cancelAt: OFF_ON, cancelScheduled: true, nextChargeAt: null });
    expect(scheduledCancelLine(scheduled, NOW, "America/New_York")).toBe("Your site stays up until Tuesday, October 27.");
    expect(scheduledCancelLine(inspection(), NOW, "America/New_York")).toBeNull();
    expect(scheduledCancelLine(UNKNOWN, NOW, "America/New_York")).toBeNull();
    expect(scheduledCancelLine(null, NOW, "America/New_York")).toBeNull();
    expect(scheduledCancelLine(inspection({ cancelScheduled: true, cancelAt: null }), NOW, "America/New_York")).toBeNull();
  });

  it("shows the line in the status card and offers no second cancel", () => {
    const read = inspection({ cancelAtPeriodEnd: true, cancelAt: OFF_ON, cancelScheduled: true, nextChargeAt: null });
    const line = scheduledCancelLine(read, NOW, "America/New_York");
    const html = render(record(false), read, { cancelScheduledLine: line });
    expect(html).toContain(`<p class="np-body cancel-scheduled" id="cancel">${line}</p>`);
    expect(html).not.toContain("Cancel subscription");
    expect(html).not.toContain(CANCEL_LINE);
    // The plan is still active until the period ends.
    expect(html).toContain(ACCOUNT_STATE_COPY.active);
  });

  it("without a scheduled cancel the button and its period-end line render", () => {
    const html = render(record(false), inspection());
    expect(html).toContain("Cancel subscription");
    expect(html).toContain(CANCEL_LINE);
    expect(CANCEL_LINE).not.toMatch(/Immediate|moment you confirm/);
  });

  it("a pending charges refusal gets its own plain line", () => {
    const html = render(record(false), inspection(), { query: { error: "cancel_pending_charges" } });
    expect(html).toContain(CANCEL_PENDING_CHARGES_LINE.replace(/'/g, "'"));
  });
});

describe("the store add-on on a running plan (ADR-0060)", () => {
  const section = 'id="shop-addon"';

  it("draws nothing when the page passes no control, as with SHOP_ENABLED off", () => {
    expect(render(record(false), inspection())).not.toContain(section);
  });

  it("offers an unticked, required box to add it, and a button to remove it", () => {
    const add = render(record(false), inspection(), { shopAddonOn: false });
    expect(add).toContain(section);
    const box = add.match(/<input[^>]*name="shop_addon"[^>]*>/)?.[0] ?? "";
    expect(box).toContain('type="checkbox"');
    expect(box).toContain('required=""');
    expect(box).not.toContain("checked");
    expect(add).toContain('value="add"');
    const remove = render(record(false), inspection(), { shopAddonOn: true });
    expect(remove).toContain('value="remove"');
    expect(remove).not.toContain('type="checkbox"');
  });
});
