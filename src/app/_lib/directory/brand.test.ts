import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { DIRECTORY_BRAND, DIRECTORY_DISCLOSURE } from "./brand";

/**
 * Issue #125: the directory's placeholder name lives in one constant, so a
 * rename is one edit. This fails if the placeholder string is written out in
 * any other file of the repository (code, docs, migrations, tests).
 */

const ROOT = process.cwd();
const SKIP = new Set(["node_modules", ".git", ".next", "coverage", "test-results", "playwright-report"]);
const HOME = "src/app/_lib/directory/brand.ts";

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) yield* files(path);
    else if (st.size < 2_000_000) yield path;
  }
}

describe("the directory brand", () => {
  it("is a placeholder that appears only in brand.ts", () => {
    const hits: string[] = [];
    for (const path of files(ROOT)) {
      const rel = relative(ROOT, path);
      if (rel === HOME) continue;
      let text: string;
      try {
        text = readFileSync(path, "utf8");
      } catch {
        continue;
      }
      if (text.includes(DIRECTORY_BRAND)) hits.push(rel);
    }
    expect(hits).toEqual([]);
  });

  it("names no other directory or review site, and the disclosure is the spec's sentence", () => {
    expect(DIRECTORY_DISCLOSURE).toBe("Every business listed here is a CustomerReady customer.");
    const dirs = ["src/app/_lib/directory", "src/app/control/pros"];
    const others = /\b(angi|angie'?s|homeadvisor|yelp|thumbtack|bbb|better business bureau|nextdoor|houzz|porch)\b/i;
    for (const dir of dirs) {
      for (const path of files(join(ROOT, dir))) {
        if (path.endsWith(".test.ts")) continue;
        expect(readFileSync(path, "utf8"), relative(ROOT, path)).not.toMatch(others);
      }
    }
    expect(DIRECTORY_BRAND).not.toMatch(others);
  });
});
