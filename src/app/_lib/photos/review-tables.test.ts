import { beforeEach, describe, expect, it } from "vitest";
import { photoWorld, sendOwnerPhotos, TENANT_A, type PhotoWorld } from "./testing";

/**
 * The slice B review and site_photos action tables, at the table itself (the
 * files and memory implementation over the photo state), so the rules hold
 * even for a caller that skips `review.ts`'s own checks. These are the rules
 * the db provider must mirror against 0011, 0012 and 0001 when it lands
 * (`review-tables.ts`, the join point).
 */

let world: PhotoWorld;
const A = "alpha-roofing";
const act = () => ({ reviewedBy: "Test Operator", at: world.now.toISOString() });

beforeEach(() => {
  world = photoWorld();
});

describe("review moves only from pending", () => {
  it("approve and reject move a pending photo once; a repeat returns the row unchanged", async () => {
    const { ids } = await sendOwnerPhotos(world, A, ["crew", "job1_before"]);
    expect(await world.review.ownerReview.approve(A, ids.crew!, act())).toMatchObject({ reviewStatus: "approved", reviewedBy: "Test Operator" });
    world.now = new Date("2026-09-25T13:00:00.000Z");
    expect((await world.review.ownerReview.approve(A, ids.crew!, act())).reviewedAt).toBe("2026-09-25T12:00:00.000Z");
    expect(await world.review.ownerReview.reject(A, ids.job1_before!, act())).toMatchObject({ reviewStatus: "rejected" });
    expect((await world.review.ownerReview.reject(A, ids.job1_before!, act())).reviewStatus).toBe("rejected");
  });

  it("rejected, approved and withdrawn do not cross: each is a conflict", async () => {
    const { ids } = await sendOwnerPhotos(world, A, ["crew", "job1_before", "job1_after"]);
    await world.review.ownerReview.reject(A, ids.crew!, act());
    await expect(world.review.ownerReview.approve(A, ids.crew!, act())).rejects.toThrow(/conflict/);
    await world.review.ownerReview.approve(A, ids.job1_before!, act());
    await expect(world.review.ownerReview.reject(A, ids.job1_before!, act())).rejects.toThrow(/conflict/);
    await world.tables.ownerMedia.markWithdrawn(A, ids.job1_after!, { withdrawnBy: "Test Operator", at: act().at });
    await expect(world.review.ownerReview.approve(A, ids.job1_after!, act())).rejects.toThrow(/conflict/);
    await expect(world.review.ownerReview.reject(A, ids.job1_after!, act())).rejects.toThrow(/conflict/);
    await expect(world.review.ownerReview.approve(A, "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a", act())).rejects.toThrow(/not_found/);
  });

  it("listByStatus returns one tenant's photos in one status, oldest first", async () => {
    const { ids } = await sendOwnerPhotos(world, A, ["crew", "job1_before"]);
    await world.review.ownerReview.approve(A, ids.job1_before!, act());
    expect((await world.review.ownerReview.listByStatus(A, "pending")).map((r) => r.id)).toEqual([ids.crew]);
    expect((await world.review.ownerReview.listByStatus(A, "approved")).map((r) => r.id)).toEqual([ids.job1_before]);
  });
});

describe("the site_photos action log (INV-1, INV-2)", () => {
  it("needs a site_photos grant of its own tenant, fixes the class, and takes notified_at once", async () => {
    const { grantId } = await sendOwnerPhotos(world, A, ["crew"]);
    const base = { action: "site_photos.promote", target: null, payload: { added: [] }, performedAt: act().at };
    await expect(world.review.siteActions.insert(A, { ...base, id: "a0", consentGrantId: "no-such-grant" })).rejects.toThrow();
    const row = await world.review.siteActions.insert(A, { ...base, id: "a1", consentGrantId: grantId });
    expect(row).toMatchObject({ class: "site_photos", consentGrantId: grantId, tenantId: TENANT_A, notifiedAt: null });
    await expect(world.review.siteActions.insert(A, { ...base, id: "a1", consentGrantId: grantId })).rejects.toThrow(/conflict/);
    expect((await world.review.siteActions.markNotified(A, "a1", "2026-09-25T12:05:00.000Z")).notifiedAt).toBe("2026-09-25T12:05:00.000Z");
    expect((await world.review.siteActions.markNotified(A, "a1", "2026-09-25T18:00:00.000Z")).notifiedAt).toBe("2026-09-25T12:05:00.000Z");
  });
});
