/**
 * The isolation fence, as a test. ADR-0017 (security amendment), the sprint-l
 * compliance condition before the Vercel import.
 *
 * Isolation on the request path rests on every tenant-scoped store call taking
 * a required tenant key, not on RLS. A handful of functions deliberately read
 * across tenants for the operator console:
 *
 *   - the store list functions `listProspectSlugs`, `listSubscriptionSlugs`
 *     and `listInterestRecords`, and
 *   - every `Db` method named `listForOps` (providers/db/types.ts reserves
 *     that name for cross-tenant reads, and only that name).
 *
 * The fence: those symbols are imported, called or accessed only from
 *   - `src/app/_lib/ops/` (the operator console's loaders, behind OPS_TOKEN),
 *   - `src/lib/providers/db/` (the provider and its fake),
 *   - `scripts/` (operator tooling, never served),
 *   - test code (`*.test.ts`, `*.test.tsx`, and `*.suite.ts` shared test
 *     bodies, which this file also proves are imported only by tests),
 *   - and the store modules that define the three functions, each allowed
 *     exactly the symbols it defines or delegates to (DEFINERS below).
 *
 * A route, page, action or component that wants a cross-tenant list goes
 * through an ops loader, which sits behind the operator gate. Reaching for a
 * list function directly from anywhere else is how one customer's slug lands
 * on another customer's page.
 *
 * The scan parses every source file under src/ and scripts/ (plus root-level
 * config sources) with the TypeScript compiler and looks at identifiers and
 * computed member names, so a name in a comment or an ordinary string is not a
 * use and a name inside an import, a call, a destructure or a member access
 * is. It imports nothing it scans, so it cannot be its own violation.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const OPS_DIR = HERE;
const SRC = resolve(HERE, "../../..");
const REPO = resolve(SRC, "..");
const DB_DIR = join(SRC, "lib/providers/db");
const SCRIPTS_DIR = join(REPO, "scripts");

const FENCED = ["listProspectSlugs", "listSubscriptionSlugs", "listInterestRecords", "listForOps"] as const;
type Fenced = (typeof FENCED)[number];
const FENCED_SET: ReadonlySet<string> = new Set(FENCED);

/** Directories whose every file may use any fenced symbol. */
const ALLOWED_DIRS = [OPS_DIR, DB_DIR, SCRIPTS_DIR];

/**
 * The store modules that define the three list functions. Each may use only
 * the symbols listed: its own definition, the backend it delegates to, and
 * the one `listForOps` it wraps. Any other fenced symbol in these files fails.
 */
const DEFINERS: ReadonlyMap<string, ReadonlySet<Fenced>> = new Map<string, ReadonlySet<Fenced>>([
  [join(SRC, "app/_lib/sites/store.ts"), new Set<Fenced>(["listProspectSlugs"])],
  [join(SRC, "app/_lib/sites/files.ts"), new Set<Fenced>(["listProspectSlugs"])],
  [join(SRC, "app/_lib/sites/postgres.ts"), new Set<Fenced>(["listProspectSlugs", "listForOps"])],
  [join(SRC, "app/_lib/billing/store.ts"), new Set<Fenced>(["listSubscriptionSlugs", "listForOps"])],
  [join(SRC, "app/api/interest/store.ts"), new Set<Fenced>(["listInterestRecords", "listForOps"])],
  // The files backend of the INV-10 purge (ADR-0014 condition 2) enumerates
  // prospect directories to find expired previews. Its outputs are counts on
  // the cron route and slugs only on the operator's command line.
  [join(SRC, "app/_lib/sites/purge-files.ts"), new Set<Fenced>(["listProspectSlugs"])],
  // Issue #67: the files backend's in-process offer store implements the
  // table's listForOps; only src/app/_lib/ops/site-offers.ts calls it.
  [join(SRC, "app/_lib/site-offers/memory.ts"), new Set<Fenced>(["listForOps"])],
  // Issue #98: the files backend's in-process take-down request store
  // implements the table's listForOps; only src/app/_lib/ops/takedowns.ts calls it.
  [join(SRC, "app/_lib/takedown/memory.ts"), new Set<Fenced>(["listForOps"])],
]);

const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TEST_FILE = /\.test\.(ts|tsx)$/;
const SUITE_FILE = /\.suite\.(ts|tsx)$/;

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

/** Every file the fence covers: all of src/, all of scripts/, and root-level sources. */
function scannedSources(): string[] {
  const rootFiles = readdirSync(REPO)
    .map((name) => join(REPO, name))
    .filter((path) => statSync(path).isFile() && SOURCE_EXT.test(path));
  return [...listSources(SRC), ...listSources(SCRIPTS_DIR), ...rootFiles];
}

const inside = (target: string, dir: string) => target === dir || target.startsWith(dir + sep);

interface Use {
  symbol: Fenced;
  line: number;
  kind: "import" | "export" | "member access" | "destructure" | "declaration" | "reference";
}

