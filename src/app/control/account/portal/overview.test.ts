import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { OWNER_SITE_LABEL } from "@/app/_lib/status/model";
import { portalFixtureOverview } from "./portal-fixture";
import { OverviewSection } from "./portal-view";
import { NOTHING_WAITING, NO_OPEN_REQUESTS } from "./overview";

/**
 * Issue #172, "Overview answers": each question asked of a TEST subscriber
 * with items pending and of one with nothing pending.
 */

function html(kind: "pending" | "clear"): string {
  return renderToStaticMarkup(createElement(OverviewSection, { overview: portalFixtureOverview(kind), nextStep: { label: "Send a change request", href: "/account?tab=requests" } }));
}

describe("Overview, a subscriber with items pending", () => {
  const o = portalFixtureOverview("pending");

  it("says whether the site is live, in the phase 1 owner wording", () => {
    expect(o.site.status).toBe("awaiting_review");
    expect(o.site.label).toBe(OWNER_SITE_LABEL.awaiting_review);
    expect(o.site.label).toBe("Awaiting your review");
    expect(html("pending")).toContain("Is my site live?");
  });

  it("lists what the owner needs to approve, each linked to where it is done", () => {
    expect(o.waiting.map((w) => w.key)).toEqual(["review_pages"]);
    expect(o.waiting[0]!.href).toBe("/account?tab=site#publish-h");
  });

  it("lists the open requests with their due dates, soonest first", () => {
    expect(o.openRequests).toEqual([
      { summary: "Add Saturday hours to the contact page", status: "In progress", due: "Due Nov 18, 2026" },
      { summary: "Change the hero photo to the crew shot", status: "Received", due: "Due Nov 18, 2026" },
    ]);
  });

  it("says how many included changes are left this period", () => {
    expect(o.changes).toEqual({ left: 0, limit: 2, period: "this month" });
    expect(html("pending")).toContain("0 of 2 left this month");
  });

  it("names the plan and the domain", () => {
    expect(o.plan).toBe("Growth, $299 a month");
    expect(o.planDetail).toBe("Test mode, no card charged");
    expect(o.domain).toBe("Coming soon");
  });

  it("links straight to request a change, help, cancel and export", () => {
    expect(o.links.map((l) => [l.label, l.href])).toEqual([
      ["Request a change", "/account?tab=requests#change-requests-h"],
      ["Get help", "/account?tab=help"],
      ["Cancel", "/account?tab=plan#cancel"],
      ["Request an export", "/account?tab=help#export"],
    ]);
  });
});

describe("Overview, a subscriber with nothing pending", () => {
  const o = portalFixtureOverview("clear");

  it("says the site is live, and on a TEST plan never says Paid", () => {
    expect(o.site.status).toBe("test_live");
    expect(o.site.label).toBe("Site live (test plan)");
    expect(o.site.label).not.toMatch(/paid/i);
  });

  it("says nothing needs approval and no request is open", () => {
    expect(o.waiting).toEqual([]);
    expect(o.openRequests).toEqual([]);
    const page = html("clear");
    expect(page).toContain(NOTHING_WAITING);
    expect(page).toContain(NO_OPEN_REQUESTS);
  });

  it("still answers changes left, plan, domain and the four links", () => {
    expect(o.changes).toEqual({ left: 1, limit: 2, period: "this month" });
    expect(o.plan).toBe("Growth, $299 a month");
    expect(o.domain).toBe("Coming soon");
    expect(o.links.map((l) => l.key)).toEqual(["request_change", "get_help", "cancel", "export"]);
  });
});

