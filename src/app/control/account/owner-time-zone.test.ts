import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { composeReceiptEmail, noticeDate } from "@/app/_lib/accounts/notices";
import { nextChargeLine } from "@/app/_lib/accounts/billing-lines";
import { siteRebuiltCopy } from "@/app/_lib/sites/rebuilt-notice";
import { composePauseNotice } from "@/app/_lib/ops/customer-write-copy";
import { tierById } from "@/lib/providers/billing";
import { checkedAt } from "./domain";
import { LeadRequestsSection } from "./lead-requests";

/**
 * Owner facing times read in the business's own zone, from its state
 * (issue #35 rows 18 to 20, ADR-0033): a Central business, a Pacific one, and
 * one with no state, which reads Eastern as every notice did before.
 */

const CENTRAL = ownerTimeZone("TX");
const PACIFIC = ownerTimeZone("California");
const NO_STATE = ownerTimeZone(undefined);

// 04:30 UTC on Oct 18: Sunday just after midnight in the East, still Saturday in Texas and California.
const LATE = new Date("2026-10-18T04:30:00.000Z");
const NOW = new Date("2026-10-18T12:00:00.000Z");

/** Intl puts a narrow no-break space before AM and PM; the check reads it as a space. */
const plain = (s: string) => s.replace(/ /g, " ");

describe("the zones", () => {
  it("are Central, Pacific and Eastern", () => {
    expect([CENTRAL, PACIFIC, NO_STATE]).toEqual(["America/Chicago", "America/Los_Angeles", "America/New_York"]);
  });
});

describe("notice dates (accounts, billing lines, the rebuilt notice, the ops notices)", () => {
  it("name the day where the business is", () => {
    expect(noticeDate(LATE, NOW, CENTRAL)).toBe("Saturday, October 17");
    expect(noticeDate(LATE, NOW, PACIFIC)).toBe("Saturday, October 17");
    expect(noticeDate(LATE, NOW, NO_STATE)).toBe("Sunday, October 18");
    expect(noticeDate(LATE, NOW)).toBe("Sunday, October 18");
  });

  it("carry the zone into the receipt and the renewal line", () => {
    const receipt = (timeZone?: string) =>
      composeReceiptEmail({
        tier: tierById("growth"),
        payment: { mode: "test", paidAt: LATE },
        nextChargeAt: null,
        accountUrl: "https://customerready.app/account",
        siteUrl: "https://vandenberg-roofing.customerready.app/?k=v1.abc",
        domain: { kind: "none" },
        now: NOW,
        ...(timeZone ? { timeZone } : {}),
      }).text;
    expect(receipt(PACIFIC)).toContain("Saturday, October 17");
    expect(receipt()).toContain("Sunday, October 18");
    expect(nextChargeLine(LATE, NOW, CENTRAL)).toContain("Saturday, October 17");
    expect(nextChargeLine(LATE, NOW)).toContain("Sunday, October 18");
  });

  it("carry the zone into the rebuilt notice and the operator pause notice", () => {
    const facts = { businessName: "Vandenberg Roofing", rebuiltAt: LATE.toISOString(), siteUrl: "https://vandenberg-roofing.customerready.app/?k=v1.abc" };
    expect(siteRebuiltCopy({ ...facts, timeZone: CENTRAL }, NOW).text).toContain("on Saturday, October 17.");
    expect(siteRebuiltCopy(facts, NOW).text).toContain("on Sunday, October 18.");
    const pause = (timeZone?: string) =>
      composePauseNotice({
        businessName: "Vandenberg Roofing",
        tierName: "Growth",
        reason: "customer_request",
        pausedAt: LATE,
        resumesAt: null,
        test: false,
        now: NOW,
        ...(timeZone ? { timeZone } : {}),
      }).text;
    expect(pause(PACIFIC)).toContain("Saturday, October 17");
    expect(pause()).toContain("Sunday, October 18");
  });
});

describe("account page times", () => {
  const CHECKED = "2026-10-17T20:04:00.000Z";

  it("say when the domain was last checked in the business's zone, with its short name and no hard ET", () => {
    expect(plain(checkedAt(CHECKED, CENTRAL))).toBe("Oct 17, 2026, 3:04 PM CDT");
    expect(plain(checkedAt(CHECKED, PACIFIC))).toBe("Oct 17, 2026, 1:04 PM PDT");
    expect(plain(checkedAt(CHECKED, NO_STATE))).toBe("Oct 17, 2026, 4:04 PM EDT");
    expect(plain(checkedAt(CHECKED))).toBe("Oct 17, 2026, 4:04 PM EDT");
  });

  it("show when each request came in, in the business's zone", () => {
    const row = { id: "r1", receivedAt: CHECKED, name: "Sam", phone: "2145550142", email: null, message: null, extra: {}, notRequest: false };
    const render = (timeZone?: string) =>
      plain(
        renderToStaticMarkup(
          createElement(LeadRequestsSection, { rows: [row], deleteAction: async () => {}, notRequestAction: async () => {}, ...(timeZone ? { timeZone } : {}) }),
        ),
      );
    expect(render(CENTRAL)).toContain("Oct 17, 3:04 PM CDT");
    expect(render(PACIFIC)).toContain("Oct 17, 1:04 PM PDT");
    expect(render()).toContain("Oct 17, 4:04 PM EDT");
  });
});
