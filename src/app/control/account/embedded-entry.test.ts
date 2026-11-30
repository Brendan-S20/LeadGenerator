import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TIERS } from "@/lib/providers/billing";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { accountModel } from "./model";
import { AccountView } from "./view";
import { UPDATE_CARD_LINE } from "@/app/_lib/accounts/copy";
import { PLAN_CHANGE_DONE_LINE } from "@/app/_lib/billing/plan-change-copy";

/**
 * The embedded billing entry links render only from the server's boolean.
 * Omitted or false, the account page output is byte for byte what it was.
 */
const NOW = new Date("2026-09-27T15:00:00.000Z");
const noop = async () => undefined;

function record(state: SubscriptionRecord["state"]): SubscriptionRecord {
  return {
    ...emptySubscription("vandenberg-roofing"),
    state,
    ownerEmail: "owner@vandenberg.example",
    tier: state === "active" ? "growth" : null,
    startedAt: "2026-09-01T12:00:00.000Z",
    currentPeriodEnd: "2026-10-01T12:00:00.000Z",
    live: false,
  } as SubscriptionRecord;
}

function render(state: SubscriptionRecord["state"], extra: Record<string, unknown>): string {
  const subscription = record(state);
  const model = accountModel(subscription, null, NOW);
  return renderToStaticMarkup(
    createElement(AccountView, {
      businessName: "Vandenberg Roofing",
      email: "owner@vandenberg.example",
      subscription,
      previewLink: "https://vandenberg-roofing.customerready.app/?k=token",
      renewal: model.renewal,
      receiptRows: model.receiptRows,
      statusView: { state: model.displayState, line: model.line, canceledSiteLine: null, exportProfile: null, exportSite: null },
      cancelScheduledLine: null,
      query: {},
      cancelAction: noop,
      chooseTierAction: noop,
      updateCardAction: noop,
      ...extra,
    }),
  );
}

const STATES = ["claimed", "active", "past_due", "canceled"] as const;

describe("embedded billing entry links on the account page", () => {
  for (const state of STATES) {
    it(`${state}: flag omitted and flag false render identical output with no billing link`, () => {
      const omitted = render(state, {});
      expect(render(state, { embeddedBilling: false, embeddedPayTiers: TIERS })).toBe(omitted);
      expect(omitted).not.toContain("/account/billing");
      expect(omitted).not.toContain('id="embedded-billing"');
    });
  }

  it("flag true adds the new section and drops only the old cancel section (cancel moves to the billing page)", () => {
    const off = render("active", {});
    const on = render("active", { embeddedBilling: true });
    expect(on).toContain('href="/account/billing"');
    const stripped = on.replace(/<section class="plan-switch" id="embedded-billing">.*?<\/section>/s, "");
    expect(stripped).not.toContain('id="cancel"');
    // React appends its form replay script only when a server action form is present (the old cancel form).
    expect(stripped).toBe(off.replace(/<script>addEventListener\("submit".*?<\/script>/s, "").replace(/<section class="cancel" id="cancel">.*?<\/section>/s, ""));
  });

  it("claimed with the flag on: a pay link per plan, no billing link yet", () => {
    const html = render("claimed", { embeddedBilling: true, embeddedPayTiers: TIERS });
    for (const t of TIERS) expect(html).toContain(`href="/account/billing/pay?tier=${t.id}"`);
    expect(html).not.toContain('href="/account/billing"');
  });

  it("the new section never names the card processor", () => {
    const html = render("active", { embeddedBilling: true });
    const section = /<section class="plan-switch" id="embedded-billing">.*?<\/section>/s.exec(html)?.[0] ?? "";
    expect(section).not.toMatch(/stripe/i);
  });

  it("flag true hides the old plan change section, even when targets are passed", () => {
    const targets = TIERS.filter((t) => t.id !== "growth");
    expect(render("active", { planTargets: targets })).toContain('id="change-plan"');
    const on = render("active", { embeddedBilling: true, planTargets: targets });
    expect(on).not.toContain('id="change-plan"');
    expect(on).not.toContain("/account/plan");
  });

  it("flag true drops the old plan change done line, which names the card processor", () => {
    const off = render("active", { query: { plan: "changed" } });
    expect(off).toContain(PLAN_CHANGE_DONE_LINE);
    const on = render("active", { embeddedBilling: true, query: { plan: "changed" } });
    expect(on).not.toContain(PLAN_CHANGE_DONE_LINE);
    expect(on).not.toMatch(/stripe/i);
  });

  it("past due with the flag on: nothing on the whole page names the card processor, and the old card block is gone", () => {
    const off = render("past_due", {});
    expect(off).toContain('id="update-card"');
    expect(off).toContain(UPDATE_CARD_LINE);
    const on = render("past_due", { embeddedBilling: true, embeddedPayTiers: TIERS });
    expect(on).not.toContain('id="update-card"');
    expect(on).not.toContain(UPDATE_CARD_LINE);
    expect(on).not.toMatch(/stripe/i);
    expect(on).toContain('href="/account/billing"');
  });

  it("no state with the flag on names the card processor anywhere on the page", () => {
    for (const state of STATES) expect(render(state, { embeddedBilling: true, embeddedPayTiers: TIERS })).not.toMatch(/stripe/i);
  });
});
