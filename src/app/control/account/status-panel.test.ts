import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { CHANGE_REQUEST_ALLOWANCE } from "@/app/_lib/change-requests/allowance";
import type { OwnerDomainView } from "@/app/_lib/domains/owner";
import type { TenantDomainRow, TenantDomainStatus } from "@/lib/providers/db";
import { pastDueRetryLine } from "@/app/_lib/accounts/copy";
import { PAYMENT_CONFIRMING_LINE } from "./confirming";
import {
  COMING_SOON,
  CONFIRMING_PLAN_DETAIL,
  NOTHING_TO_DO,
  PANEL_ANCHORS,
  PAYMENT_CONFIRMING,
  PAYMENT_RECEIVED,
  SITE_PRIVATE,
  statusPanel,
  TEST_MODE_DETAIL,
  type NextStepKey,
  type StatusPanel,
  type StatusPanelInput,
  type StatusRowKey,
} from "./status-panel";
import { StatusPanelSection } from "./status-panel-view";
import { AccountView } from "./view";

/**
 * The "Your site" panel, every row in every state and the next step's order.
 * Inputs are the reads `page.tsx` already makes, built by hand here.
 */

const SLUG = "vandenberg-roofing";
const FOUNDATION = tierById("foundation");
const GROWTH = tierById("growth");

function sub(over: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return { ...emptySubscription(SLUG), ownerEmail: "owner@vandenberg.example", ...over };
}

const claimed = sub({ state: "claimed", claimedAt: "2026-10-01T12:00:00.000Z" });
const activeTest = sub({ state: "active", tier: "foundation", live: false, publishedAt: "2026-10-02T12:00:00.000Z" });
const activeLive = sub({ state: "active", tier: "foundation", live: true, publishedAt: "2026-10-02T12:00:00.000Z" });
const activeNoFlag = sub({ state: "active", tier: "foundation", live: null, publishedAt: "2026-10-02T12:00:00.000Z" });
const pastDue = sub({ state: "past_due", tier: "growth", live: false, publishedAt: "2026-10-02T12:00:00.000Z" });
const canceled = sub({ state: "canceled", tier: "foundation", live: false, publishedAt: "2026-10-02T12:00:00.000Z", canceledAt: "2026-10-10T12:00:00.000Z" });

/** "verified" is fully live by default: cert issued and the resolver serving this tenant. */
function domainRow(
  status: TenantDomainStatus,
  domain = "vandenbergroofing.com",
  opts: { ssl?: TenantDomainRow["ssl"]; serving?: boolean } = {},
): OwnerDomainView {
  const verified = status === "verified";
  return {
    kind: "connected",
    row: {
      slug: SLUG,
      domain,
      status,
      records: [],
      lastCheckedAt: null,
      verifiedAt: verified ? "2026-10-03T12:00:00.000Z" : null,
      createdAt: "2026-10-03T12:00:00.000Z",
      ssl: opts.ssl !== undefined ? opts.ssl : verified ? "issued" : "pending",
    },
    serving: opts.serving ?? verified,
  };
}

function change(used: number, tier: "foundation" | "growth" = "foundation"): StatusPanelInput["change"] {
  return { allowance: CHANGE_REQUEST_ALLOWANCE[tier], used };
}

function input(over: Partial<StatusPanelInput> = {}): StatusPanelInput {
  return {
    subscription: activeTest,
    displayState: "active",
    stateLine: null,
    facts: "off",
    saleHeld: false,
    checkoutLive: false,
    domain: { kind: "not_yet", reason: "not_live" },
    quoteFormLive: false,
    change: change(0),
    paymentConfirming: false,
    ...over,
  };
}

function rowOf(panel: StatusPanel, key: StatusRowKey) {
  return panel.rows.find((r) => r.key === key);
}

