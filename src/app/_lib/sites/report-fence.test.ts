import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * KK22-T1, the reader fence (docs/03, "Ruling 2026-09-30 (sprint kk22)",
 * flagged item 2): the owner's report that a fact is wrong, and its note, are
 * read only by the modules pinned below. The use promise "only to check the
 * facts" holds only while this scan holds.
 *
 * What counts as reading the report table: any use (import, export, call,
 * member access, destructure, declaration, reference, or a computed member
 * name written as a string) of the report accessor's names, and the table's
 * name as a string literal. Parsed with the TypeScript compiler, like the
 * ADR-0017 list fence (`src/app/_lib/ops/fence.test.ts`): a name in a comment
 * is not a use.
 *
 * Two rules:
 *   1. Only READERS may use a fenced name, each file named exactly. Test code
 *      is exempt, as in the ADR-0017 fence.
 *   2. Nothing under a FORBIDDEN path may use a fenced name, or import a
 *      module that reads the report as behavior (the step's logic, the ops
 *      loaders, the CLI), whatever the allowlist says. `attestations.ts`
 *      itself may be imported (it defines the confirmation rows too; the
 *      regenerate's KK6-F5 check reads those), because rule 1 still holds
 *      the importer to confirmations only.
 */

const SRC = resolve(process.cwd(), "src");
const REPO = resolve(SRC, "..");
const SCRIPTS = join(REPO, "scripts");

/** The report accessor's names and the table's. */
export const REPORT_NAMES = [
  "corrections",
  "factCorrections",
  "openCorrections",
  "FactCorrectionsTable",
  "FactCorrectionRecord",
  "FactCorrectionInsert",
  "FactCorrectionResolutionAct",
  "FACT_CORRECTIONS_TABLE",
  "reportFacts",
  "reportFactsAction",
] as const;
const NAMES: ReadonlySet<string> = new Set(REPORT_NAMES);
const TABLE = "fact_corrections";

/** Every module allowed to read the report, by path from the repo root. */
const READERS: ReadonlySet<string> = new Set([
  // The Db providers and their contract.
  "src/lib/providers/db/types.ts",
  "src/lib/providers/db/index.ts",
  "src/lib/providers/db/fact-confirm.ts",
  "src/lib/providers/db/fact-confirm-contract.ts",
  "src/lib/providers/db/fact-confirm-fake.ts",
  "src/lib/providers/db/fact-confirm-postgres.ts",
  "src/lib/providers/db/fake.ts",
  "src/lib/providers/db/postgres.ts",
  // The attestations store and its operator CLI (`scripts/fact-corrections.ts` only wraps the CLI).
  "src/app/_lib/sites/attestations.ts",
  "src/app/_lib/sites/attestations-cli.ts",
  // The report action: the step's logic and the account page's server action.
  "src/app/_lib/accounts/fact-confirm.ts",
  "src/app/control/account/actions.ts",
  "src/app/control/account/page.tsx",
  "src/app/control/account/view.tsx",
  // The ops read helpers.
  "src/app/_lib/ops/dashboard.ts",
  "src/app/control/ops/_components/dashboard-sections.tsx",
  // Issue #99, ADR-0039: the operator resolves a report in the browser, and a
  // fact edit may answer one. The edit rules, the write handler, the page's
  // loader and its section; none plans, renders or serves a page.
  "src/app/_lib/ops/fact-edit.ts",
  "src/app/_lib/ops/fact-edit-write.ts",
  "src/app/_lib/ops/fact-edit-view.ts",
  "src/app/control/ops/prospects/[slug]/fact-edit-section.tsx",
  // Its screenshot script seeds and resolves one report in a temp files store.
  "scripts/screenshot-fact-edits.tsx",
  // Issue #118, ADR-0041: its screenshot script renders the owner's step with a no-op report action.
  "scripts/screenshot-fact-drafts.tsx",
]);

/** Modules that read the report as behavior; a forbidden path may not import one. */
const BEHAVIOR_READERS: ReadonlySet<string> = new Set([
  "src/app/_lib/accounts/fact-confirm.ts",
  "src/app/_lib/sites/attestations-cli.ts",
  "src/app/_lib/ops/dashboard.ts",
  "src/app/control/ops/_components/dashboard-sections.tsx",
  "src/app/control/account/actions.ts",
  "src/app/_lib/ops/fact-edit.ts",
  "src/app/_lib/ops/fact-edit-write.ts",
  "src/app/_lib/ops/fact-edit-view.ts",
]);

/** Where the report may never be read: planning, writing, gating, rendering, serving, generating, promoting. */
const FORBIDDEN_DIRS = ["src/lib/pipeline", "src/lib/prompts", "src/lib/render", "src/app/site"];
const FORBIDDEN_FILES = new Set([
  // The generation and promote paths in src/app/_lib/sites, and the promote itself.
  "src/app/_lib/sites/generate.ts",
  "src/app/_lib/sites/candidate.ts",
  "src/app/_lib/sites/regenerate.ts",
  "src/app/_lib/sites/facts-confirmed.ts",
  "src/app/_lib/sites/render.ts",
  "src/app/_lib/sites/served-gate.ts",
  "src/app/_lib/sites/inputs.ts",
  "src/app/_lib/sites/first-generation-photos.ts",
  "src/app/_lib/sites/provider-bootstrap.ts",
  "src/app/_lib/sites/fixture-contract.ts",
  "src/app/_lib/sites/store.ts",
  "src/app/_lib/sites/files.ts",
  "src/app/_lib/sites/postgres.ts",
  "src/app/_lib/sites/promote-tables.ts",
  "src/app/_lib/sites/pages.ts",
  "src/app/_lib/photos/promote.ts",
  "src/app/_lib/media/stock-takedown.ts",
]);

const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TEST_CODE = /\.(test|suite)\.(ts|tsx)$/;

function listSources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listSources(path);
    return SOURCE.test(name) ? [path] : [];
  });
}

