import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGuardHolds, makeFilesFixture, type FilesFixture } from "./purge-guard.suite";

// The mutation: the files-mode guard removed (purgeBlockers answers "no
// blocker" for everything). The same assertions purge.test.ts runs green must
// now fail, which proves they test the guard and not something beside it.
// The database guard's mutation (the trigger dropped) is in purge.pg.test.ts.
vi.mock("./purge-guard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./purge-guard")>();
  return { ...actual, purgeBlockers: () => [] };
});

describe("with the purge guard removed", () => {
  let fx: FilesFixture;
  beforeEach(() => {
    fx = makeFilesFixture();
  });
  afterEach(() => fx.cleanup());

  it("the guard assertions go red", async () => {
    await expect(assertGuardHolds(fx)).rejects.toThrow(/never purged|kept/);
  });
});
