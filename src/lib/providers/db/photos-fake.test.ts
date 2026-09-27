/**
 * The owner photo tables' contract (0012) over `fakeDb`. The same cases run
 * against the real adapter and schema in `photos.pg.test.ts`.
 */

import { describe, expect, it } from "vitest";
import { fakeDb, FAKE_NORTH_ORG_ID } from "./fake";
import { photoTablesContract } from "./photos-contract";

describe("owner photo tables on the fake", () => {
  photoTablesContract({
    db: () => fakeDb(),
    async seed(db, slugs, accountIds) {
      const ids: Record<string, string> = {};
      for (const slug of slugs) ids[slug] = (await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug })).tenant.id;
      for (const [i, id] of accountIds.entries()) await db.accounts.insert({ id, email: `owner${i}@example.com` });
      return ids;
    },
  });

  it("counts the four tables, and none of them has a delete or a cross-tenant list beyond the fenced listForOps", async () => {
    const db = fakeDb();
    expect(db.counts()).toMatchObject({ photoRequests: 0, sitePhotoGrants: 0, ownerMedia: 0, sitePhotoActions: 0 });
    expect(Object.keys(db.photoRequests).sort()).toEqual(["attachGrant", "getByTokenSha256", "markDone", "mint", "revokeOpen"]);
    expect(Object.keys(db.sitePhotoGrants).sort()).toEqual(["getById", "insert"]);
    // The one cross-tenant read is the fenced listForOps; there is still no delete.
    expect(Object.keys(db.ownerMedia).sort()).toEqual([
      "approve",
      "countLive",
      "findByContentSha256",
      "getById",
      "insertPending",
      "listByRequest",
      "listByStatus",
      "listForOps",
      "markWithdrawn",
      "reject",
    ]);
    // action_log is append only: no delete, and the one update is notifiedAt.
    // The one cross-tenant read is the fenced listForOps (INV-8 O6), read only.
    expect(Object.keys(db.sitePhotoActions).sort()).toEqual(["insert", "listBySlug", "listForOps", "markNotified"]);
  });
});