function scriptKind(fileName: string): ts.ScriptKind {
  if (/\.tsx$/.test(fileName)) return ts.ScriptKind.TSX;
  if (/\.jsx$/.test(fileName)) return ts.ScriptKind.JSX;
  if (/\.(js|mjs|cjs)$/.test(fileName)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function kindOf(node: ts.Node): Use["kind"] {
  const parent = node.parent;
  if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) return "import";
  if (ts.isExportSpecifier(parent)) return "export";
  if (ts.isElementAccessExpression(parent)) return "member access";
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return "member access";
  if (ts.isBindingElement(parent)) return "destructure";
  if (
    (ts.isFunctionDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isVariableDeclaration(parent)) &&
    parent.name === node
  ) {
    return "declaration";
  }
  return "reference";
}

/**
 * Every use of a fenced symbol in `source`: identifiers (imports, re-exports,
 * calls, member access, destructures, declarations) and computed member names
 * written as string literals (`db.tenants["listForOps"]`). Comments are not
 * nodes, and ordinary strings are not identifiers, so neither counts.
 */
function fencedUses(fileName: string, source: string): Use[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKind(fileName));
  const uses: Use[] = [];
  const record = (symbol: string, node: ts.Node, kind: Use["kind"]) => {
    if (!FENCED_SET.has(symbol)) return;
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    uses.push({ symbol: symbol as Fenced, line, kind });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) record(node.text, node, kindOf(node));
    else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
      record(node.argumentExpression.text, node.argumentExpression, "member access");
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return uses;
}

/** Runtime and type import specifiers, for the suite-file check. */
function importSpecifiers(fileName: string, source: string): string[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKind(fileName));
  const specs: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specs.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const [first] = node.arguments;
      const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      if ((isImport || isRequire) && first && ts.isStringLiteralLike(first)) specs.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return specs;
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

const isTestCode = (file: string) => TEST_FILE.test(file) || SUITE_FILE.test(file);

/** The fenced symbols `file` may use, or "all". */
function allowanceFor(file: string): "all" | ReadonlySet<Fenced> {
  if (isTestCode(file) || ALLOWED_DIRS.some((dir) => inside(file, dir))) return "all";
  return DEFINERS.get(file) ?? new Set<Fenced>();
}

function fenceViolations(files: string[]): string[] {
  const out: string[] = [];
  for (const file of files) {
    const allowed = allowanceFor(file);
    if (allowed === "all") continue;
    for (const use of fencedUses(file, readFileSync(file, "utf8"))) {
      if (allowed.has(use.symbol)) continue;
      out.push(`${relative(REPO, file)}:${use.line} uses fenced symbol ${use.symbol} (${use.kind})`);
    }
  }
  return out;
}

const FENCE_MESSAGE =
  "The cross-tenant list surface (listProspectSlugs, listSubscriptionSlugs, listInterestRecords, " +
  "any Db listForOps) is fenced to src/app/_lib/ops/, src/lib/providers/db/, scripts/ and test files. " +
  "Go through an ops loader instead. Offending uses";

describe("the scanner itself", () => {
  const probe = "src/app/probe.ts";

  it("sees every real form of use, with its line", () => {
    const forms: [string, Use["kind"]][] = [
      ['import { listProspectSlugs } from "@/app/_lib/sites/store";', "import"],
      ['import { listSubscriptionSlugs as slugs } from "@/app/_lib/billing/store";', "import"],
      ['import {\n  type InterestRecord,\n  listInterestRecords,\n} from "@/app/api/interest/store";', "import"],
      ['export { listProspectSlugs } from "@/app/_lib/sites/store";', "export"],
      ['import * as sites from "@/app/_lib/sites/store";\nawait sites.listProspectSlugs();', "member access"],
      ["const rows = await db.tenants.listForOps();", "member access"],
      ["const rows = await db.subscriptions?.listForOps();", "member access"],
      ['const rows = await db.interest["listForOps"]();', "member access"],
      ["const rows = await db.interest[`listForOps`]();", "member access"],
      ["const { listForOps } = db.tenants;", "destructure"],
      ['const { listInterestRecords } = await import("@/app/api/interest/store");', "destructure"],
      ["const f = listProspectSlugs;", "reference"],
    ];
    for (const [source, kind] of forms) {
      const uses = fencedUses(probe, source);
      expect(uses.length, source).toBeGreaterThan(0);
      expect(
        uses.some((u) => u.kind === kind),
        source,
      ).toBe(true);
    }
    expect(fencedUses(probe, "\n\nawait db.tenants.listForOps();")).toEqual([{ symbol: "listForOps", line: 3, kind: "member access" }]);
  });

  it("parses .tsx, so a page or component is covered", () => {
    const tsx = 'import { listProspectSlugs } from "@/app/_lib/sites/store";\nexport default function P() { return <p>{String(listProspectSlugs)}</p>; }';
    expect(fencedUses("src/app/page.tsx", tsx).map((u) => u.symbol)).toEqual(["listProspectSlugs", "listProspectSlugs"]);
  });

  it("ignores comments, ordinary strings and longer names", () => {
    const source = [
      "// listProspectSlugs is fenced",
      "/** calls db.tenants.listForOps() */",
      "/* listSubscriptionSlugs */",
      'const label = "tenants.listForOps";',
      "const tpl = `listInterestRecords`;",
      "const listProspectSlugsCount = 1;",
      "db.tenants.listForOpsLater();",
    ].join("\n");
    expect(fencedUses(probe, source)).toEqual([]);
  });

  it("classifies allowed and fenced locations", () => {
    expect(allowanceFor(join(OPS_DIR, "prospects.ts"))).toBe("all");
    expect(allowanceFor(join(DB_DIR, "fake.ts"))).toBe("all");
    expect(allowanceFor(join(SCRIPTS_DIR, "import-prospect.ts"))).toBe("all");
    expect(allowanceFor(join(SRC, "app/anything.test.ts"))).toBe("all");
    expect(allowanceFor(join(SRC, "app/_lib/tenant-isolation.suite.ts"))).toBe("all");
    expect(allowanceFor(join(SRC, "app/control/ops/page.tsx"))).toEqual(new Set());
    expect(allowanceFor(join(SRC, "app/_lib/opsish/x.ts"))).toEqual(new Set());
    expect(allowanceFor(join(SRC, "app/_lib/billing/store.ts"))).toEqual(new Set(["listSubscriptionSlugs", "listForOps"]));
  });
});