const rel = (abs: string) => relative(REPO, abs).split(sep).join("/");

function sourceFile(name: string, text: string): ts.SourceFile {
  const kind = /\.tsx$/.test(name) ? ts.ScriptKind.TSX : /\.jsx?$/.test(name) ? ts.ScriptKind.JSX : ts.ScriptKind.TS;
  return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, kind);
}

/** Every use of a report name, or the table's name as a string, with its line. */
export function reportUses(name: string, text: string): { symbol: string; line: number }[] {
  const sf = sourceFile(name, text);
  const out: { symbol: string; line: number }[] = [];
  const at = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && NAMES.has(node.text)) out.push({ symbol: node.text, line: at(node) });
    else if (ts.isStringLiteralLike(node) && (node.text === TABLE || (NAMES.has(node.text) && ts.isElementAccessExpression(node.parent)))) {
      out.push({ symbol: node.text, line: at(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Local import targets, as repo paths. */
export function localImports(name: string, text: string, from: string): string[] {
  const sf = sourceFile(name, text);
  const specs: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specs.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [first] = node.arguments;
      if (first && ts.isStringLiteralLike(first)) specs.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  const out: string[] = [];
  for (const spec of specs) {
    let base: string;
    if (spec.startsWith("./") || spec.startsWith("../")) base = resolve(REPO, from, "..", spec);
    else if (spec.startsWith("@/")) base = resolve(SRC, spec.slice(2));
    else continue;
    const hit = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((c) => existsSync(c) && statSync(c).isFile());
    out.push(rel(hit ?? `${base}.ts`));
  }
  return out;
}

const forbidden = (path: string) => FORBIDDEN_FILES.has(path) || FORBIDDEN_DIRS.some((d) => path === d || path.startsWith(`${d}/`));

/** The violations in one file, `path` relative to the repo. */
export function violationsIn(path: string, text: string): string[] {
  if (TEST_CODE.test(path)) return [];
  const out: string[] = [];
  const uses = reportUses(path, text);
  if (forbidden(path)) {
    for (const u of uses) out.push(`${path}:${u.line} reads the report (${u.symbol}) on a forbidden path`);
    for (const target of localImports(path, text, path)) {
      if (BEHAVIOR_READERS.has(target)) out.push(`${path} imports ${target}, which reads the report, on a forbidden path`);
    }
  } else if (!READERS.has(path)) {
    for (const u of uses) out.push(`${path}:${u.line} reads the report (${u.symbol}) and is not a pinned reader`);
  }
  return out;
}

function scanned(): string[] {
  return [...listSources(SRC), ...listSources(SCRIPTS)];
}

describe("KK22-T1: the report reader fence", () => {
  it("the scanner sees every form of use, and ignores comments and longer names", () => {
    const probe = "src/app/probe.ts";
    const forms = [
      'import { openCorrections } from "@/app/_lib/sites/attestations";',
      "const rows = await store.corrections.listBySlug(slug);",
      "const rows = await db.factCorrections?.listBySlug(slug);",
      'const rows = await store["corrections"].listBySlug(slug);',
      "const { corrections } = attestationStoreFor()!;",
      'const t = "fact_corrections";',
      "type R = FactCorrectionRecord;",
      "await reportFacts(slug, input);",
    ];
    for (const f of forms) expect(reportUses(probe, f).length, f).toBeGreaterThan(0);
    const quiet = ["// store.corrections is read by the CLI", "/* fact_corrections */", "const correctionsCount = 1;", "store.attestations.listBySlug(slug);"].join("\n");
    expect(reportUses(probe, quiet)).toEqual([]);
  });

  it("catches a planted import on each forbidden path", () => {
    const planted = 'import { openCorrections } from "@/app/_lib/sites/attestations";\nexport const n = openCorrections([]).length;\n';
    for (const path of ["src/lib/render/planted.ts", "src/lib/pipeline/planted.ts", "src/lib/prompts/planted.ts", "src/app/site/planted.tsx", "src/app/_lib/sites/regenerate.ts", "src/app/_lib/photos/promote.ts"]) {
      expect(violationsIn(path, planted).length, path).toBeGreaterThan(0);
    }
    // A forbidden path may not reach the report through a module that reads it, either.
    const viaLoader = 'import { loadFactsGate } from "@/app/_lib/accounts/fact-confirm";\nexport const g = loadFactsGate;\n';
    expect(violationsIn("src/lib/render/planted.ts", viaLoader)).toEqual([
      "src/lib/render/planted.ts imports src/app/_lib/accounts/fact-confirm.ts, which reads the report, on a forbidden path",
    ]);
    // An unlisted module elsewhere is refused too; a pinned reader is not.
    expect(violationsIn("src/app/_lib/billing/planted.ts", planted).length).toBeGreaterThan(0);
    expect(violationsIn("src/app/_lib/ops/dashboard.ts", planted)).toEqual([]);
  });

  it("the tree holds: only the pinned readers read the report, and no forbidden path reaches it", () => {
    const violations = scanned().flatMap((abs) => violationsIn(rel(abs), readFileSync(abs, "utf8")));
    expect(violations).toEqual([]);
  });

  it("every pinned reader exists and still reads the report, so the list cannot go stale silently", () => {
    for (const path of READERS) {
      const abs = join(REPO, path);
      expect(existsSync(abs), path).toBe(true);
      expect(reportUses(path, readFileSync(abs, "utf8")).length, `${path} no longer reads the report; drop it from READERS`).toBeGreaterThan(0);
    }
  });
});
