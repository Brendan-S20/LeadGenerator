import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { tierById, TIERS, type PlanChangePreview } from "@/lib/providers/billing";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import {
  PLAN_CHANGE_DOWNGRADE_LINE,
  PLAN_CHANGE_EXPIRED_LINE,
  PLAN_CHANGE_FAILED_LINE,
  PLAN_CHANGE_PAYMENT_FAILED_LINE,
  PLAN_CHANGE_RULE_LINE,
  PLAN_CHANGE_UNAVAILABLE_LINE,
  planChangeAlreadyLine,
} from "@/app/_lib/billing/plan-change-copy";
import { TierLadder } from "@/app/control/_components/tier-ladder";
import { AccountView } from "./view";
import { PlanChangeView } from "./plan/view";

/**
 * Issue #62 on the page: the account page's plan buttons follow the sale
 * gate, an active plan lists where it may move, and the confirm page states
 * the price, today's charge or the credit, and the rule before its one
 * button, which renders only with a preview in hand.
 */

const noop = async () => {};
const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

function preview(over: Partial<PlanChangePreview> = {}): PlanChangePreview {
  return {
    sessionId: "cs_test_a1",
    fromTier: "foundation",
    toTier: "growth",
    direction: "upgrade",
    chargeNowCents: 7_500,
    creditCents: 0,
    currency: "usd",
    prorationDate: new Date("2026-10-27T12:00:00.000Z"),
    test: true,
    ...over,
  };
}

describe("the ladder's buttons follow the sale gate", () => {
  it("available_only (live, or a test key without the flag): only an available tier has a form; issue #625: Growth and Command show a disabled not-for-sale button", () => {
    const html = renderToStaticMarkup(createElement(TierLadder, { onAction: noop, sale: "available_only" }));
    expect(html.match(/name="tier"/g)).toHaveLength(TIERS.filter((t) => t.available).length);
    for (const tier of TIERS.filter((t) => t.available)) expect(html).toContain(`value="${tier.id}"`);
    for (const tier of TIERS.filter((t) => !t.available)) expect(html).not.toContain(`value="${tier.id}"`);
    expect(html.match(/class="[^"]*tier-unavailable/g) ?? []).toHaveLength(TIERS.filter((t) => !t.available).length);
    expect(html).not.toMatch(/coming soon/i);
  });

  it("every_tier on /account: all three can be chosen, and an available tier never says Test mode", () => {
    const html = renderToStaticMarkup(createElement(TierLadder, { onAction: noop, sale: "every_tier" }));
    for (const tier of TIERS) expect(html).toContain(`value="${tier.id}"`);
    expect(html.match(/>Test mode</g) ?? []).toHaveLength(TIERS.filter((t) => !t.available).length);
  });

  it("the landing (no action) never changes, whatever the sale", () => {
    const html = renderToStaticMarkup(createElement(TierLadder, { anchorTo: "#get-started", sale: "every_tier" }));
    expect(html).not.toContain("Test mode");
    expect(html).not.toContain('name="tier"');
  });
});

function active(over: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return { ...emptySubscription("vandenberg-roofing"), state: "active", tier: "foundation", activeSessionId: "cs_test_a1", live: false, ...over };
}

function account(subscription: SubscriptionRecord, extra: Record<string, unknown> = {}): string {
  return decode(
    renderToStaticMarkup(
      createElement(AccountView, {
        businessName: "Vandenberg Roofing",
        email: "owner@vandenberg.example",
        subscription,
        previewLink: null,
        renewal: null,
        receiptRows: [],
        statusView: { state: "active", line: null, canceledSiteLine: null, exportProfile: null, exportSite: null },
        query: {},
        cancelAction: noop,
        chooseTierAction: noop,
        updateCardAction: noop,
        ...extra,
      }),
    ),
  );
}

