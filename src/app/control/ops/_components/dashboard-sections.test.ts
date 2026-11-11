import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AttentionGroup, DashboardView, NeedsAttentionView } from "@/app/_lib/ops/dashboard";
import { serviceHealth } from "@/app/_lib/ops/service-health";
import { attentionSummary, NeedsAttention, ServiceHealth } from "./dashboard-sections";
import { accessLine } from "./access-note";

/** Issue #168 items 3, 4 and 6: the access line, the health panel, and empty categories collapsed behind one all-clear line. */

const empty = (): AttentionGroup => ({ modeled: true, rows: [] });
const unmodeled = (): AttentionGroup => ({ modeled: false, rows: [] });

function view(attention: Partial<NeedsAttentionView>): DashboardView {
  const needsAttention: NeedsAttentionView = {
    stockPending: unmodeled(),
    ownerPending: unmodeled(),
    qaFailed: empty(),
    lifecycle: unmodeled(),
    rebuiltNotices: unmodeled(),
    ownerLedger: empty(),
    stockTakedown: unmodeled(),
    factCorrections: empty(),
    noPhone: empty(),
    changeRequestsDue: empty(),
    unnotified: empty(),
    total: 0,
    ...attention,
  };
  return { needsAttention } as unknown as DashboardView;
}

describe("NeedsAttention", () => {
  it("draws no empty category and says all clear when nothing is open and nothing is broken", () => {
    const html = renderToStaticMarkup(createElement(NeedsAttention, { view: view({}) }));
    expect(html).toContain("All clear. Nothing needs attention.");
    expect(html).toContain("0 open");
    expect(html).not.toContain("(0)");
    expect(html).not.toContain("Nothing waiting");
    expect(html).not.toContain("<h3");
    expect(html).toContain("Not modeled in this backend, so not counted: stock photos");
  });

  it("draws only the categories with rows, counted in the heading", () => {
    const rows = [{ slug: "a", primary: "a", secondary: "generation failed", at: null, href: "/ops/prospects/a", cli: "regenerate" }];
    const html = renderToStaticMarkup(createElement(NeedsAttention, { view: view({ qaFailed: { modeled: true, rows }, total: 1 }) }));
    expect(html).toContain("1 open");
    expect(html).not.toContain("All clear");
    expect(html.match(/<h3/g)?.length).toBe(1);
    expect(html).toContain("Generations in qa_failed");
  });

  it("a category with no rows but a problem still shows, as the problem, and counts in the heading", () => {
    const problem = "The alert email cannot reach you: OPS_ALERT_TO is not set. Late rows reach you only here.";
    const html = renderToStaticMarkup(createElement(NeedsAttention, { view: view({ unnotified: { modeled: true, rows: [], problem } }) }));
    expect(html).toContain("0 open, 1 problem");
    expect(html).not.toContain("All clear");
    expect(html).toContain("(problem)");
    expect(html).toContain(problem);
    expect(attentionSummary(view({ unnotified: { modeled: true, rows: [], problem } }).needsAttention)).toMatchObject({ problems: 1 });
  });
});

describe("ServiceHealth", () => {
  it("shows an unset OPS_ALERT_TO as a problem with what to do, never as a zero", () => {
    const health = serviceHealth({
      backend: "postgres",
      alertRecipient: false,
      cronSecret: true,
      sender: "none",
      startFormServes: true,
      startFormLive: true,
      leadFormEnabled: false,
      leadCaptureLive: false,
      directoryLive: false,
    });
    const html = renderToStaticMarkup(createElement(ServiceHealth, { view: health }));
    expect(html).toContain("3 problems");
    expect(html).toContain("OPS_ALERT_TO is not set");
    expect(html).toContain("What to do: Set OPS_ALERT_TO");
    expect(html).toContain("Every form a visitor can see (7)");
    expect(html).toContain("Unavailable, marked on the page");
    expect(html).toContain("Shown but does not deliver");
    expect(html).not.toContain("0 open");
    expect(html).not.toMatch(/<form|<button/);
  });
});

describe("accessLine", () => {
  const named = { operator: { displayName: "Brendan" } };
  it("names what the session can do on this page, and never says view only where its actions write", () => {
    expect(accessLine(named, true)).toBe("Signed in as Brendan. The actions on this page change records.");
    expect(accessLine(named, false)).toBe("Signed in as Brendan. This page shows records and changes nothing.");
    expect(accessLine(null, true)).toBe("Signed in with the shared passphrase. View only: the actions on this page are hidden until a named operator signs in.");
    expect(accessLine(null, false)).toBe("Signed in with the shared passphrase. This page shows records and changes nothing.");
    expect(accessLine(named, true)).not.toMatch(/read only|view only/i);
  });
});
