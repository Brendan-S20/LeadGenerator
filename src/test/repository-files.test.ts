import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * This repository holds code, tests and the two published legal pages, which
 * `legal.tsx` reads at request time. A merge can bring a deleted folder back
 * even when `.gitignore` names it, so the tracked list is checked here.
 */
const ALLOWED = ["docs/legal/privacy.md", "docs/legal/terms.md"];

describe("tracked files", () => {
  it.skipIf(!existsSync(join(process.cwd(), ".git")))("docs holds only the published legal pages, and tool folders are not tracked", () => {
    const tracked = execFileSync("git", ["ls-files", "-z", "--", "docs", ".claude", ".helm"], { encoding: "utf8" }).split("\0").filter(Boolean);
    expect(tracked.sort()).toEqual(ALLOWED);
  });
});