describe("/account: Change your plan", () => {
  it("lists each target with its price and links to its confirm page", () => {
    const html = account(active(), { planTargets: [tierById("growth"), tierById("command")] });
    expect(html).toContain("Change your plan");
    expect(html).toContain('href="/account/plan?tier=growth"');
    expect(html).toContain("Switch to Growth, $299/mo");
    expect(html).toContain("Switch to Command, $549/mo");
  });

  it("renders nothing with no target, or once a cancel is scheduled", () => {
    expect(account(active(), { planTargets: [] })).not.toContain("Change your plan");
    expect(account(active(), { planTargets: [tierById("growth")], cancelScheduledLine: "Your site comes down on Nov 1." })).not.toContain("Change your plan");
  });

  it("states the outcome lines", () => {
    expect(account(active(), { query: { plan: "changed" } })).toContain("Your plan change went through.");
    expect(account(active(), { query: { error: "plan_change_failed" } })).toContain(PLAN_CHANGE_FAILED_LINE);
    expect(account(active(), { query: { error: "plan_payment_failed" } })).toContain(PLAN_CHANGE_PAYMENT_FAILED_LINE);
  });
});

describe("/account/plan: the confirm page", () => {
  const render = (props: Parameters<typeof PlanChangeView>[0]) => decode(renderToStaticMarkup(createElement(PlanChangeView, props)));

  it("an upgrade: the new price, today's charge, the rule, the TEST marker, then the button with the preview's proration date", () => {
    const html = render({ from: tierById("foundation"), to: tierById("growth"), preview: preview(), action: noop });
    expect(html).toContain("Move from Foundation to Growth");
    expect(html).toContain("Growth is $299 a month, month to month.");
    expect(html).toContain("Today we charge $75.00 to your card on file for the rest of this billing month on Growth.");
    expect(html).toContain(PLAN_CHANGE_RULE_LINE);
    expect(html).toContain("TEST");
    expect(html).toContain('name="prorationDate" value="2026-10-27T12:00:00.000Z"');
    expect(html).toContain("Change to Growth");
    expect(html.indexOf(PLAN_CHANGE_RULE_LINE)).toBeLessThan(html.indexOf("Change to Growth"));
    expect(html).not.toContain(PLAN_CHANGE_DOWNGRADE_LINE);
  });

  it("a downgrade: the credit and the line that nothing on the site is deleted", () => {
    const html = render({
      from: tierById("command"),
      to: tierById("foundation"),
      preview: preview({ fromTier: "command", toTier: "foundation", direction: "downgrade", chargeNowCents: 0, creditCents: 26_000, test: false }),
      action: noop,
    });
    expect(html).toContain("$260.00 for the unused part of this month becomes a credit on your account. It is used on your next bills until it runs out.");
    expect(html).not.toContain("comes off your next bill");
    expect(html).toContain(PLAN_CHANGE_DOWNGRADE_LINE);
    expect(html).not.toContain("TEST");
  });

  it("an expired preview: the expired line above a fresh preview and its button", () => {
    const html = render({ from: tierById("foundation"), to: tierById("growth"), preview: preview(), action: noop, expired: true });
    expect(html).toContain(PLAN_CHANGE_EXPIRED_LINE);
    expect(html.indexOf(PLAN_CHANGE_EXPIRED_LINE)).toBeLessThan(html.indexOf("Change to Growth"));
    expect(render({ from: tierById("foundation"), to: tierById("growth"), preview: preview(), action: noop })).not.toContain(PLAN_CHANGE_EXPIRED_LINE);
  });

  it("no preview (refused or failed): the unavailable line and no button", () => {
    const html = render({ from: tierById("foundation"), to: tierById("growth"), preview: null, action: noop });
    expect(html).toContain(PLAN_CHANGE_UNAVAILABLE_LINE);
    expect(html).not.toContain("<form");
  });

  it("issue #597: the plan already held says so, with no button and no unpaid-bill or cancel line", () => {
    const html = render({ from: tierById("foundation"), to: null, preview: null, action: noop, current: true });
    expect(html).toContain("You are already on Foundation. Nothing changed.");
    expect(html).toContain(planChangeAlreadyLine(tierById("foundation")));
    expect(html).not.toContain(PLAN_CHANGE_UNAVAILABLE_LINE);
    expect(html).not.toMatch(/unpaid bill|scheduled cancel/);
    expect(html).not.toContain("<form");
    expect(html).toContain('href="/account"');
  });

  it("issue #597: any other refusal keeps the unavailable line", () => {
    const html = render({ from: tierById("foundation"), to: null, preview: null, action: noop });
    expect(html).toContain(PLAN_CHANGE_UNAVAILABLE_LINE);
  });
});