describe("statusPanel rows", () => {
  const RETRY = pastDueRetryLine("Oct 20");
  const cases: Array<{ name: string; in: StatusPanelInput; key: StatusRowKey; value: string | undefined; detail?: string | null }> = [
    // Plan
    { name: "plan, claimed, test checkout", in: input({ subscription: claimed, displayState: "claimed", change: null }), key: "plan", value: "No plan yet", detail: TEST_MODE_DETAIL },
    { name: "plan, claimed, live checkout", in: input({ subscription: claimed, displayState: "claimed", checkoutLive: true, change: null }), key: "plan", value: "No plan yet", detail: null },
    { name: "plan, claimed, plans held", in: input({ subscription: claimed, displayState: "claimed", saleHeld: true, change: null }), key: "plan", value: "No plan yet", detail: null },
    { name: "plan, not claimed", in: input({ subscription: sub(), displayState: "none", change: null }), key: "plan", value: "No plan yet", detail: null },
    { name: "plan, canceled, test checkout", in: input({ subscription: canceled, displayState: "canceled", change: null }), key: "plan", value: "No plan", detail: TEST_MODE_DETAIL },
    { name: "plan, canceled, live checkout", in: input({ subscription: canceled, displayState: "canceled", checkoutLive: true, change: null }), key: "plan", value: "No plan", detail: null },
    { name: "plan, active test mode", in: input(), key: "plan", value: `Foundation, $${FOUNDATION.priceUsd} a month`, detail: TEST_MODE_DETAIL },
    { name: "plan, active test record wins over the checkout gate", in: input({ checkoutLive: true }), key: "plan", value: `Foundation, $${FOUNDATION.priceUsd} a month`, detail: TEST_MODE_DETAIL },
    { name: "plan, active live mode", in: input({ subscription: activeLive }), key: "plan", value: `Foundation, $${FOUNDATION.priceUsd} a month`, detail: null },
    { name: "plan, no mode flag says neither", in: input({ subscription: activeNoFlag }), key: "plan", value: `Foundation, $${FOUNDATION.priceUsd} a month`, detail: null },
    { name: "plan, past due", in: input({ subscription: pastDue, displayState: "past_due" }), key: "plan", value: `Growth, $${GROWTH.priceUsd} a month`, detail: TEST_MODE_DETAIL },
    { name: "plan, active with no tier", in: input({ subscription: { ...activeTest, tier: null } }), key: "plan", value: "No plan yet", detail: null },
    // Payment
    { name: "payment, none", in: input({ subscription: sub(), displayState: "none", change: null }), key: "payment", value: "None" },
    { name: "payment, claimed", in: input({ subscription: claimed, displayState: "claimed", change: null }), key: "payment", value: "None" },
    { name: "payment, active", in: input(), key: "payment", value: "Active", detail: null },
    { name: "payment, paused", in: input({ displayState: "paused" }), key: "payment", value: "Paused" },
    { name: "payment, read failed", in: input({ displayState: "unknown" }), key: "payment", value: "Can't check right now" },
    { name: "payment, past due with retry line", in: input({ subscription: pastDue, displayState: "past_due", stateLine: RETRY }), key: "payment", value: "Past due", detail: RETRY },
    { name: "payment, past due without a line", in: input({ subscription: pastDue, displayState: "past_due", stateLine: null }), key: "payment", value: "Past due", detail: null },
    { name: "payment, canceled", in: input({ subscription: canceled, displayState: "canceled", change: null }), key: "payment", value: "Canceled" },
    // Payment received, webhook not landed yet
    { name: "plan, claimed, confirming", in: input({ subscription: claimed, displayState: "claimed", change: null, paymentConfirming: true }), key: "plan", value: PAYMENT_RECEIVED, detail: CONFIRMING_PLAN_DETAIL },
    { name: "plan, claimed, confirming, live checkout", in: input({ subscription: claimed, displayState: "claimed", checkoutLive: true, change: null, paymentConfirming: true }), key: "plan", value: PAYMENT_RECEIVED, detail: CONFIRMING_PLAN_DETAIL },
    { name: "plan, canceled, confirming", in: input({ subscription: canceled, displayState: "canceled", change: null, paymentConfirming: true }), key: "plan", value: PAYMENT_RECEIVED, detail: CONFIRMING_PLAN_DETAIL },
    { name: "payment, claimed, confirming", in: input({ subscription: claimed, displayState: "claimed", change: null, paymentConfirming: true }), key: "payment", value: PAYMENT_CONFIRMING, detail: null },
    { name: "payment, canceled, confirming", in: input({ subscription: canceled, displayState: "canceled", change: null, paymentConfirming: true }), key: "payment", value: PAYMENT_CONFIRMING, detail: null },
    { name: "plan, active ignores a stray confirming flag", in: input({ paymentConfirming: true }), key: "plan", value: `Foundation, $${FOUNDATION.priceUsd} a month`, detail: TEST_MODE_DETAIL },
    { name: "payment, active ignores a stray confirming flag", in: input({ paymentConfirming: true }), key: "payment", value: "Active" },
    { name: "payment, past due ignores a stray confirming flag", in: input({ subscription: pastDue, displayState: "past_due", paymentConfirming: true }), key: "payment", value: "Past due" },
    // Site
    { name: "site, claimed", in: input({ subscription: claimed, displayState: "claimed", change: null }), key: "site", value: SITE_PRIVATE },
    { name: "site, active, domains not open", in: input(), key: "site", value: SITE_PRIVATE },
    { name: "site, files mode", in: input({ domain: { kind: "unsupported" } }), key: "site", value: SITE_PRIVATE },
    { name: "site, no domain", in: input({ subscription: activeLive, domain: { kind: "none" } }), key: "site", value: SITE_PRIVATE },
    { name: "site, domain pending", in: input({ subscription: activeLive, domain: domainRow("pending") }), key: "site", value: SITE_PRIVATE },
    { name: "site, domain misconfigured", in: input({ subscription: activeLive, domain: domainRow("misconfigured") }), key: "site", value: SITE_PRIVATE },
    { name: "site, domain verified", in: input({ subscription: activeLive, domain: domainRow("verified") }), key: "site", value: "Public at vandenbergroofing.com" },
    { name: "site, verified but SSL pending", in: input({ subscription: activeLive, domain: domainRow("verified", undefined, { ssl: "pending" }) }), key: "site", value: SITE_PRIVATE },
    { name: "site, SSL issued but not served", in: input({ subscription: activeLive, domain: domainRow("verified", undefined, { serving: false }) }), key: "site", value: SITE_PRIVATE },
    // Your domain
    { name: "domain, not yet", in: input(), key: "domain", value: COMING_SOON },
    { name: "domain, unsupported", in: input({ domain: { kind: "unsupported" } }), key: "domain", value: COMING_SOON },
    { name: "domain, none", in: input({ domain: { kind: "none" } }), key: "domain", value: "Not connected" },
    { name: "domain, pending", in: input({ domain: domainRow("pending") }), key: "domain", value: "Waiting on DNS" },
    { name: "domain, verifying", in: input({ domain: domainRow("verifying") }), key: "domain", value: "Waiting on DNS" },
    { name: "domain, misconfigured", in: input({ domain: domainRow("misconfigured") }), key: "domain", value: "Needs a fix" },
    { name: "domain, verified", in: input({ domain: domainRow("verified") }), key: "domain", value: "Connected" },
    { name: "domain, SSL pending", in: input({ domain: domainRow("verified", undefined, { ssl: "pending" }) }), key: "domain", value: "SSL pending" },
    { name: "domain, row from before 0033", in: input({ domain: domainRow("verified", undefined, { ssl: null }) }), key: "domain", value: "SSL pending" },
    { name: "domain, SSL failed", in: input({ domain: domainRow("verified", undefined, { ssl: "failed" }) }), key: "domain", value: "Needs a fix" },
    { name: "domain, SSL issued, not served", in: input({ domain: domainRow("verified", undefined, { serving: false }) }), key: "domain", value: "Checking" },
    // Quote form
    { name: "quote form, inert on a verified domain", in: input({ subscription: activeLive, domain: domainRow("verified") }), key: "quote_form", value: COMING_SOON },
    { name: "quote form, inert on a claimed site", in: input({ subscription: claimed, displayState: "claimed", change: null }), key: "quote_form", value: COMING_SOON },
    { name: "quote form, eligibility says live", in: input({ subscription: activeLive, domain: domainRow("verified"), quoteFormLive: true }), key: "quote_form", value: "On" },
    // Changes left
    { name: "changes, none used", in: input({ change: change(0) }), key: "changes", value: "1 of 1" },
    { name: "changes, all used", in: input({ change: change(1) }), key: "changes", value: "0 of 1" },
    { name: "changes, over the limit never goes negative", in: input({ change: change(3) }), key: "changes", value: "0 of 1" },
    { name: "changes, monthly tier", in: input({ change: change(1, "growth") }), key: "changes", value: "1 of 2" },
    { name: "changes, no view", in: input({ change: null }), key: "changes", value: undefined },
  ];

  it.each(cases)("$name", (c) => {
    const found = rowOf(statusPanel(c.in), c.key);
    expect(found?.value).toBe(c.value);
    if (c.detail !== undefined) expect(found?.detail).toBe(c.detail);
  });

  it("labels the change row by the allowance period", () => {
    expect(rowOf(statusPanel(input({ change: change(0) })), "changes")?.label).toBe("Changes left this quarter");
    expect(rowOf(statusPanel(input({ change: change(0, "growth") })), "changes")?.label).toBe("Changes left this month");
  });

  it("keeps the row order fixed", () => {
    expect(statusPanel(input()).rows.map((r) => r.key)).toEqual(["plan", "payment", "site", "domain", "quote_form", "changes"]);
  });

  it("says Private link only and Coming soon for every state a tenant can be in today", () => {
    // Today every tenant request is a preview, so the eligibility check is inert, and domains need a live-mode plan, so none connects.
    for (const s of [sub(), claimed, activeTest, activeNoFlag, pastDue, canceled]) {
      const panel = statusPanel(input({ subscription: s, displayState: s.state, domain: { kind: "not_yet", reason: "not_live" }, quoteFormLive: false }));
      expect(rowOf(panel, "site")?.value).toBe(SITE_PRIVATE);
      expect(rowOf(panel, "domain")?.value).toBe(COMING_SOON);
      expect(rowOf(panel, "quote_form")?.value).toBe(COMING_SOON);
    }
  });
});

