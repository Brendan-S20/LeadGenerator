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
  it("issue #251: Overview's plan line shows paused, past due and canceled, the same line Plan & domain shows", async () => {
    const { planStateLineFor } = await import("./overview");
    const { ACCOUNT_STATE_COPY } = await import("@/app/_lib/accounts/copy");
    expect(planStateLineFor("paused", ACCOUNT_STATE_COPY.paused)).toBe(ACCOUNT_STATE_COPY.paused);
    expect(ACCOUNT_STATE_COPY.paused).toContain("it can go back up after you review it");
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

describe("issue #251: Overview says nothing rosier than My site while paused or held", () => {
  async function overviewFor(opts: { displayState: "active" | "paused"; held: "offline_hold" | "takedown" | "takedown_requested" | null }) {
    const { portalOverview } = await import("./overview");
    const { statusPanel } = await import("../status-panel");
    const { ACCOUNT_STATE_COPY } = await import("@/app/_lib/accounts/copy");
    const { planStateLineFor } = await import("./overview");
    const subscription = { state: "active" as const, tier: "growth" as const, live: false, publishedAt: "2026-11-02T15:00:00.000Z" };
    const { CHANGE_REQUEST_ALLOWANCE } = await import("@/app/_lib/change-requests/allowance");
    const change = { tier: "growth" as const, allowance: CHANGE_REQUEST_ALLOWANCE.growth, used: 1, periodLabel: "2026-11", rows: [] };
    const panel = statusPanel({
      subscription,
      displayState: opts.displayState,
      stateLine: opts.displayState === "paused" ? ACCOUNT_STATE_COPY.paused : null,
      facts: "off",
      saleHeld: false,
      checkoutLive: false,
      domain: { kind: "none" },
      quoteFormLive: false,
      change,
      paymentConfirming: false,
      publishHeld: opts.held !== null,
    });
    const o = portalOverview({
      subscription,
      ownerSite: "offline",
      publicAddress: null,
      previewLink: "https://fixture-held.customerready.example.invalid/?k=tok",
      facts: "off",
      reviewNeeded: false,
      addressNeeded: false,
      panel,
      change: change as never,
      cancelScheduled: false,
      planStateLine: planStateLineFor(opts.displayState, opts.displayState === "paused" ? ACCOUNT_STATE_COPY.paused : null),
      held: opts.held,
      paused: opts.displayState === "paused",
      timeZone: "America/Detroit",
    });
    return Object.assign(o, { next: panel.next });
  }

  it("paused: the plan line is the paused line, and the next step is Nothing to do, not a change request or a domain", async () => {
    const { ACCOUNT_STATE_COPY } = await import("@/app/_lib/accounts/copy");
    const { NOTHING_TO_DO } = await import("../status-panel");
    const o = await overviewFor({ displayState: "paused", held: null });
    expect(o.planDetail).toBe(ACCOUNT_STATE_COPY.paused);
    expect(o.waiting).toEqual([]);
    expect(o.next).toEqual({ key: "none", label: NOTHING_TO_DO, href: null });
    // Product review 5932507784: no change request on an unpaid, offline plan.
    expect(o.links.map((l) => l.key)).not.toContain("request_change");
    expect(o.links.map((l) => l.key)).toContain("get_help");
  });

  for (const reason of ["offline_hold", "takedown", "takedown_requested"] as const) {
    it(`held (${reason}): the site card reads My site's held line, no change request is offered, and nothing waits to publish`, async () => {
      const { HELD_LINES, PUBLISH_BUTTON } = await import("@/app/_lib/publish/copy");
      const { NOTHING_TO_DO } = await import("../status-panel");
      const o = await overviewFor({ displayState: "active", held: reason });
      expect(o.site.note).toBe(HELD_LINES[reason]);
      expect(o.links.map((l) => l.key)).not.toContain("request_change");
      expect(o.waiting.map((w) => w.key)).not.toContain("review_pages");
      const text = JSON.stringify(o);
      expect(text).not.toContain(PUBLISH_BUTTON);
      expect(text).not.toMatch(/Send a change request|Connect your domain|Review your site and publish it|Your site is public|Anyone with the address can open your site/);
      expect(o.next).toEqual({ key: "none", label: NOTHING_TO_DO, href: null });
    });
  }

  it("not held: the change request link and the site note are as before", async () => {
    const { OWNER_SITE_NOTE } = await import("@/app/_lib/status/model");
    const o = await overviewFor({ displayState: "active", held: null });
    expect(o.links.map((l) => l.key)).toContain("request_change");
    expect(o.site.note).toBe(OWNER_SITE_NOTE.offline);
  });
});

describe("issue #251: the held line shows once on My site, and on Overview's card", () => {
  for (const reason of ["offline_hold", "takedown", "takedown_requested"] as const) {
    it(`${reason}: My site's card keeps the status note and the offline box says the held line once; Overview's card says the held line`, async () => {
      const { createElement: h, Fragment } = await import("react");
      const { portalOverview } = await import("./overview");
      const { SiteCard, OverviewSection } = await import("./portal-view");
      const { PublishSection } = await import("../publish");
      const { HELD_LINES, HELD_HEADING } = await import("@/app/_lib/publish/copy");
      const { OWNER_SITE_NOTE } = await import("@/app/_lib/status/model");
      const o = portalOverview({
        subscription: { state: "active" },
        ownerSite: "offline",
        publicAddress: null,
        previewLink: "https://fixture-held.customerready.example.invalid/?k=tok",
        facts: "off",
        reviewNeeded: false,
        addressNeeded: false,
        panel: { rows: [], next: { key: "none", label: "Nothing to do right now.", href: null } },
        change: null,
        cancelScheduled: false,
        held: reason,
        timeZone: "America/Detroit",
      });
      const count = (html: string, needle: string) => html.split(needle).length - 1;
      const unescape = (html: string) => html.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

      const mySite = unescape(
        renderToStaticMarkup(
          h(Fragment, null, h(SiteCard, { overview: o }), h(PublishSection, { view: { kind: "held", reason }, action: async () => undefined, message: null })),
        ),
      );
      expect(count(mySite, HELD_LINES[reason])).toBe(1);
      expect(mySite).toContain(HELD_HEADING);
      expect(mySite).toContain(OWNER_SITE_NOTE.offline);

      const overview = unescape(renderToStaticMarkup(h(OverviewSection, { overview: o, nextStep: { label: "Nothing to do right now.", href: null } })));
      expect(overview).toContain(HELD_LINES[reason]);
    });
  }
});

describe("issue #255 item 2: a failed take-down never leaves the paused line under a live site", () => {
  it("holds the paused line back while the site is still live, and only then", async () => {
    const { pausedLineHeldBack } = await import("./overview");
    for (const live of ["paid_live", "live_unreviewed", "live_past_due", "test_live", "test_live_unreviewed"] as const) {
      expect(pausedLineHeldBack("paused", live)).toBe(true);
    }
    for (const down of ["offline", "private_preview", "awaiting_review", "public_preview"] as const) {
      expect(pausedLineHeldBack("paused", down)).toBe(false);
    }
    // Other states keep their own lines, live or not.
    expect(pausedLineHeldBack("active", "paid_live")).toBe(false);
    expect(pausedLineHeldBack("past_due", "live_past_due")).toBe(false);
  });
});
