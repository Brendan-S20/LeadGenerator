import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LeadCountSection } from "./lead-counts";
import { LEAD_COPY } from "@/app/_lib/leads/copy";

/**
 * The owner's weekly count on /account (ADR-0028 decision 8; ll1 Part 1, the
 * count's definition; ll3b LC-K1 to K6). Rendered only under
 * `ownerLeadCountVisible`; weeks with zero shown; the pinned lines only, no
 * benchmark, trend, value or comparison.
 */

const markup = (el: ReturnType<typeof LeadCountSection>) => (el === null ? "" : renderToStaticMarkup(el).replaceAll("&#x27;", "'"));

const WEEKS = [
  { weekStart: "2026-09-28", count: 1 },
  { weekStart: "2026-09-21", count: 0 },
  { weekStart: "2026-09-14", count: 2 },
];

describe("LeadCountSection", () => {
  it("renders nothing without weeks to show", () => {
    expect(markup(LeadCountSection({ weeks: null, notRequestControl: true }))).toBe("");
    expect(markup(LeadCountSection({ weeks: [], notRequestControl: true }))).toBe("");
  });

  it("K1, K2, every week with K4's words, zeros included, newest first", () => {
    const html = markup(LeadCountSection({ weeks: WEEKS, notRequestControl: false }));
    expect(html).toContain(LEAD_COPY.COUNT_HEADING);
    expect(html).toContain(LEAD_COPY.COUNT_NOTE);
    expect(html).toContain("Week of Sep 28");
    expect(html).toContain("1 request<");
    expect(html).toContain("0 requests");
    expect(html).toContain("2 requests");
    expect(html.indexOf("Sep 28")).toBeLessThan(html.indexOf("Sep 21"));
    expect(html).not.toContain(LEAD_COPY.COUNT_EMPTY);
    for (const banned of ["%", "average", "more than", "trend", "up from", "down from", "converting", "$"]) {
      expect(html.toLowerCase(), banned).not.toContain(banned);
    }
  });

  it("K3 renders only while the not-a-request control renders", () => {
    expect(markup(LeadCountSection({ weeks: WEEKS, notRequestControl: true }))).toContain(LEAD_COPY.COUNT_NOT_REQUEST_NOTE);
    expect(markup(LeadCountSection({ weeks: WEEKS, notRequestControl: false }))).not.toContain(LEAD_COPY.COUNT_NOT_REQUEST_NOTE);
  });

  it("K6, the empty state, when no week has a request; the zero weeks still show", () => {
    const html = markup(LeadCountSection({ weeks: [{ weekStart: "2026-09-28", count: 0 }, { weekStart: "2026-09-21", count: 0 }], notRequestControl: false }));
    expect(html).toContain(LEAD_COPY.COUNT_EMPTY);
    expect(html).toContain("Week of Sep 21");
  });
});
