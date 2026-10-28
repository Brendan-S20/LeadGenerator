import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import type { TierId } from "@/lib/providers/billing";
import { listOpenChangeRequests } from "./change-requests";
import { changeRequestsDueGroup } from "./dashboard";

const TIERS: Record<string, TierId> = { "alpha-roofing": "growth", "bravo-plumbing": "command", "charlie-hvac": "foundation" };

async function seeded() {
  const db = fakeDb();
  for (const slug of Object.keys(TIERS)) await ensureTenant(slug, db);
  const add = (slug: string, summary: string, at: string) =>
    db.changeRequests.insert(slug, { requestedBy: `acct_${slug}`, summary, pagePath: "/", detail: null, requestedAt: new Date(at) });
  // Friday Oct 16 2026: Growth due Wed Oct 21, Command due Tue Oct 20, Foundation due Fri Oct 23.
  await add("charlie-hvac", "Foundation change", "2026-10-16T15:00:00.000Z");
  await add("alpha-roofing", "Growth change", "2026-10-16T15:00:00.000Z");
  await add("bravo-plumbing", "Command change", "2026-10-16T15:00:00.000Z");
  // Tuesday Oct 13: Command due Thu Oct 15, late by the 19th.
  await add("bravo-plumbing", "Older command change", "2026-10-13T15:00:00.000Z");
  const done = await add("alpha-roofing", "Already done", "2026-10-12T15:00:00.000Z");
  await db.changeRequests.updateStatus("alpha-roofing", done.id, "done", new Date("2026-10-13T15:00:00.000Z"));
  return db;
}

describe("ops change request queue (issue #63)", () => {
  it("lists open requests soonest due first, with each tier's due date and a late flag", async () => {
    const db = await seeded();
    const rows = await listOpenChangeRequests({
      now: new Date("2026-10-19T16:00:00.000Z"),
      store: db.changeRequests,
      tierFor: async (slug) => TIERS[slug] ?? null,
    });
    expect(rows.map((r) => [r.request.summary, r.tier, r.dueAt, r.urgency])).toEqual([
      ["Older command change", "command", "2026-10-15T15:00:00.000Z", "late"],
      ["Command change", "command", "2026-10-20T15:00:00.000Z", "due_soon"],
      ["Growth change", "growth", "2026-10-21T15:00:00.000Z", "on_track"],
      ["Foundation change", "foundation", "2026-10-23T15:00:00.000Z", "on_track"],
    ]);
  });

  it("holds a tenant with no tier to Foundation's turnaround", async () => {
    const db = await seeded();
    const rows = await listOpenChangeRequests({ now: new Date("2026-10-16T16:00:00.000Z"), store: db.changeRequests, tierFor: async () => null });
    expect(new Set(rows.map((r) => r.tier))).toEqual(new Set(["foundation"]));
  });

  it("alerts on requests one business day from due or late, and only those", async () => {
    const db = await seeded();
    const read = (now: Date) => listOpenChangeRequests({ now, store: db.changeRequests, tierFor: async (slug) => TIERS[slug] ?? null });
    const group = await changeRequestsDueGroup(new Date("2026-10-19T16:00:00.000Z"), read);
    expect(group.modeled).toBe(true);
    expect(group.rows.map((r) => [r.slug, r.secondary])).toEqual([
      ["bravo-plumbing", "Late: Older command change (command, due 2026-10-15)"],
      ["bravo-plumbing", "Due within 1 business day: Command change (command, due 2026-10-20)"],
    ]);
    expect(group.rows.every((r) => r.href === "/ops/change-requests")).toBe(true);
  });

  it("says the read failed rather than showing an empty alert", async () => {
    const group = await changeRequestsDueGroup(new Date(), async () => {
      throw new Error("db down");
    });
    expect(group.rows).toEqual([]);
    expect(group.problem).toContain("db down");
  });
});
