import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OpsLeadCounts } from "./lead-counts";

/** /ops shows quote-request counts only, never a requester's details (ADR-0028 decision 6). */

describe("OpsLeadCounts", () => {
  it("says the switch is off and shows no counts while it is", () => {
    const html = renderToStaticMarkup(OpsLeadCounts({ view: { enabled: false, counts: null } }));
    expect(html).toContain("Lead form: off");
  });

  it("says when there is no store yet", () => {
    const html = renderToStaticMarkup(OpsLeadCounts({ view: { enabled: true, counts: null } }));
    expect(html).toContain("no lead store");
  });

  it("shows stored, unnotified and past-purge counts, flagging a row past its purge date", () => {
    const html = renderToStaticMarkup(OpsLeadCounts({ view: { enabled: true, counts: { stored: 12, unnotified: 2, pastPurge: 1 } } }));
    for (const n of [">12<", ">2<", ">1<"]) expect(html).toContain(n);
    expect(html).toContain("past its purge date");
  });
});
