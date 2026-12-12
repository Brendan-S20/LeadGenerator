import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { listOpenChangeRequests } from "@/app/_lib/ops/change-requests";

const SLUG = "alpha-roofing";
const DETROIT = "America/Detroit";

/** The ops queue's urgency at `now` for one Growth request. */
async function urgencyAt(requestedAt: string, now: string, timeZone = DETROIT) {
  const db = fakeDb();
  await ensureTenant(SLUG, db);
  await db.changeRequests.insert(SLUG, { requestedBy: "acct_alpha", summary: "Change the hero line", pagePath: "/", detail: null, requestedAt: new Date(requestedAt) });
  const rows = await listOpenChangeRequests({ now: new Date(now), store: db.changeRequests, tierFor: async () => "growth", timeZoneFor: async () => timeZone });
  return rows[0]?.urgency;
}

describe("due soon on the owner's calendar (issue #622)", () => {
  // Wed Dec 9 10 am Detroit, so due Mon Dec 14 10 am Detroit.
  const request = "2026-12-09T15:00:00.000Z";

  it("flags a Monday request on Friday evening", async () => {
    // Fri Dec 11 9 pm Detroit, already Saturday in UTC.
    expect(await urgencyAt(request, "2026-12-12T02:00:00.000Z")).toBe("due_soon");
  });

  it("flags it on Friday afternoon", async () => {
    expect(await urgencyAt(request, "2026-12-11T20:00:00.000Z")).toBe("due_soon");
  });

  it("does not flag it on Thursday evening", async () => {
    expect(await urgencyAt(request, "2026-12-11T02:00:00.000Z")).toBe("on_track");
  });

  it("uses a Los Angeles owner's Friday", async () => {
    // Due Mon Dec 14 10 am PT, checked Fri Dec 11 6 pm PT.
    expect(await urgencyAt("2026-12-09T18:00:00.000Z", "2026-12-12T02:00:00.000Z", "America/Los_Angeles")).toBe("due_soon");
  });

  it("keeps the local time across the end of daylight saving", async () => {
    // Due Mon Nov 2 10 am EST, checked Fri Oct 30 10 am EDT.
    expect(await urgencyAt("2026-10-28T14:00:00.000Z", "2026-10-30T14:00:00.000Z")).toBe("due_soon");
  });

  it("keeps the local time across the start of daylight saving", async () => {
    // Due Mon Mar 15 2027 10 am EDT, checked Fri Mar 12 9 am EST.
    expect(await urgencyAt("2027-03-10T15:00:00.000Z", "2027-03-12T14:00:00.000Z")).toBe("on_track");
  });

  it("is late only once the due instant has passed", async () => {
    expect(await urgencyAt(request, "2026-12-14T15:00:00.000Z")).toBe("due_soon");
    expect(await urgencyAt(request, "2026-12-14T15:00:01.000Z")).toBe("late");
  });
});
