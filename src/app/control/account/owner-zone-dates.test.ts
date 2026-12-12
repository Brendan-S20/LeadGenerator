import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * Issue #618: change-request and cancellation dates read in the owner's zone,
 * not the server's. The server clock is pinned to UTC before any import.
 */
vi.hoisted(() => {
  process.env.TZ = "UTC";
});

import { businessDayDueDate } from "@/app/_lib/change-requests/allowance";
import { emptySubscription } from "@/app/_lib/billing/store";
import { ChangeRequestsSection } from "./change-requests";
import { AccountView } from "./view";

const ZONE = "America/Detroit";
const noop = async () => {};

function requestDates(requestedAt: string): string[] {
  const at = new Date(requestedAt);
  const view = {
    allowance: { limit: 2, period: "month" as const, turnaroundBusinessDays: 3 },
    used: 1,
    periodLabel: "2026-12",
    rows: [{ id: "r1", summary: "New hours", pagePath: "/about", detail: null, status: "received", requestedAt: at.toISOString(), dueAt: businessDayDueDate(at, "growth").toISOString() }],
  } as never;
  const html = renderToStaticMarkup(createElement(ChangeRequestsSection, { view, submitAction: noop, timeZone: ZONE }));
  return [/\/about, ([^<]*)</.exec(html)![1]!, /Due ([^<]*)</.exec(html)![1]!];
}

describe("change-request dates in the owner's zone (#618)", () => {
  it("a Thursday 8:30 pm Detroit request reads Thursday, and its due date is Detroit's day", () => {
    // Thu Dec 10, 8:30 pm Detroit. Due instant is Wed 01:30 UTC, Tuesday evening in Detroit.
    expect(requestDates("2026-12-11T01:30:00Z")).toEqual(["Dec 10, 2026", "Dec 15, 2026"]);
  });

  it("holds the owner's day on the night daylight time ends", () => {
    // Sun Nov 1, 2026, 11:30 pm Detroit (standard time).
    expect(requestDates("2026-11-02T04:30:00Z")[0]).toBe("Nov 1, 2026");
  });

  it("holds the owner's day on the night daylight time starts", () => {
    // Sun Mar 14, 2027, 11:30 pm Detroit (daylight time).
    expect(requestDates("2027-03-15T03:30:00Z")[0]).toBe("Mar 14, 2027");
  });
});

describe("the cancellation date in the owner's zone (#618)", () => {
  it("an evening cancel reads the day the owner canceled", () => {
    const subscription = { ...emptySubscription("vandenberg-roofing"), state: "canceled" as const, canceledAt: "2026-12-11T01:30:00.000Z" };
    const html = renderToStaticMarkup(
      createElement(AccountView, {
        businessName: "Vandenberg Roofing",
        email: "owner@vandenberg.example",
        subscription,
        previewLink: null,
        renewal: null,
        receiptRows: [],
        statusView: { state: "canceled", line: null, canceledSiteLine: null, exportProfile: null, exportSite: null },
        cancelScheduledLine: null,
        query: { canceled: "1" },
        cancelAction: noop,
        chooseTierAction: noop,
        updateCardAction: noop,
        timeZone: ZONE,
      }),
    );
    expect(html).toContain("Canceled, effective 12/10/2026.");
  });
});