describe("Overview under a plan that is not simply active", () => {
  it("says the account's own approved line under the plan, and a scheduled cancel wins", async () => {
    const { portalOverview } = await import("./overview");
    const { statusPanel } = await import("../status-panel");
    const { emptySubscription } = await import("@/app/_lib/billing/store");
    const { ACCOUNT_STATE_COPY } = await import("@/app/_lib/accounts/copy");
    const subscription = { ...emptySubscription("t"), state: "canceled" as const };
    const panel = statusPanel({
      subscription,
      displayState: "canceled",
      stateLine: ACCOUNT_STATE_COPY.canceled,
      facts: "off",
      saleHeld: false,
      checkoutLive: false,
      domain: { kind: "unsupported" },
      quoteFormLive: false,
      change: null,
      paymentConfirming: false,
    });
    const base = {
      subscription,
      ownerSite: "offline" as const,
      publicAddress: null,
      previewLink: null,
      facts: "off" as const,
      reviewNeeded: false,
      addressNeeded: false,
      panel,
      change: null,
      cancelScheduled: false,
      timeZone: "America/Detroit",
    };
    const o = portalOverview({ ...base, planStateLine: ACCOUNT_STATE_COPY.canceled });
    expect(o.planDetail).toBe(ACCOUNT_STATE_COPY.canceled);
    expect(o.links.map((l) => l.key)).toEqual(["get_help", "export"]);
    expect(portalOverview({ ...base, planStateLine: "x", cancelScheduledLine: "Your plan ends Dec 2." }).planDetail).toBe("Your plan ends Dec 2.");
  });
});

describe("Product GATE on PR #247", () => {
  it("leaves paused out of the Overview plan line until #251, and keeps past due and canceled", async () => {
    const { planStateLineFor } = await import("./overview");
    const { ACCOUNT_STATE_COPY } = await import("@/app/_lib/accounts/copy");
    expect(planStateLineFor("paused", ACCOUNT_STATE_COPY.paused)).toBeNull();
    expect(planStateLineFor("active", "x")).toBeNull();
    expect(planStateLineFor("past_due", ACCOUNT_STATE_COPY.past_due)).toBe(ACCOUNT_STATE_COPY.past_due);
    expect(planStateLineFor("canceled", ACCOUNT_STATE_COPY.canceled)).toBe(ACCOUNT_STATE_COPY.canceled);
  });

  it("offers the export lines only to an owner who pays or has paid", async () => {
    const { exportOfferedFor } = await import("./overview");
    expect(exportOfferedFor({ state: "claimed", startedAt: null })).toBe(false);
    expect(exportOfferedFor({ state: "none", startedAt: null })).toBe(false);
    expect(exportOfferedFor({ state: "active", startedAt: "2026-11-02T15:00:00.000Z" })).toBe(true);
    expect(exportOfferedFor({ state: "past_due", startedAt: "2026-11-02T15:00:00.000Z" })).toBe(true);
    expect(exportOfferedFor({ state: "canceled", startedAt: "2026-11-02T15:00:00.000Z" })).toBe(true);
  });

  it("drops the Overview export link for an unpaid owner, and Help draws no export card", async () => {
    const { HelpSection } = await import("./portal-view");
    const { EXPORT_SITE_NO_DOMAIN } = await import("@/lib/render/html");
    const help = renderToStaticMarkup(createElement(HelpSection, { exportProfile: null, exportSite: null, canCancel: false }));
    expect(help).not.toContain(EXPORT_SITE_NO_DOMAIN);
    expect(help).not.toContain('id="export"');
    const paid = renderToStaticMarkup(createElement(HelpSection, { exportProfile: null, exportSite: EXPORT_SITE_NO_DOMAIN, canCancel: true }));
    expect(paid).toContain(EXPORT_SITE_NO_DOMAIN);
  });

  it("issue #251: Help's cancel card shows the paused cancel line while paused, and the general line otherwise", async () => {
    const { HelpSection } = await import("./portal-view");
    const { CANCEL_BUTTON_FINE_PRINT, CANCEL_BUTTON_FINE_PRINT_PAUSED } = await import("@/app/_lib/accounts/copy");
    const unescape = (html: string) => html.replace(/&#x27;/g, "'");
    const paused = unescape(renderToStaticMarkup(createElement(HelpSection, { exportProfile: null, exportSite: null, canCancel: true, paused: true })));
    expect(paused).toContain(CANCEL_BUTTON_FINE_PRINT_PAUSED);
    expect(paused).not.toContain(CANCEL_BUTTON_FINE_PRINT);
    expect(paused).not.toMatch(/site stay up/);
    const running = unescape(renderToStaticMarkup(createElement(HelpSection, { exportProfile: null, exportSite: null, canCancel: true })));
    expect(running).toContain(CANCEL_BUTTON_FINE_PRINT);
    expect(running).not.toContain(CANCEL_BUTTON_FINE_PRINT_PAUSED);
  });
});
