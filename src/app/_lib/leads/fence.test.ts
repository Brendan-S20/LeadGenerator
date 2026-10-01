import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * LF7, the site_leads fence (docs/03, "Ruling 2026-10-01 (sprint ll1)", Part
 * 2, LF7, which also carries V5-N1, "We will not sell your quote requests or
 * share them with another business"). A compiler scan in the manner of
 * KK22-T1 (`src/app/_lib/sites/report-fence.test.ts`) pins the modules that
 * may read `Db.siteLeads` and `site_leads`.
 *
 * What counts as a use: any identifier among the fenced names (import, export,
 * call, member access, destructure, type, declaration), a computed member
 * written as a string, and the table's name as a string literal. Comments do
 * not count.
 *
 * Two rules:
 *   1. Only READERS may use a fenced name. Test code is exempt. The db
 *      provider directory is a reader as a whole: `Db.siteLeads` and its
 *      adapters live there (integrations-engineer, ADR-0028).
 *   2. Nothing on a FORBIDDEN path may use a fenced name, or import any module
 *      under `src/app/_lib/leads` but `contract.ts` (the form's constants,
 *      which read nothing): `src/lib/providers/outbound`, `src/lib/pipeline`,
 *      `src/lib/prompts`, `src/lib/render`, and every prospect, interest and
 *      suppression module.
 */

const SRC = resolve(process.cwd(), "src");
const REPO = resolve(SRC, "..");
const SCRIPTS = join(REPO, "scripts");

export const LEAD_NAMES = [
  "siteLeads",
  "SiteLeadsTable",
  "SITE_LEADS_TABLE",
  "LeadStore",
  "leadStore",
  "installLeadStore",
  "inMemoryLeadStore",
  "LeadInsert",
  "StoredLead",
  "LeadOwnerStore",
] as const;
const NAMES: ReadonlySet<string> = new Set(LEAD_NAMES);
const TABLE = "site_leads";

const LEADS_DIR = "src/app/_lib/leads";
const CONTRACT = `${LEADS_DIR}/contract.ts`;

/** Every module allowed to read site_leads, by repo path. */
const READERS: ReadonlySet<string> = new Set([
  `${LEADS_DIR}/store.ts`,
  `${LEADS_DIR}/eligibility.ts`,
  `${LEADS_DIR}/handler.ts`,
  `${LEADS_DIR}/counts.ts`,
  `${LEADS_DIR}/purge.ts`,
  // ll4: the owner's own requests (INV-27) and the operator's requester deletion.
  `${LEADS_DIR}/owner.ts`,
  `${LEADS_DIR}/requester-cli.ts`,
  // ll5: LF3 delivery, the first attempt and the 15-minute retry.
  `${LEADS_DIR}/delivery.ts`,
]);
const READER_DIRS = ["src/lib/providers/db"];

const FORBIDDEN_DIRS = ["src/lib/providers/outbound", "src/lib/pipeline", "src/lib/prompts", "src/lib/render"];
/** Any prospect, interest or suppression module, wherever it lives. */
const FORBIDDEN_SEGMENT = /(^|[/._-])(prospects?|interest|suppression|unsubscribe)([/._-]|$)/i;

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

export function leadUses(name: string, text: string): { symbol: string; line: number }[] {
  const sf = sourceFile(name, text);
  const out: { symbol: string; line: number }[] = [];
  const at = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && NAMES.has(node.text)) out.push({ symbol: node.text, line: at(node) });
    else if (ts.isStringLiteralLike(node) && (node.text.includes(TABLE) || (NAMES.has(node.text) && ts.isElementAccessExpression(node.parent)))) {
      out.push({ symbol: node.text, line: at(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

export function localImports(name: string, text: string, opts: { valuesOnly?: boolean } = {}): string[] {
  const sf = sourceFile(name, text);
  const specs: string[] = [];
  const typeOnly = (node: ts.ImportDeclaration | ts.ExportDeclaration): boolean => {
    if (ts.isExportDeclaration(node)) return node.isTypeOnly;
    const clause = node.importClause;
    if (!clause) return false;
    if (clause.isTypeOnly) return true;
    const named = clause.namedBindings;
    return !clause.name && named !== undefined && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly);
  };
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!(opts.valuesOnly && typeOnly(node))) specs.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      const [first] = node.arguments;
      if (first && ts.isStringLiteralLike(first)) specs.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  const out: string[] = [];
  for (const spec of specs) {
    let base: string;
    if (spec.startsWith("./") || spec.startsWith("../")) base = resolve(REPO, name, "..", spec);
    else if (spec.startsWith("@/")) base = resolve(SRC, spec.slice(2));
    else continue;
    const hit = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((c) => existsSync(c) && statSync(c).isFile());
    out.push(rel(hit ?? `${base}.ts`));
  }
  return out;
}

const forbidden = (path: string) =>
  FORBIDDEN_DIRS.some((d) => path === d || path.startsWith(`${d}/`)) || FORBIDDEN_SEGMENT.test(path.replace(/^src\//, ""));
const reader = (path: string) => READERS.has(path) || READER_DIRS.some((d) => path.startsWith(`${d}/`));
const leadsModule = (path: string) => path.startsWith(`${LEADS_DIR}/`) && path !== CONTRACT;

export function violationsIn(path: string, text: string): string[] {
  if (TEST_CODE.test(path)) return [];
  const out: string[] = [];
  const uses = leadUses(path, text);
  if (forbidden(path)) {
    for (const u of uses) out.push(`${path}:${u.line} reads site_leads (${u.symbol}) on a forbidden path`);
    for (const target of localImports(path, text)) {
      if (leadsModule(target)) out.push(`${path} imports ${target}, a lead module, on a forbidden path`);
    }
  } else if (!reader(path)) {
    for (const u of uses) out.push(`${path}:${u.line} reads site_leads (${u.symbol}) and is not a pinned reader`);
  }
  return out;
}

const scanned = () => [...listSources(SRC), ...listSources(SCRIPTS)];

describe("LF7: the site_leads fence", () => {
  it("the scanner sees every form of use, and ignores comments", () => {
    const probe = "src/app/probe.ts";
    for (const f of [
      'import { leadStore } from "@/app/_lib/leads/store";',
      "const n = await db.siteLeads.countAllSince(d);",
      'const n = await db["siteLeads"].countAllSince(d);',
      "const { siteLeads } = storeDb();",
      'const t = "site_leads";',
      'const q = `select * from site_leads`;',
      "type R = StoredLead;",
      "let s: LeadStore;",
    ]) {
      expect(leadUses(probe, f).length, f).toBeGreaterThan(0);
    }
    expect(leadUses(probe, "// db.siteLeads is fenced\n/* site_leads */\nconst siteLeadsCount = 1;")).toEqual([]);
  });

  it("catches a planted read on each forbidden path, the planted-import proof", () => {
    const direct = "export const n = (db: { siteLeads: { countAllSince(d: Date): Promise<number> } }) => db.siteLeads.countAllSince(new Date());\n";
    const viaModule = 'import { ownerWeeklyCounts } from "@/app/_lib/leads/counts";\nexport const f = ownerWeeklyCounts;\n';
    for (const path of [
      "src/lib/providers/outbound/planted.ts",
      "src/lib/pipeline/planted.ts",
      "src/lib/prompts/planted.ts",
      "src/lib/render/planted.ts",
      "src/app/_lib/ops/prospects.ts",
      "src/app/_lib/ops/interest.ts",
      "src/app/api/interest/route.ts",
      "src/app/_lib/suppression/store.ts",
      "src/app/api/unsubscribe/route.ts",
      "src/app/control/ops/prospects/[slug]/page.tsx",
    ]) {
      expect(violationsIn(path, direct).length, path).toBeGreaterThan(0);
      expect(violationsIn(path, viaModule), path).toEqual([`${path} imports src/app/_lib/leads/counts.ts, a lead module, on a forbidden path`]);
    }
    // The form's constants are importable by the renderer; they read nothing.
    expect(violationsIn("src/lib/render/planted.ts", 'import { LEAD_FORM_INERT_OPEN } from "@/app/_lib/leads/contract";\nexport const s = LEAD_FORM_INERT_OPEN;\n')).toEqual([]);
    // An unlisted module elsewhere is refused; a pinned reader and the db provider are not.
    expect(violationsIn("src/app/_lib/billing/planted.ts", direct).length).toBeGreaterThan(0);
    expect(violationsIn("src/app/_lib/leads/counts.ts", direct)).toEqual([]);
    expect(violationsIn("src/lib/providers/db/site-leads-postgres.ts", direct)).toEqual([]);
  });

  it("the tree holds", () => {
    const violations = scanned().flatMap((abs) => violationsIn(rel(abs), readFileSync(abs, "utf8")));
    expect(violations).toEqual([]);
  });

  it("every pinned reader exists and still reads site_leads, so the list cannot go stale", () => {
    for (const path of READERS) {
      const abs = join(REPO, path);
      expect(existsSync(abs), path).toBe(true);
      expect(leadUses(path, readFileSync(abs, "utf8")).length, `${path} no longer reads site_leads; drop it from READERS`).toBeGreaterThan(0);
    }
    // contract.ts stays free of every fenced name, which is what lets the renderer import it.
    expect(leadUses(CONTRACT, readFileSync(join(REPO, CONTRACT), "utf8"))).toEqual([]);
  });

  it("the /_lead route's value-import closure never reaches outbound mail, suppression or interest", () => {
    const seen = new Set<string>();
    const queue = ["src/app/site/%5Flead/route.ts"];
    while (queue.length > 0) {
      const path = queue.shift() as string;
      if (seen.has(path) || !existsSync(join(REPO, path))) continue;
      seen.add(path);
      queue.push(...localImports(path, readFileSync(join(REPO, path), "utf8"), { valuesOnly: true }));
    }
    // `normalizeEmail` is the one pure function under outbound (no imports, no
    // send); every other outbound module, and any suppression or interest
    // module, is refused.
    const bad = [...seen].filter(
      (p) => (p.startsWith("src/lib/providers/outbound/") && p !== "src/lib/providers/outbound/normalize.ts") || /suppression|interest/.test(p),
    );
    expect(bad).toEqual([]);
    // The check bites: a planted import of the outbound send path is caught.
    expect(localImports("src/app/_lib/leads/handler.ts", 'import { send } from "@/lib/providers/outbound/send";', { valuesOnly: true })).toEqual([
      "src/lib/providers/outbound/send.ts",
    ]);
    expect(seen.has("src/app/_lib/leads/handler.ts")).toBe(true);
  });
});
