import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Page styles here are template strings sent to the browser as `<style>`
 * text, so a block comment inside one ships in the page HTML for anyone
 * who views source (the same leak as #269 and #273). Notes about a rule go in
 * a `//` comment above the string instead.
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

describe("page style strings carry no CSS comments", () => {
  it("has none in any `const …CSS… = \\`…\\`` block under src/app", () => {
    const leaks: string[] = [];
    for (const file of files(join(process.cwd(), "src/app"))) {
      const source = readFileSync(file, "utf8");
      for (const m of source.matchAll(/const (\w*CSS\w*) = `([\s\S]*?)`;/g)) {
        if (m[2]?.includes("/*")) leaks.push(`${file.replace(process.cwd() + "/", "")}: ${m[1]}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});
