import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OpsLeadCounts } from "./lead-counts";

/** /ops shows quote-request counts only, never a requester's details (ADR-0028 decision 6). */

describe("OpsLeadCounts", () => {
  it("says the switch is off and shows no counts while it is", () => {
    const html = renderToStaticMarkup(OpsLeadCounts({ view: { enabled: false, counts: null, unnotified: null } }));
    expect(html).toContain("Lead form: off");
  });

  it("says when there is no store yet", () => {
    const html = renderToStaticMarkup(OpsLeadCounts({ view: { enabled: true, counts: null, unnotified: null } }));
    expect(html).toContain("no lead store");
  });

  it("shows stored, unnotified and past-purge counts, flagging a row past its purge date", () => {
    const html = renderToStaticMarkup(OpsLeadCounts({ view: { enabled: true, counts: { stored: 12, unnotified: 2, pastPurge: 1 }, unnotified: null } }));
    for (const n of [">12<", ">2<", ">1<"]) expect(html).toContain(n);
    expect(html).toContain("past its purge date");
  });

  it("unnotified requests: the count and the oldest one's age, flagged once retries are spent, never a requester's details", () => {
    const html = renderToStaticMarkup(
      OpsLeadCounts({ view: { enabled: true, counts: { stored: 3, unnotified: 2, pastPurge: 0 }, unnotified: { count: 2, oldestAgeMinutes: 125 } } }),
    );
    expect(html).toContain("2 requests not yet emailed");
    expect(html).toContain("oldest 2 h 5 min");
    expect(html).toContain("needs attention");
    const fresh = renderToStaticMarkup(
      OpsLeadCounts({ view: { enabled: true, counts: { stored: 1, unnotified: 1, pastPurge: 0 }, unnotified: { count: 1, oldestAgeMinutes: 3 } } }),
    );
    expect(fresh).toContain("oldest 3 min");
    expect(fresh).not.toContain("needs attention");
  });
});
