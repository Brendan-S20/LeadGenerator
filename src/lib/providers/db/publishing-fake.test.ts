import { describe, expect, it } from "vitest";
import { fakeDb } from "./fake";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import type { PublishReviewInput } from "./types";

const AT = new Date("2026-10-17T21:00:00.000Z");
const review = (patch: Partial<PublishReviewInput> = {}): PublishReviewInput => ({
  accountId: "acct_alpha",
  ownerEmail: "owner@alpha.example",
  siteRef: "v1",
  pagesSha256: "a".repeat(64),
  paths: ["/", "/services"],
  confirmedAt: AT,
  ...patch,
});

describe("fake publishing (0032)", () => {
  it("reads and writes only through the tenant slug", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    await ensureTenant("bravo-roofing", db);
    await db.publishing.recordReview("alpha-roofing", review());
    await db.publishing.logEvent("alpha-roofing", { action: "publish", result: "live", actor: "owner:acct_alpha", siteRef: "v1", rules: [], at: AT });

    expect((await db.publishing.latestReview("alpha-roofing"))?.accountId).toBe("acct_alpha");
    expect(await db.publishing.latestReview("bravo-roofing")).toBeNull();
    expect(await db.publishing.latestEvent("bravo-roofing")).toBeNull();
    expect(await db.publishing.latestReview("nobody-here")).toBeNull();
    await expect(db.publishing.recordReview("nobody-here", review())).rejects.toMatchObject({ kind: "not_found" });
  });

  it("answers the newest row, of one action when asked", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    await db.publishing.recordReview("alpha-roofing", review({ siteRef: "v1" }));
    await db.publishing.recordReview("alpha-roofing", review({ siteRef: "v2" }));
    await db.publishing.logEvent("alpha-roofing", { action: "publish", result: "live", actor: "owner:a", siteRef: "v2", rules: [], at: AT });
    await db.publishing.logEvent("alpha-roofing", { action: "unpublish", result: "paused", actor: "ops:x", siteRef: null, rules: [], at: AT });

    expect((await db.publishing.latestReview("alpha-roofing"))?.siteRef).toBe("v2");
    expect((await db.publishing.latestEvent("alpha-roofing"))?.action).toBe("unpublish");
    expect((await db.publishing.latestEvent("alpha-roofing", "publish"))?.siteRef).toBe("v2");
    expect(db.counts().publishing).toBe(4);
  });

  it("refuses what 0032's CHECKs refuse, before writing", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    await expect(db.publishing.recordReview("alpha-roofing", review({ pagesSha256: "nothex" }))).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(db.publishing.recordReview("alpha-roofing", review({ ownerEmail: "no-at" }))).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(db.publishing.recordReview("alpha-roofing", review({ paths: [] }))).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(
      db.publishing.logEvent("alpha-roofing", { action: "publish", result: "live", actor: "owner:a", siteRef: null, rules: [], at: AT }),
    ).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(
      db.publishing.logEvent("alpha-roofing", { action: "refused", result: "Free Text!", actor: "owner:a", siteRef: null, rules: [], at: AT }),
    ).rejects.toMatchObject({ kind: "invalid_request" });
    expect(db.counts().publishing).toBe(0);
  });
});
