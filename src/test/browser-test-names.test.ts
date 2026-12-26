import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Issue #996: ci-browser.yml runs the files named *.browser.test.ts and ci.yml
 * has no browser, so a Chromium test under any other name runs on neither.
 * This fails when a test reaches Playwright, itself or through a helper it
 * imports, without that name.
 */

const SRC = resolve(process.cwd(), "src");
const PLAYWRIGHT = /^(@playwright\/test|playwright|playwright-core)(\/|$)/;

const files = (readdirSync(SRC, { recursive: true }) as string[]).map((f) => join(SRC, f));

/** The file a local import names, or null for a package. */
function local(from: string, name: string): string | null {
  if (!name.startsWith(".") && !name.startsWith("@/")) return null;
  const base = name.startsWith("@/") ? join(SRC, name.slice(2)) : resolve(dirname(from), name);
  const tries = ["", ".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"].map((end) => base + end);
  return tries.find((f) => /\.(tsx?|[cm]?js)$/.test(f) && existsSync(f) && statSync(f).isFile()) ?? null;
}

/** What a file loads when it runs: transpiling first drops type-only imports. */
const read = new Map<string, string[]>();
function imports(file: string): string[] {
  let names = read.get(file);
  if (!names) {
    const code = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    names = ts.preProcessFile(code, true, true).importedFiles.map((i) => i.fileName);
    read.set(file, names);
  }
  return names;
}

function reachesPlaywright(entry: string): boolean {
  const seen = new Set([entry]);
  // A Set visits what is added to it while it is being walked.
  for (const file of seen) {
    for (const name of imports(file)) {
      if (PLAYWRIGHT.test(name)) return true;
      const next = local(file, name);
      if (next) seen.add(next);
    }
  }
  return false;
}

describe("browser test names (#996)", () => {
  const tests = files.filter((f) => f.endsWith(".test.ts"));

  it("every test that drives a browser is named *.browser.test.ts", () => {
    const misnamed = tests.filter((f) => !f.endsWith(".browser.test.ts") && reachesPlaywright(f));
    expect(misnamed.map((f) => relative(process.cwd(), f))).toEqual([]);
  }, 60_000);

  it("finds Playwright, directly and through a helper", () => {
    const account = join(SRC, "app/control/account/billing");
    expect(reachesPlaywright(join(SRC, "lib/render/fold.browser.test.ts"))).toBe(true);
    expect(imports(join(account, "test-support/harness.ts"))).toContain("playwright");
    expect(local(join(account, "pay-flow.browser.test.ts"), "./test-support/harness")).toBe(join(account, "test-support/harness.ts"));
  });
});