describe("statusPanel next step", () => {
  const cases: Array<{ name: string; in: StatusPanelInput; key: NextStepKey; href: string | null }> = [
    { name: "claimed, facts to confirm", in: input({ subscription: claimed, displayState: "claimed", facts: "needs_confirmation", change: null }), key: "confirm_facts", href: PANEL_ANCHORS.facts },
    { name: "claimed, fact report open", in: input({ subscription: claimed, displayState: "claimed", facts: "held", change: null }), key: "fact_report", href: PANEL_ANCHORS.facts },
    { name: "claimed, facts cannot be shown", in: input({ subscription: claimed, displayState: "claimed", facts: "unavailable", change: null }), key: "none", href: null },
    { name: "claimed, facts confirmed", in: input({ subscription: claimed, displayState: "claimed", facts: "confirmed", change: null }), key: "choose_plan", href: PANEL_ANCHORS.plans },
    { name: "claimed, confirm step off", in: input({ subscription: claimed, displayState: "claimed", facts: "off", change: null }), key: "choose_plan", href: PANEL_ANCHORS.plans },
    { name: "claimed, plans held", in: input({ subscription: claimed, displayState: "claimed", saleHeld: true, change: null }), key: "none", href: null },
    { name: "claimed, plans held wins over facts", in: input({ subscription: claimed, displayState: "claimed", saleHeld: true, facts: "needs_confirmation", change: null }), key: "none", href: null },
    { name: "canceled, choose a plan again", in: input({ subscription: canceled, displayState: "canceled", change: null }), key: "choose_plan", href: PANEL_ANCHORS.plans },
    { name: "canceled, facts to confirm", in: input({ subscription: canceled, displayState: "canceled", facts: "needs_confirmation", change: null }), key: "confirm_facts", href: PANEL_ANCHORS.facts },
    { name: "past due", in: input({ subscription: pastDue, displayState: "past_due" }), key: "update_card", href: PANEL_ANCHORS.updateCard },
    { name: "active, domain can be connected", in: input({ subscription: activeLive, domain: { kind: "none" } }), key: "connect_domain", href: PANEL_ANCHORS.domain },
    { name: "active, domain waiting on DNS", in: input({ subscription: activeLive, domain: domainRow("verifying") }), key: "finish_domain", href: PANEL_ANCHORS.domain },
    { name: "active, domain needs a fix", in: input({ subscription: activeLive, domain: domainRow("misconfigured") }), key: "finish_domain", href: PANEL_ANCHORS.domain },
    { name: "active, domain connected, changes left", in: input({ subscription: activeLive, domain: domainRow("verified") }), key: "change_request", href: PANEL_ANCHORS.changes },
    { name: "active, domain SSL pending", in: input({ subscription: activeLive, domain: domainRow("verified", undefined, { ssl: "pending" }) }), key: "finish_domain", href: PANEL_ANCHORS.domain },
    { name: "active, domains not open, changes left", in: input(), key: "change_request", href: PANEL_ANCHORS.changes },
    { name: "active, files mode, changes left", in: input({ domain: { kind: "unsupported" } }), key: "change_request", href: PANEL_ANCHORS.changes },
    // Issue #251: paused or held, nothing is invited (no change request, no domain, no publish).
    { name: "paused, changes left", in: input({ displayState: "paused" }), key: "none", href: null },
    { name: "paused, no domain yet", in: input({ displayState: "paused", domain: { kind: "none" } }), key: "none", href: null },
    { name: "paused, review would be open", in: input({ displayState: "paused", reviewNeeded: true }), key: "none", href: null },
    { name: "held, changes left", in: input({ publishHeld: true }), key: "none", href: null },
    { name: "held, no domain yet", in: input({ publishHeld: true, domain: { kind: "none" } }), key: "none", href: null },
    { name: "paused still asks to confirm facts an operator updated", in: input({ displayState: "paused", facts: "needs_confirmation" }), key: "confirm_facts", href: PANEL_ANCHORS.facts },
    { name: "active, no changes left", in: input({ change: change(1) }), key: "none", href: null },
    { name: "active, no change view", in: input({ change: null }), key: "none", href: null },
    { name: "not claimed", in: input({ subscription: sub(), displayState: "none", change: null }), key: "none", href: null },
    { name: "claimed, confirming", in: input({ subscription: claimed, displayState: "claimed", facts: "confirmed", change: null, paymentConfirming: true }), key: "none", href: null },
    { name: "claimed, confirming wins over facts", in: input({ subscription: claimed, displayState: "claimed", facts: "needs_confirmation", change: null, paymentConfirming: true }), key: "none", href: null },
    { name: "canceled, confirming", in: input({ subscription: canceled, displayState: "canceled", change: null, paymentConfirming: true }), key: "none", href: null },
    { name: "past due ignores a stray confirming flag", in: input({ subscription: pastDue, displayState: "past_due", paymentConfirming: true }), key: "update_card", href: PANEL_ANCHORS.updateCard },
  ];

  it.each(cases)("$name", (c) => {
    const next = statusPanel(c.in).next;
    expect(next.key).toBe(c.key);
    expect(next.href).toBe(c.href);
    if (c.key === "none") expect(next.label).toBe(NOTHING_TO_DO);
  });

  it("never offers Choose a plan while plans are held or a payment is confirming, in any facts state", () => {
    const factsKinds = ["off", "needs_confirmation", "held", "confirmed", "unavailable"] as const;
    for (const s of [claimed, canceled]) {
      for (const facts of factsKinds) {
        for (const [saleHeld, paymentConfirming] of [[true, false], [false, true], [true, true]] as const) {
          for (const checkoutLive of [false, true]) {
            const panel = statusPanel(input({ subscription: s, displayState: s.state, facts, saleHeld, paymentConfirming, checkoutLive, change: null }));
            expect(panel.next.key).not.toBe("choose_plan");
            expect(panel.next.href).not.toBe(PANEL_ANCHORS.plans);
          }
        }
      }
    }
  });
});

