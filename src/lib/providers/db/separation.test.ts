/**
 * The database provider's boundary, as a test. ADR-0005, ADR-0017.
 *
 *   1. supabase-js is imported by exactly one file in the repository:
 *      `src/lib/providers/db/client.ts`.
 *   2. No `"use client"` module and no middleware reaches `providers/db`
 *      through any chain of runtime imports (type-only imports are erased
 *      and do not count). This is the static half of the server-only guard;
 *      `guard.ts` is the runtime half.
 *   3. Neither SUPABASE_URL nor SUPABASE_SERVICE_ROLE_KEY is read under a
 *      NEXT_PUBLIC_ name anywhere, and `.env.example` documents the
 *      server-only names.
 *
 * This file reads source text and imports nothing it scans, so it cannot be
 * its own violation.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const DB_DIR = HERE;
const SRC = resolve(HERE, "../../..");
const REPO = resolve(SRC, "..");
const THIS_FILE = fileURLToPath(import.meta.url);
const CLIENT_FILE = join(DB_DIR, "client.ts");
const MIDDLEWARE = [join(SRC, "middleware.ts"), join(REPO, "middleware.ts")].filter((f) => existsSync(f));

const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

function listSources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...listSources(path));
    else if (SOURCE_EXT.test(name)) out.push(path);
  }
  return out;
}

/** Everything a scan covers: src, scripts, supabase, and root-level config files. */
function repoSources(): string[] {
  const roots = [SRC, join(REPO, "scripts"), join(REPO, "supabase")];
  const rootFiles = readdirSync(REPO)
    .map((name) => join(REPO, name))
    .filter((path) => statSync(path).isFile() && SOURCE_EXT.test(path));
  return [...roots.flatMap(listSources), ...rootFiles];
}

const IMPORT_PATTERNS = [
  /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\bvi\.mock\s*\(\s*['"]([^'"]+)['"]/g,
];

/** Statements erased at compile time: `import type ...` and `export type ...`. */
const TYPE_ONLY = /\b(?:import|export)\s+type\s[^;]*?\bfrom\s*['"][^'"]+['"]/g;

function specifiers(source: string, runtimeOnly: boolean): string[] {
  const text = runtimeOnly ? source.replace(TYPE_ONLY, "") : source;
  const found: string[] = [];
  for (const pattern of IMPORT_PATTERNS) for (const m of text.matchAll(pattern)) if (m[1]) found.push(m[1]);
  return found;
}

function resolveLocal(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("./") || spec.startsWith("../")) base = resolve(dirname(fromFile), spec);
  else if (spec.startsWith("@/")) base = resolve(SRC, spec.slice(2));
  else if (spec.startsWith("src/")) base = resolve(REPO, spec);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const inside = (target: string, dir: string) => target === dir || target.startsWith(dir + sep);

/** The first runtime import chain from `root` into `dir`, or null. */
function chainInto(root: string, dir: string): string[] | null {
  const parent = new Map<string, string | null>([[root, null]]);
  const queue = [root];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (inside(file, dir)) {
      const chain: string[] = [];
      for (let at: string | null = file; at; at = parent.get(at) ?? null) chain.unshift(relative(REPO, at));
      return chain;
    }
    for (const spec of specifiers(readFileSync(file, "utf8"), true)) {
      const next = resolveLocal(file, spec);
      if (next && !parent.has(next)) {
        parent.set(next, file);
        queue.push(next);
      }
    }
  }
  return null;
}

