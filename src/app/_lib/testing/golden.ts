import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect } from "vitest";

/**
 * Golden-file check for rendered email (issues #64 and #65). Test support only.
 *
 * Compares `actual` with the committed file. With `UPDATE_GOLDEN=1` it writes
 * the file instead, so a deliberate copy change is one command and a reviewed
 * diff. A missing file fails rather than being created silently in CI.
 */
export function expectGolden(path: string, actual: string): void {
  if (process.env.UPDATE_GOLDEN === "1") {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, actual);
    return;
  }
  if (!existsSync(path)) throw new Error(`golden file missing: ${path}. Run with UPDATE_GOLDEN=1 and review the diff.`);
  expect(actual).toBe(readFileSync(path, "utf8"));
}
