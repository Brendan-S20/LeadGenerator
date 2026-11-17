import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fixtureActions, FIXTURE_NOW, renderHomeBody } from "./home-fixture";
import { NeedsActionToday, Pipeline } from "./home-sections";
import { FLAGS_OFF } from "./ops-nav";
import { Badge, EmptyState, PageHead } from "./page-head";
import { OpsShell } from "./shell";
import { pipelineOf } from "@/app/_lib/ops/pipeline";

/** Issue #169: the shell, the page head and Home's sections, rendered as the pages render them. */

describe("OpsShell", () => {
  const html = renderToStaticMarkup(createElement(OpsShell, { active: "businesses", children: createElement("main", null, "body") }));

  it("draws the six destinations once, the active one marked, and nothing else in the nav", () => {
    const links = [...html.matchAll(/<a href="(\/ops[^"]*)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
    expect(links).toEqual([
      ["/ops", "Home"],
      ["/ops/requests", "Requests"],
      ["/ops/businesses", "Businesses"],
      ["/ops/work", "Work queue"],
      ["/ops/media", "Media"],
      ["/ops/settings", "Settings"],
    ]);
    expect(html.match(/aria-current="page"/g)?.length).toBe(1);
    expect(html).toContain('<a href="/ops/businesses" aria-current="page"');
  });

  it("has one form, sign out, posting where INV-28 allows", () => {
    expect(html.match(/<form/g)?.length).toBe(1);
    expect(html).toMatch(/<form[^>]*action="\/ops\/sign-out"/);
    expect(html).toMatch(/<form[^>]*method="post"/);
  });
});

describe("PageHead", () => {
  it("draws the destination's tabs with the current one marked, a heading, the purpose and the action", () => {
    const html = renderToStaticMarkup(
      createElement(PageHead, {
        current: "/ops/businesses/domains",
        title: "Domains",
        purpose: "Every owner's own domain.",
        action: createElement("a", { className: "ops-btn ops-btn-primary", href: "/ops/businesses" }, "Act"),
        flags: FLAGS_OFF,
      }),
    );
    expect(html).toContain('aria-label="Businesses pages"');
    expect(html).toContain('<a href="/ops/businesses/domains" aria-current="page">Domains</a>');
    expect(html).not.toContain("/ops/gbp");
    expect(html).toContain("<h1>Domains</h1>");
    expect(html).toContain('<p class="ops-purpose">Every owner');
    expect(html).toContain('class="ops-btn ops-btn-primary"');
  });

  it("marks the tab a record sits under, lists a flagged page when its flag is on, and draws no tabs for Home", () => {
    const record = renderToStaticMarkup(createElement(PageHead, { current: "/ops/prospects/acme-roofing", title: "Acme", flags: { gbp: true, shop: false } }));
    expect(record).toContain('<a href="/ops/businesses" aria-current="page">All businesses</a>');
    expect(record).toContain('<a href="/ops/gbp">Business Profile</a>');
    const home = renderToStaticMarkup(createElement(PageHead, { current: "/ops", title: "Home", flags: FLAGS_OFF }));
    expect(home).not.toContain("<nav");
  });

  it("badge tones and the empty state's next step", () => {
    expect(renderToStaticMarkup(createElement(Badge, { tone: "bad", children: "Now" }))).toBe('<span class="ops-badge bad">Now</span>');
    expect(renderToStaticMarkup(createElement(Badge, { children: "Later" }))).toBe('<span class="ops-badge">Later</span>');
    const empty = renderToStaticMarkup(createElement(EmptyState, { title: "Nothing here.", next: "Do this next.", href: "/ops/work", label: "Open" }));
    expect(empty).toContain("<strong>Nothing here.</strong>");
    expect(empty).toContain('<a class="ops-btn ops-btn-s" href="/ops/work">Open</a>');
  });
});

describe("Home", () => {
  it("leads with Needs action today: business, task, priority, due time, owner and one action per row, overdue first", () => {
    const html = renderToStaticMarkup(createElement(NeedsActionToday, { actions: fixtureActions("items"), now: FIXTURE_NOW }));
    expect(html).toContain("Needs action today");
    expect(html).toContain("6 open, 2 overdue, 1 problem");
    const rows = html.split("<li").slice(1);
    expect(rows.length).toBe(7);
    // The problem is first, then the overdue take-down, then the overdue change request.
    expect(rows[0]).toContain("OPS_ALERT_TO is not set");
    expect(rows[1]).toContain('class="overdue"');
    expect(rows[1]).toContain("Harrowgate Pest Control");
    expect(rows[1]).toContain("Take-down request");
    expect(rows[1]).toContain("Priority </span>");
    expect(rows[1]).toContain(">Now</span>");
    expect(rows[1]).toContain("Due </span>Nov 6, 11:59 PM ET, late");
    expect(html).not.toContain("UTC");
    expect(rows[1]).toContain("Owner </span>Operator");
    expect(rows[1]).toContain('<a class="ops-btn ops-btn-s ops-btn-primary" href="/ops/prospects/harrowgate-pest">Open the business</a>');
    expect(rows[2]).toContain("Dunmore Roofing");
    expect(rows[2]).toContain('href="/ops/work">Open queue</a>');
    // One action per row.
    for (const row of rows.slice(1)) expect(row.match(/ops-btn-primary/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });

  it("says all clear with a next step when nothing is open", () => {
    const html = renderToStaticMarkup(createElement(NeedsActionToday, { actions: fixtureActions("empty"), now: FIXTURE_NOW }));
    expect(html).toContain("nothing open");
    expect(html).toContain("All clear. Nothing needs action today.");
    expect(html).toContain('href="/ops/work">Open the work queue</a>');
  });

  it("keeps outreach and paid live sites on separate pipeline tiles, in the status model's words", () => {
    const site = { outreach: 2, customerLive: 1, offline: 0, privateDraft: 0, unread: 0, domains: null, domainsUnread: false };
    const html = renderToStaticMarkup(createElement(Pipeline, { view: pipelineOf(["draft_ready"], site, 3) }));
    expect(html).toContain('<span class="ops-pipe-label">Outreach sites</span><span class="ops-pipe-count">2</span>');
    expect(html).toContain('<span class="ops-pipe-label">Paid live sites</span><span class="ops-pipe-count">1</span>');
    expect(html).toContain('<span class="ops-pipe-label">New requests</span><span class="ops-pipe-count">3</span>');
    expect(html).not.toMatch(/Published \/ live/i);
    expect(html).not.toMatch(/\bLive\b[^<]*<\/span><span class="ops-pipe-count"/);
  });

  it("renders the whole page body with the shell, Home active, and no form but sign out", () => {
    const html = renderHomeBody("items");
    expect(html).toContain('<a href="/ops" aria-current="page"');
    expect(html.match(/<form/g)?.length).toBe(1);
    expect(html).toContain("Service health");
    expect(html).not.toContain("Read only.");
  });
});
