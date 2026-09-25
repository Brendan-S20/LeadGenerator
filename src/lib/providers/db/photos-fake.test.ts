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

  it("counts the three tables, and none of them has a delete or a cross-tenant list", async () => {
    const db = fakeDb();
    expect(db.counts()).toMatchObject({ photoRequests: 0, sitePhotoGrants: 0, ownerMedia: 0 });
    expect(Object.keys(db.photoRequests).sort()).toEqual(["attachGrant", "getByTokenSha256", "markDone", "mint", "revokeOpen"]);
    expect(Object.keys(db.sitePhotoGrants).sort()).toEqual(["getById", "insert"]);
    expect(Object.keys(db.ownerMedia).sort()).toEqual(["countLive", "findByContentSha256", "getById", "insertPending", "listByRequest", "markWithdrawn"]);
  });
});