describe("StatusPanelSection", () => {
  const render = (panel: StatusPanel) => renderToStaticMarkup(createElement(StatusPanelSection, { panel }));

  it("renders every row as a label and a value, and the next step as a link", () => {
    const html = render(statusPanel(input()));
    expect(html).toContain("Your site");
    expect(html).toContain("<dt>Plan</dt>");
    expect(html).toContain(`Foundation, $${FOUNDATION.priceUsd} a month`);
    expect(html).toContain(TEST_MODE_DETAIL);
    expect(html).toContain("<dt>Quote form</dt><dd>Coming soon</dd>");
    expect(html).toContain(`href="${PANEL_ANCHORS.changes}"`);
    expect(html).toContain("Send a change request");
  });

  it("renders nothing to do as text, with no link", () => {
    const html = render(statusPanel(input({ change: change(1) })));
    expect(html).toContain(NOTHING_TO_DO);
    expect(html).not.toContain("<a ");
  });

  it("renders above the status card and every other section of the account page", () => {
    const noop = () => undefined;
    const html = renderToStaticMarkup(
      createElement(AccountView, {
        businessName: "Vandenberg Roofing",
        email: "owner@vandenberg.example",
        subscription: pastDue,
        previewLink: null,
        renewal: null,
        receiptRows: [],
        statusView: { state: "past_due", line: null, canceledSiteLine: null, exportProfile: null, exportSite: null },
        query: {},
        cancelAction: noop,
        chooseTierAction: noop,
        updateCardAction: noop,
        statusPanel: createElement(StatusPanelSection, { panel: statusPanel(input({ subscription: pastDue, displayState: "past_due" })) }),
      }),
    );
    const panelAt = html.indexOf('class="site-panel');
    expect(panelAt).toBeGreaterThan(-1);
    expect(panelAt).toBeLessThan(html.indexOf('class="status np-card"'));
    // The next step's anchor is a real id on the page it links within.
    expect(html).toContain(`href="${PANEL_ANCHORS.updateCard}"`);
    expect(html).toContain(`id="${PANEL_ANCHORS.updateCard.slice(1)}"`);
  });

  it("on the account page while the payment is confirming, says Payment received and offers no plan", () => {
    const noop = () => undefined;
    const panel = statusPanel(input({ subscription: claimed, displayState: "claimed", facts: "confirmed", change: null, paymentConfirming: true }));
    const html = renderToStaticMarkup(
      createElement(AccountView, {
        businessName: "Vandenberg Roofing",
        email: "owner@vandenberg.example",
        subscription: claimed,
        previewLink: null,
        renewal: null,
        receiptRows: [],
        statusView: { state: "claimed", line: PAYMENT_CONFIRMING_LINE, canceledSiteLine: null, exportProfile: null, exportSite: null },
        query: {},
        cancelAction: noop,
        chooseTierAction: noop,
        updateCardAction: noop,
        paymentConfirming: true,
        statusPanel: createElement(StatusPanelSection, { panel }),
      }),
    );
    const panelHtml = html.slice(html.indexOf('class="site-panel'), html.indexOf('class="status np-card"'));
    expect(panelHtml).toContain(PAYMENT_RECEIVED);
    expect(panelHtml).toContain(CONFIRMING_PLAN_DETAIL);
    expect(panelHtml).toContain(`<dt>Payment</dt><dd>${PAYMENT_CONFIRMING}`);
    expect(panelHtml).toContain(NOTHING_TO_DO);
    expect(html).toContain(PAYMENT_CONFIRMING_LINE);
    expect(html).not.toContain("No plan yet");
    expect(html).not.toContain("Choose a plan");
    expect(html).not.toContain(`href="${PANEL_ANCHORS.plans}"`);
    expect(html).not.toContain('name="tier"');
  });

  it("uses no em dash anywhere", () => {
    const html = render(statusPanel(input({ subscription: pastDue, displayState: "past_due", stateLine: pastDueRetryLine("Oct 20") })));
    expect(html).not.toContain(String.fromCharCode(0x2014));
  });
});
