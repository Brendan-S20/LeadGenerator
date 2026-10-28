import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NeedsAttention } from "@/app/control/ops/_components/dashboard-sections";
import type { ChangeRequestRow } from "@/lib/providers/db";
import { collectDashboard, type DashboardDeps } from "./dashboard";
import type { OpsChangeRequestRow } from "./change-request-queue";
import { makeOpsFixture, type OpsFixture } from "./testing";

/**
 * Issue #63 on the back house: an open owner change request one business day
 * from due, or past it, lists under Needs attention and counts in the total.
 * One on track does not. A failed read is named, never read as clean.
 */

let fixture: OpsFixture;
beforeEach(() => {
  fixture = makeOpsFixture();
});
afterEach(() => fixture.cleanup());

function request(id: string, slug: string, summary: string): ChangeRequestRow {
  return {
    id,
    slug,
    requestedBy: "acct_x",
    summary,
    pagePath: "/",
    detail: null,
    status: "received",
    requestedAt: "2026-10-13T15:00:00.000Z",
    statusChangedAt: null,
    createdAt: "2026-10-13T15:00:00.000Z",
  };
}

function deps(openChangeRequests: DashboardDeps["openChangeRequests"]): DashboardDeps {
  return {
    backend: "files",
    stockLibrary: () => Promise.resolve({ state: "files", providerLink: { label: "Pexels", url: "https://pexels.com" } }),
    uploads: () => Promise.resolve({ state: "not_wired" }),
    siteActionsFor: () => Promise.resolve([]),
    factCorrectionsFor: async () => [],
    now: () => new Date("2026-10-15T15:00:00.000Z"),
    openChangeRequests,
  };
}

describe("needs attention: change requests due or late", () => {
  it("lists late and due-soon requests, skips on-track ones, and counts them", async () => {
    const rows: OpsChangeRequestRow[] = [
      { request: request("cr_late", "cmd-roofing", "Swap hero photo"), tier: "command", dueAt: "2026-10-14T15:00:00.000Z", dueState: "late" },
      { request: request("cr_soon", "grow-roofing", "Add a service"), tier: "growth", dueAt: "2026-10-16T15:00:00.000Z", dueState: "due_soon" },
      { request: request("cr_ok", "found-roofing", "New hours"), tier: "foundation", dueAt: "2026-10-20T15:00:00.000Z", dueState: "on_track" },
    ];
    const view = await collectDashboard(fixture.roots, deps(async () => rows));
    const group = view.needsAttention.changeRequests!;
    expect(group.rows.map((r) => r.slug)).toEqual(["cmd-roofing", "grow-roofing"]);
    expect(group.rows[0]!.secondary).toContain("late, was due 2026-10-14");
    expect(group.rows[1]!.secondary).toContain("due 2026-10-16 (growth");
    expect(group.rows[0]!.href).toBe("/ops/change-requests");

    const without = await collectDashboard(fixture.roots, deps(async () => []));
    expect(view.needsAttention.total).toBe(without.needsAttention.total + 2);

    const html = renderToStaticMarkup(createElement(NeedsAttention, { view }));
    expect(html).toContain("Change requests due or late");
    expect(html).toContain("Swap hero photo");
    expect(html).not.toContain("New hours");
  });

  it("names a failed read rather than showing nothing", async () => {
    const view = await collectDashboard(fixture.roots, deps(async () => {
      throw new Error("db down");
    }));
    expect(view.needsAttention.changeRequests!.problem).toContain("db down");
  });
});