// A "use client" directive preceded only by whitespace, line comments and
// block comments. Every alternative starts on a different character and each
// matches in exactly one way: the block comment body is the unrolled
// [^*]*\*+(?:[^/*][^*]*\*+)*, which cannot run past the comment's first
// closing star-slash. The earlier lazy [\s\S]*? body could stretch one comment
// over any later closer, so a header followed by n comments had 2^n parses to
// reject (offers.ts, kk21: over 20 s at 3551964), and it accepted code
// sandwiched between two comments.
const USE_CLIENT = /^(?:\s|\/\/[^\n]*\n|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/)*['"]use client['"]/;

describe("the scanners themselves", () => {
  it("type-only imports are erased; every runtime form is kept", () => {
    const source = [
      'import type { Db } from "@/lib/providers/db/types";',
      'import type {\n  Db,\n} from "@/lib/providers/db";',
      'export type { Db } from "./db/types";',
      'import { fakeDb } from "@/lib/providers/db";',
      'const m = await import("@/lib/providers/db/postgres");',
      'export { postgresDb } from "./postgres";',
    ].join("\n");
    expect(specifiers(source, true)).toEqual(["@/lib/providers/db", "./postgres", "@/lib/providers/db/postgres"]);
    expect(specifiers(source, false)).toHaveLength(6);
  });

  it("finds a real chain when one exists, so a pass below is not vacuous", () => {
    expect(chainInto(join(DB_DIR, "index.ts"), CLIENT_FILE)).toEqual([
      "src/lib/providers/db/index.ts",
      "src/lib/providers/db/postgres.ts",
      "src/lib/providers/db/client.ts",
    ]);
    expect(chainInto(join(DB_DIR, "types.ts"), CLIENT_FILE)).toBeNull();
  });

  it("recognizes a use client directive after comments, and nothing else", () => {
    expect(USE_CLIENT.test('// note\n/* block */\n"use client";\nimport x from "y";')).toBe(true);
    expect(USE_CLIENT.test('import x from "y";\n"use client";')).toBe(false);
  });

  it("finds a real directive after a header and many comments, in either quote", () => {
    const lead = "/**\n * Header.\n * More header, with a * star and a / slash.\n **/\n\n/* a */ // b\n/***/\n/* x ** y */\n";
    expect(USE_CLIENT.test(`${lead}"use client";\nexport const x = 1;`)).toBe(true);
    expect(USE_CLIENT.test(`${lead}'use client';\nexport const x = 1;`)).toBe(true);
  });

  it("does not count a directive inside a comment, or one after code", () => {
    expect(USE_CLIENT.test('/* "use client" */\nexport const x = 1;')).toBe(false);
    expect(USE_CLIENT.test('/**\n * "use client"\n */\nexport const x = 1;')).toBe(false);
    expect(USE_CLIENT.test('// "use client"\nexport const x = 1;')).toBe(false);
    expect(USE_CLIENT.test('/* unterminated "use client"')).toBe(false);
    // A block comment ends at its first `*/`; the code between two comments is not skippable.
    expect(USE_CLIENT.test('/* a */ const x = 1; /* b */\n"use client";')).toBe(false);
  });

  it("stays linear on a long header followed by many whitespace-separated comments (offers.ts, kk21)", () => {
    const header = `/**\n${Array.from({ length: 60 }, (_, i) => ` * Header line ${i}, a sentence of ordinary length.\n`).join("")} */\n`;
    const notes = Array.from({ length: 24 }, (_, i) => `\n/** note ${i} */\n// line ${i}\n`).join("");
    const source = `${header}${notes}\nexport const x = 1;\n`;
    const started = performance.now();
    const found = USE_CLIENT.test(source);
    const elapsed = performance.now() - started;
    expect(found).toBe(false);
    expect(elapsed).toBeLessThan(50);
  });
});

describe("ADR-0005: supabase-js lives in providers/db/client.ts and nowhere else", () => {
  it("client.ts is the one importer", () => {
    const importers = repoSources()
      .filter((file) => file !== THIS_FILE)
      .filter((file) => specifiers(readFileSync(file, "utf8"), false).some((spec) => spec.startsWith("@supabase/")))
      .map((file) => relative(REPO, file));
    expect(importers).toEqual(["src/lib/providers/db/client.ts"]);
  });

  it("the interface files name no vendor type", () => {
    for (const name of ["types.ts", "index.ts", "fake.ts", "errors.ts", "rules.ts", "log.ts", "guard.ts", "postgres.ts", "photos-postgres.ts", "photos-fake.ts", "ops-accounts-postgres.ts"]) {
      const source = readFileSync(join(DB_DIR, name), "utf8");
      expect(source, name).not.toMatch(/\bSupabaseClient\b|\bPostgrestError\b|\bPostgrestResponse\b|\bPostgrestSingleResponse\b/);
    }
  });
});

describe("ADR-0017: no client bundle or middleware reaches providers/db", () => {
  const clientModules = listSources(SRC).filter((file) => /\.(tsx?|jsx?)$/.test(file) && USE_CLIENT.test(readFileSync(file, "utf8")));

  it("finds the client modules and the middleware to check", () => {
    expect(clientModules.length).toBeGreaterThan(0);
    expect(MIDDLEWARE.length).toBeGreaterThan(0);
  });

  it('no "use client" module imports providers/db, directly or through any chain', () => {
    const chains = clientModules.map((file) => chainInto(file, DB_DIR)).filter((chain): chain is string[] => chain !== null);
    expect(chains).toEqual([]);
  });

  it("middleware does not import providers/db, directly or through any chain", () => {
    const chains = MIDDLEWARE.map((file) => chainInto(file, DB_DIR)).filter((chain): chain is string[] => chain !== null);
    expect(chains).toEqual([]);
  });
});

describe("ADR-0017: the database env names are never NEXT_PUBLIC_", () => {
  // Assembled from parts so this file's own text is not a match.
  const PUBLIC = "NEXT" + "_PUBLIC_";
  const publicSupabaseRead = new RegExp(`process\\.env(?:\\.|\\[\\s*['"])${PUBLIC}SUPABASE`);
  const publicSecretName = new RegExp(`${PUBLIC}[A-Z0-9_]*(?:SERVICE_ROLE|SECRET)`);
  /** The guard names these to refuse them; its tests name them to prove it. */
  const NAMES_ALLOWED = new Set([join(DB_DIR, "guard.ts"), join(DB_DIR, "guard.test.ts"), join(DB_DIR, "client.test.ts")]);

  it("no source reads a NEXT_PUBLIC_ Supabase variable from process.env", () => {
    const hits = repoSources()
      .filter((file) => publicSupabaseRead.test(readFileSync(file, "utf8")))
      .map((file) => relative(REPO, file));
    expect(hits).toEqual([]);
  });

  it("no source names a NEXT_PUBLIC_ service-role or secret variable, outside the guard that refuses one", () => {
    const hits = repoSources()
      .filter((file) => file !== THIS_FILE && !NAMES_ALLOWED.has(file))
      .filter((file) => publicSecretName.test(readFileSync(file, "utf8")))
      .map((file) => relative(REPO, file));
    expect(hits).toEqual([]);
  });

  it(".env.example documents the server-only names and no NEXT_PUBLIC_ Supabase variable", () => {
    const lines = readFileSync(join(REPO, ".env.example"), "utf8")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#"));
    expect(lines.some((line) => /^SUPABASE_URL=/.test(line))).toBe(true);
    expect(lines.some((line) => /^SUPABASE_SERVICE_ROLE_KEY=/.test(line))).toBe(true);
    expect(lines.filter((line) => line.startsWith(`${PUBLIC}SUPABASE`))).toEqual([]);
  });
});
