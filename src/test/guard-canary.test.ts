import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";

/**
 * The canary for `src/lib/env/prod-guard.test.ts`. A trivial test that, when
 * GUARD_CANARY_MARKER names a path, writes that file. The guard test spawns a
 * child vitest on this one file: with a prod-shaped env the marker must never
 * appear (the guard aborted before any test file ran); with a safe env it must
 * (the canary itself works, so the first result is not vacuous). In a normal
 * run the variable is unset and this is a no-op pass.
 */
it("guard canary", () => {
  const marker = process.env.GUARD_CANARY_MARKER;
  if (marker) writeFileSync(marker, "ran\n");
  expect(true).toBe(true);
});
