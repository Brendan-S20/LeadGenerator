import { describe, expect, it, vi } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { emptySubscription } from "@/app/_lib/billing/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { listOpenChangeRequests } from "@/app/_lib/ops/change-requests";
import { changeRequestsDueGroup } from "@/app/_lib/ops/dashboard";
import { ownerChangeRequestView } from "./store";

// Issue #620: each tenant's region stands in for its stored business record.
const region = vi.hoisted(() => ({ current: "MI" }));
vi.mock("@/app/_lib/accounts/tenant-state", async (load) => ({
  ...(await load<typeof import("@/app/_lib/accounts/tenant-state")>()),
  ownerTimeZoneOf: async () => ownerTimeZone(region.current),
}));

const SLUG = "alpha-roofing";
const growth = { ...emptySubscription(SLUG), state: "active" as const, tier: "growth" as const };

/** The one request's due instant as the owner page and the ops queue each give it. */
async function dueFor(requestedAt: string, state = "MI") {
  region.current = state;
  const db = fakeDb();
  await ensureTenant(SLUG, db);
  await db.changeRequests.insert(SLUG, { requestedBy: "acct_alpha", summary: "Change the hero line", pagePath: "/", detail: null, requestedAt: new Date(requestedAt) });
  const now = new Date(requestedAt);
  const owner = await ownerChangeRequestView(SLUG, growth, { now, store: db.changeRequests });
  const read = (at: Date) => listOpenChangeRequests({ now: at, store: db.changeRequests, tierFor: async () => "growth" });
  const ops = await read(now);
  return { owner: owner?.rows[0]?.dueAt, ops: ops[0]?.dueAt, read };
}

const both = (iso: string) => ({ owner: iso, ops: iso });

describe("change request due dates on the owner's calendar (issue #620)", () => {
  it("gives a Friday evening request three owner weekdays", async () => {
    // Fri Dec 11 8:30 pm Detroit, due Wed Dec 16 8:30 pm Detroit.
    expect(await dueFor("2026-12-12T01:30:00.000Z")).toMatchObject(both("2026-12-17T01:30:00.000Z"));
  });

  it("dates a weekday evening request to Friday, not Sunday", async () => {
    // Tue Dec 8 8:30 pm Detroit, due Fri Dec 11 8:30 pm Detroit.
    expect(await dueFor("2026-12-09T01:30:00.000Z")).toMatchObject(both("2026-12-12T01:30:00.000Z"));
  });

  it("leaves a morning request where it was", async () => {
    // Tue Dec 8 10 am Detroit, due Fri Dec 11 10 am Detroit.
    expect(await dueFor("2026-12-08T15:00:00.000Z")).toMatchObject(both("2026-12-11T15:00:00.000Z"));
  });

  it("keeps the local time across the end of daylight saving", async () => {
    // Fri Oct 30 8:30 pm EDT, due Wed Nov 4 8:30 pm EST.
    expect(await dueFor("2026-10-31T00:30:00.000Z")).toMatchObject(both("2026-11-05T01:30:00.000Z"));
  });

  it("keeps the local time across the start of daylight saving", async () => {
    // Fri Mar 12 2027 8:30 pm EST, due Wed Mar 17 8:30 pm EDT.
    expect(await dueFor("2027-03-13T01:30:00.000Z")).toMatchObject(both("2027-03-18T00:30:00.000Z"));
  });

  it("uses a California owner's own evening", async () => {
    // Fri Dec 11 8:30 pm Los Angeles, due Wed Dec 16 8:30 pm Los Angeles.
    expect(await dueFor("2026-12-12T04:30:00.000Z", "CA")).toMatchObject(both("2026-12-17T04:30:00.000Z"));
  });

  it("uses a Hawaii owner's own evening", async () => {
    // Fri Dec 11 8:30 pm Honolulu, due Wed Dec 16 8:30 pm Honolulu.
    expect(await dueFor("2026-12-12T06:30:00.000Z", "HI")).toMatchObject(both("2026-12-17T06:30:00.000Z"));
  });

  it("names the Eastern due day on the ops dashboard, not the UTC one", async () => {
    const { read } = await dueFor("2026-12-09T01:30:00.000Z");
    const group = await changeRequestsDueGroup(new Date("2026-12-15T15:00:00.000Z"), read);
    expect(group.rows[0]?.secondary).toContain("due 2026-12-11)");
  });
});
