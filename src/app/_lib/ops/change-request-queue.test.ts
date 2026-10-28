import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import type { TierId } from "@/lib/providers/billing";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { listOpenChangeRequests } from "./change-request-queue";
import { changeRequestsGroup } from "./dashboard";

/**
 * Issue #63 on /ops: open requests list soonest due first at each tenant's
 * plan turnaround, done requests do not list, and the needs-attention group
 * carries only the late and one-business-day-from-due rows.
 */

const TIERS: Readonly<Record<string, TierId | null>> = {
  "found-roofing": "foundation",
  "grow-plumbing": "growth",
  "cmd-electric": "command",
  "none-painting": null,
};

async function seeded() {
  const db = fakeDb();
  for (const slug of Object.keys(TIERS)) await ensureTenant(slug, db);
  const add = (slug: string, summary: string, requestedAt: string) =>
    db.changeRequests.insert(slug, { requestedBy: "acct_x", summary, pagePath: "/", detail: null, requestedAt: new Date(requestedAt) });
  // All Thursday 2026-10-22 at 15:00 UTC unless noted.
  await add("found-roofing", "Foundation ask", "2026-10-22T15:00:00.000Z"); // due Thu 10-29
  await add("grow-plumbing", "Growth ask", "2026-10-22T15:00:00.000Z"); // due Tue 10-27
  await add("cmd-electric", "Command ask", "2026-10-22T15:00:00.000Z"); // due Mon 10-26
  await add("none-painting", "No tier ask", "2026-10-22T15:30:00.000Z"); // read as Foundation, due Thu 10-29
  const done = await add("cmd-electric", "Command done", "2026-10-21T15:00:00.000Z");
  await db.changeRequests.updateStatus("cmd-electric", done.id, "done", new Date("2026-10-22T16:00:00.000Z"));
  return db;
}

describe("listOpenChangeRequests", () => {
  it("sorts by due date, uses each tier's turnaround, and flags late and due soon", async () => {
    const db = await seeded();
    // Monday 2026-10-26 at 16:00 UTC: Command is past due, Growth is one business day out.
    const rows = await listOpenChangeRequests({
      now: new Date("2026-10-26T16:00:00.000Z"),
      store: db.changeRequests,
      tierFor: async (slug) => TIERS[slug] ?? null,
    });
    expect(rows.map((r) => [r.request.summary, r.dueAt.slice(0, 10), r.dueState])).toEqual([
      ["Command ask", "2026-10-26", "late"],
      ["Growth ask", "2026-10-27", "due_soon"],
      ["Foundation ask", "2026-10-29", "on_time"],
      ["No tier ask", "2026-10-29", "on_time"],
    ]);
  });

  it("feeds only late and due-soon requests to the needs-attention group", async () => {
    const db = await seeded();
    const now = new Date("2026-10-26T16:00:00.000Z");
    const read = (at: Date) => listOpenChangeRequests({ now: at, store: db.changeRequests, tierFor: async (slug) => TIERS[slug] ?? null });
    const group = await changeRequestsGroup(read, now);
    expect(group.modeled).toBe(true);
    expect(group.rows.map((r) => [r.slug, r.secondary])).toEqual([
      ["cmd-electric", 'Late: "Command ask" on /, due 2026-10-26'],
      ["grow-plumbing", 'Due within 1 business day: "Growth ask" on /, due 2026-10-27'],
    ]);
    expect(group.rows.every((r) => r.href === "/ops/change-requests")).toBe(true);
  });

  it("names a failed read instead of showing an empty alert", async () => {
    const group = await changeRequestsGroup(async () => {
      throw new Error("down");
    }, new Date());
    expect(group.rows).toEqual([]);
    expect(group.problem).toContain("could not be read");
  });
});
