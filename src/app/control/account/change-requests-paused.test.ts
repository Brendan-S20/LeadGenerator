import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CHANGE_REQUEST_ALLOWANCE } from "@/app/_lib/change-requests/allowance";
import { CHANGE_REQUEST_PAUSED_MESSAGE, type OwnerChangeRequestView } from "@/app/_lib/change-requests/store";
import { ChangeRequestsSection } from "./change-requests";

const view: OwnerChangeRequestView = {
  tier: "growth",
  allowance: CHANGE_REQUEST_ALLOWANCE.growth,
  used: 1,
  periodLabel: "2026-11",
  rows: [
    {
      id: "cr_1",
      slug: "alpha-roofing",
      requestedBy: "acct_alpha",
      summary: "Change the hero line",
      pagePath: "/",
      detail: null,
      status: "received",
      requestedAt: "2026-11-16T15:00:00.000Z",
      statusChangedAt: null,
      createdAt: "2026-11-16T15:00:00.000Z",
      closedByEditId: null,
      dueAt: "2026-11-19T15:00:00.000Z",
    },
  ],
};
const noop = async () => {};

describe("Requests tab while paused (issue #255)", () => {
  it("an active plan sees the form, the turnaround promise and due dates", () => {
    const html = renderToStaticMarkup(h(ChangeRequestsSection, { view, submitAction: noop }));
    expect(html).toContain("business days");
    expect(html).toContain("Send request");
    expect(html).toContain("Due ");
  });

  it("a paused plan sees the paused line once: no form, no promise, no due date", () => {
    const html = renderToStaticMarkup(h(ChangeRequestsSection, { view, submitAction: noop, paused: true, message: CHANGE_REQUEST_PAUSED_MESSAGE }));
    expect(html).not.toContain("business days");
    expect(html).not.toContain("Send request");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("Due ");
    expect(html.split("Your plan is paused").length - 1).toBe(1);
    expect(html).toContain("Change the hero line");
  });
});
