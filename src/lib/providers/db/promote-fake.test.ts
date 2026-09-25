/**
 * The site promote's contract (0013) over `fakeDb`. The same cases run
 * against the real adapter and 0013 itself in `promote.pg.test.ts`.
 */

import { describe } from "vitest";
import { fakeDb, FAKE_NORTH_ORG_ID } from "./fake";
import { promoteContract } from "./promote-contract";

describe("the site promote on the fake", () => {
  promoteContract({
    db: () => fakeDb(),
    async seed(db, slugs) {
      for (const slug of slugs) await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug });
    },
  });
});
