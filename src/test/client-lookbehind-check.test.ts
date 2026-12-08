import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Issue #513: the build check that keeps regex lookbehind out of client
 * chunks. The check itself runs on the real build output as part of
 * `npm run build` (the build Vercel runs on every deploy); these tests prove
 * the script fails on a lookbehind, passes clean output, and cannot pass by
 * checking nothing.
 */
const SCRIPT = join(process.cwd(), "scripts/check-client-lookbehind.mjs");
const dirs: string[] = [];

function scratch(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "lookbehind-"));
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) {
    const full = join(dir, name);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

function run(dir: string) {
  return spawnSync(process.execPath, [SCRIPT, dir], { encoding: "utf8" });
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("client lookbehind build check (#513)", () => {
  it("fails on a negative lookbehind in a regex literal", () => {
    const r = run(scratch({ "chunks/app/control/account/page-1.js": 'let a=/(?<![\\w])x/;' }));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("chunks/app/control/account/page-1.js");
  });

  it("fails on a positive lookbehind built from a string", () => {
    const r = run(scratch({ "chunks/a.js": 'RegExp("(?<=\\\\b(?:rated)\\\\s)[A-F]")' }));
    expect(r.status).toBe(1);
  });

  it("passes clean output, including named groups and lookaheads", () => {
    const r = run(scratch({ "chunks/a.js": 'let a=/(?<host>x)(?=y)(?!z)/;', "chunks/b.js": "let b=1;" }));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("2 client files checked");
  });

  it("fails when there is no build output to check", () => {
    expect(run(join(tmpdir(), "lookbehind-missing-dir-513")).status).toBe(1);
    expect(run(scratch({ "chunks/a.css": "a{}" })).status).toBe(1);
  });

  it("is wired into the build Vercel runs", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { scripts: { build: string } };
    expect(pkg.scripts.build).toMatch(/^next build && node scripts\/check-client-lookbehind\.mjs$/);
  });

  it("keeps the town form's limits in an import-free module", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/schemas/town-evidence-limits.ts"), "utf8");
    expect(src).not.toMatch(/^\s*import\s/m);
    const copy = readFileSync(join(process.cwd(), "src/app/_lib/accounts/town-evidence-copy.ts"), "utf8");
    expect(copy).not.toContain('from "@/lib/schemas/site"');
  });
});
