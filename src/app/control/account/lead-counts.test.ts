import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LeadCountSection } from "./lead-counts";
import { LEAD_COUNT_PENDING } from "@/app/_lib/leads/copy";

const markup = (el: ReturnType<typeof LeadCountSection>) => (el === null ? "" : renderToStaticMarkup(el));

/**
 * The owner's weekly count on /account (ADR-0028 decision 8; ll1 Part 1, the
 * count's definition). Rendered only with the switch on and a published site
 * (`ownerLeadCountVisible`); weeks with zero shown; no benchmark, trend, value
 * or comparison.
 */

describe("LeadCountSection", () => {
  it("renders nothing without weeks to show", () => {
    expect(markup(LeadCountSection({ weeks: null }))).toBe("");
    expect(markup(LeadCountSection({ weeks: [] }))).toBe("");
  });

  it("shows every week, zeros included, newest first, with nothing but the count", () => {
    const html = markup(
      LeadCountSection({
        weeks: [
          { weekStart: "2026-09-28", count: 1 },
          { weekStart: "2026-09-21", count: 0 },
          { weekStart: "2026-09-14", count: 2 },
        ],
      }),
    );
    expect(html).toContain(LEAD_COUNT_PENDING.heading);
    expect(html.indexOf("Sep 28")).toBeLessThan(html.indexOf("Sep 21"));
    expect(html).toMatch(/Sep 21[^<]*<\/[^>]+>\s*<[^>]+>0</);
    for (const banned of ["%", "average", "more than", "trend", "up from", "down from", "converting", "$"]) {
      expect(html.toLowerCase(), banned).not.toContain(banned);
    }
  });
});
