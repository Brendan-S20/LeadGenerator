import { describe, expect, it } from "vitest";
import { finishConnect } from "./connect";
import { memoryGbpStore } from "./store";
import { purgeExpired, syncProfile, syncReviews } from "./sync";
import { OAUTH, REF, SLUG, fakeGbp, googleAuth, tokenKey } from "./testing";

const NOW = new Date("2026-11-09T15:00:00Z");
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };

async function connected() {
  const store = memoryGbpStore();
  const r = await finishConnect(
    { tenantSlug: SLUG, grantedBy: "acct_owner", code: "4/code", ref: REF, allowDraftCopy: true },
    { enabled: true, store, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: googleAuth().fetchImpl, now: () => NOW },
  );
  if (!r.ok) throw new Error(r.reason);
  return { store, connection: r.connection, gbp: fakeGbp() };
}

describe("profile sync (issue #64), mocked Business Profile", () => {
  it("a confirmed hours change reaches the profile on the profile_info grant and is logged for the 48-hour notice", async () => {
    const { store, connection, gbp } = await connected();
    const grant = await store.activeGrant(SLUG, "profile_info");
    const result = await syncProfile(
      { connection, facts: { phone: "313-555-0142", hours, serviceArea: [], services: [] }, confirmed: new Set(["phone", "hours"]) },
      { enabled: true, store, gbp, now: () => NOW },
    );
    expect(result.status).toBe("written");
    expect(gbp.writes).toEqual([{ kind: "updateInfo", ref: REF, patch: { hours }, consentGrantId: grant!.id }]);
    expect(gbp.location(REF)?.hours?.fri).toBe("8:00-18:00");
    const log = await store.actions(SLUG);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ consentGrantId: grant!.id, class: "profile_info", action: "gbp.update.hours", notifiedAt: null });
    expect(log[0]!.payload).toMatchObject({ field: "hours", after: expect.stringContaining("Fri 8:00-18:00") });
  });

  it("writes nothing when the record matches, and nothing the owner has not confirmed", async () => {
    const { store, connection, gbp } = await connected();
    const same = await syncProfile(
      { connection, facts: { phone: "+1 313 555 0142", hours: {}, serviceArea: [], services: [] }, confirmed: new Set(["phone"]) },
      { enabled: true, store, gbp },
    );
    expect(same.status).toBe("nothing_to_write");
    const unconfirmed = await syncProfile(
      { connection, facts: { phone: "313-555-0199", hours, serviceArea: [], services: [] }, confirmed: new Set() },
      { enabled: true, store, gbp },
    );
    expect(unconfirmed.status).toBe("nothing_to_write");
    expect(gbp.writes).toHaveLength(0);
    expect(await store.actions(SLUG)).toHaveLength(0);
  });

  it("refuses with the flag off, and with no profile_info grant", async () => {
    const { store, connection, gbp } = await connected();
    const args = { connection, facts: { phone: "313-555-0199", hours, serviceArea: [], services: [] }, confirmed: new Set(["phone"]) };
    expect(await syncProfile(args, { store, gbp })).toEqual({ status: "refused", reason: "disabled" });
    await store.revokeGrants(SLUG, ["profile_info"], NOW);
    expect(await syncProfile(args, { enabled: true, store, gbp })).toEqual({ status: "refused", reason: "no_consent" });
    expect(gbp.writes).toHaveLength(0);
  });

  it("logs nothing when Google refuses the write", async () => {
    const { store, connection, gbp } = await connected();
    gbp.failNext("unauthorized");
    await expect(
      syncProfile({ connection, facts: { phone: "313-555-0199", hours: {}, serviceArea: [], services: [] }, confirmed: new Set(["phone"]) }, { enabled: true, store, gbp }),
    ).rejects.toThrow(/unauthorized/);
    expect(await store.actions(SLUG)).toHaveLength(0);
  });
});

describe("review sync and the 30-day purge (issue #64, INV-6)", () => {
  it("caches the newest page dated now, with the profile's links and aggregate", async () => {
    const { store, connection, gbp } = await connected();
    expect(await syncReviews(connection, { enabled: true, store, gbp, now: () => NOW })).toEqual({ status: "synced", count: 4 });
    const cached = await store.reviews(connection.id);
    expect(cached.every((r) => r.fetchedAt.getTime() === NOW.getTime())).toBe(true);
    const [c] = await store.connections(SLUG);
    expect(c).toMatchObject({ lastSyncedAt: NOW, newReviewUri: "https://g.page/r/CabcDEF123456/review", averageRating: 4.5, totalReviewCount: 4 });
  });

  it("purges reviews and the snapshot once 30 days pass", async () => {
    const { store, connection, gbp } = await connected();
    await syncReviews(connection, { enabled: true, store, gbp, now: () => NOW });
    expect(await purgeExpired(store, new Date(NOW.getTime() + 29 * 86_400_000))).toBe(0);
    expect(await purgeExpired(store, new Date(NOW.getTime() + 31 * 86_400_000))).toBe(4);
    expect(await store.reviews(connection.id)).toEqual([]);
    expect((await store.connections(SLUG))[0]).toMatchObject({ newReviewUri: null, mapsUri: null, averageRating: null });
  });

  it("refuses with the flag off or after the reviews grant is withdrawn", async () => {
    const { store, connection, gbp } = await connected();
    expect(await syncReviews(connection, { store, gbp })).toEqual({ status: "refused", reason: "disabled" });
    await store.revokeGrants(SLUG, ["reviews"], NOW);
    expect(await syncReviews(connection, { enabled: true, store, gbp })).toEqual({ status: "refused", reason: "no_consent" });
  });
});
