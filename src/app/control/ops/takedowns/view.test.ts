import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TakedownRequestRow } from "@/lib/providers/db";
import { takedownsOverdueGroup } from "@/app/_lib/ops/takedowns";
import { OpsTakedownsView } from "./view";

/** Issue #41: the queue shows each open request's deadline and marks the overdue ones; the overview group lists the same rows. */

const NOW = new Date("2026-11-18T12:00:00.000Z");

const row = (id: string, slug: string, receivedAt: string, resolvedAt: string | null = null): TakedownRequestRow => ({
  id,
  scope: "site",
  target: null,
  mediaId: null,
  slug,
  requesterName: "Pat",
  requesterEmail: "pat@example.test",
  relationship: "owner",
  message: null,
  receivedAt,
  resolvedAt,
  resolvedBy: resolvedAt ? "operator:op_1" : null,
  resolution: resolvedAt ? "taken_offline" : null,
});

const ROWS = [row("a", "alpha-roofing", "2026-11-10T20:00:00.000Z"), row("b", "beta-roofing", "2026-11-18T09:00:00.000Z"), row("c", "gamma-roofing", "2026-11-09T09:00:00.000Z", "2026-11-10T09:00:00.000Z")];

describe("the take-down queue and its overdue group", () => {
  it("counts the overdue requests, shows each open one's due date, and marks the late ones with how late", () => {
    const html = renderToStaticMarkup(createElement(OpsTakedownsView, { rows: { rows: ROWS, unread: false }, now: NOW }));
    expect(html).toContain("2 open, 1 overdue");
    expect(html).toContain("overdue, 4 business days late");
    expect(html).toContain("<td class=\"ops-num\">2026-11-11</td>");
    expect(html).toContain("<td class=\"ops-num\">2026-11-19</td>");
    expect(html).toContain("taken offline, 2026-11-10");
    expect(html).toContain("within 1 business day");
  });

  it("the overview group lists only open requests past the deadline, pointing at the prospect page; a failed read is a problem", async () => {
    const group = await takedownsOverdueGroup(NOW, async () => ROWS);
    expect(group).toEqual({
      modeled: true,
      rows: [
        expect.objectContaining({
          slug: "alpha-roofing",
          href: "/ops/prospects/alpha-roofing",
          at: "2026-11-10T20:00:00.000Z",
          openFor: "4 business days late",
          hrefLabel: "open the business",
        }),
      ],
    });
    expect(group.rows[0]?.secondary).toContain("from the owner, received 2026-11-10");
    const failed = await takedownsOverdueGroup(NOW, async () => Promise.reject(new TypeError("down")));
    expect(failed).toEqual({ modeled: true, rows: [], problem: "The take-down queue could not be read (TypeError), so overdue requests cannot be listed." });
  });

  it("an empty or unread queue renders its own line", () => {
    expect(renderToStaticMarkup(createElement(OpsTakedownsView, { rows: { rows: [], unread: false }, now: NOW }))).toContain("No requests.");
    expect(renderToStaticMarkup(createElement(OpsTakedownsView, { rows: { rows: [], unread: true }, now: NOW }))).toContain("could not be read");
  });
});