describe("the fence covers the whole tree, so a pass is not vacuous", () => {
  const files = scannedSources();
  const has = (path: string) => files.includes(join(REPO, path));

  it("scans src/, scripts/ and root-level sources, pages and components included", () => {
    for (const path of ["src/middleware.ts", "src/app/_lib/ops/prospects.ts", "scripts/import-prospect.ts", "next.config.ts"]) {
      expect(has(path), path).toBe(true);
    }
    expect(files.some((f) => /\.tsx$/.test(f) && inside(f, join(SRC, "app")))).toBe(true);
  });

  it("finds the ops loaders' real uses of each store list function", () => {
    const usesIn = (path: string) => fencedUses(path, readFileSync(join(REPO, path), "utf8")).map((u) => u.symbol);
    expect(usesIn("src/app/_lib/ops/prospects.ts")).toContain("listProspectSlugs");
    expect(usesIn("src/app/_lib/ops/subscriptions.ts")).toContain("listSubscriptionSlugs");
    expect(usesIn("src/app/_lib/ops/interest.ts")).toContain("listInterestRecords");
    expect(usesIn("src/lib/providers/db/types.ts")).toContain("listForOps");
  });

  it("every DEFINERS entry exists and still uses each symbol it is allowed, so the list cannot rot into a hole", () => {
    for (const [file, symbols] of DEFINERS) {
      expect(existsSync(file), relative(REPO, file)).toBe(true);
      const used = new Set(fencedUses(file, readFileSync(file, "utf8")).map((u) => u.symbol));
      for (const symbol of symbols) expect(used.has(symbol), `${relative(REPO, file)} ${symbol}`).toBe(true);
    }
  });
});

describe("ADR-0017: the cross-tenant list surface stays behind the ops fence", () => {
  it("no file outside ops, providers/db, scripts and tests imports, calls or accesses a fenced symbol", () => {
    const violations = fenceViolations(scannedSources());
    expect(violations, `${FENCE_MESSAGE}:\n  ${violations.join("\n  ")}`).toEqual([]);
  });

  it("a planted import in an app route would fail, naming the file and the symbol", () => {
    const planted = join(SRC, "app/api/interest/route.ts");
    const source = 'import { listProspectSlugs } from "@/app/_lib/sites/store";\n';
    const uses = fencedUses(planted, source).filter((u) => !(allowanceFor(planted) as ReadonlySet<Fenced>).has(u.symbol));
    expect(uses.map((u) => `${relative(REPO, planted)}:${u.line} uses fenced symbol ${u.symbol} (${u.kind})`)).toEqual([
      "src/app/api/interest/route.ts:1 uses fenced symbol listProspectSlugs (import)",
    ]);
  });

  it("shared *.suite.ts test bodies are imported only by test files, so the test allowance is not a loophole", () => {
    const files = scannedSources();
    const suites = new Set(files.filter((f) => SUITE_FILE.test(f)));
    expect(suites.size).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      if (TEST_FILE.test(file)) continue;
      for (const spec of importSpecifiers(file, readFileSync(file, "utf8"))) {
        const target = resolveLocal(file, spec);
        if (target && suites.has(target)) offenders.push(`${relative(REPO, file)} imports ${relative(REPO, target)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
