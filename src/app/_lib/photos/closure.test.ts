/**
 * Two structural pins for slice B, by import closure. The scan parses with the
 * TypeScript compiler (so comments and strings never count), follows value
 * imports only (a type-only import loads nothing at run time), and imports
 * nothing it scans.
 *
 *   1. The promote makes no model call (ADR-0019 decision 6: "approve
 *      re-dresses in the same run, with no model call"). Its closure reaches
 *      no model provider, no prompt, no pipeline stage that calls a model, no
 *      provider registry a model is fetched from, and not the generation
 *      path. `promote.test.ts` proves the same thing at run time with a
 *      model provider that fails the test when touched.
 *   2. The two owner photo emails are transactional (INV-8): the email
 *      module's closure reaches nothing in the outbound tree.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, "../../..");
const REPO = resolve(SRC, "..");

function resolveLocal(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("./") || spec.startsWith("../")) base = resolve(dirname(fromFile), spec);
  else if (spec.startsWith("@/")) base = resolve(SRC, spec.slice(2));
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function valueImports(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const specs: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const clause = n.importClause;
      const named = clause?.namedBindings;
      const onlyTypes =
        clause?.isTypeOnly ||
        (clause !== undefined && !clause.name && named !== undefined && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly));
      if (!onlyTypes) specs.push(n.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && !n.isTypeOnly) {
      specs.push(n.moduleSpecifier.text);
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [first] = n.arguments;
      if (first && ts.isStringLiteralLike(first)) specs.push(first.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return specs;
}

function closureOf(root: string): string[] {
  const seen = new Set<string>();
  const queue = [root];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of valueImports(file)) {
      const target = resolveLocal(file, spec);
      if (target && !seen.has(target)) queue.push(target);
    }
  }
  return [...seen].map((f) => relative(REPO, f).split(sep).join("/"));
}

const PROMOTE = join(HERE, "promote.ts");
const EMAIL = join(HERE, "email.ts");

const MODEL_REACH = [
  /^src\/lib\/providers\/models\//,
  /^src\/lib\/providers\/index\.ts$/,
  /^src\/lib\/prompts\//,
  /^src\/lib\/pipeline\/run\.ts$/,
  /^src\/app\/_lib\/sites\/generate\.ts$/,
  /^src\/app\/_lib\/sites\/provider-bootstrap\.ts$/,
];

describe("the promote's import closure reaches no model", () => {
  it("is not vacuous: it reaches the renderer, the QA gate and the site store it swaps", () => {
    const files = closureOf(PROMOTE);
    expect(files).toEqual(expect.arrayContaining(["src/lib/render/html.ts", "src/lib/pipeline/qa.ts", "src/lib/pipeline/qa-rendered.ts", "src/app/_lib/sites/render.ts"]));
  });

  it("names no model provider, prompt, generation stage or provider registry", () => {
    const hits = closureOf(PROMOTE).filter((f) => MODEL_REACH.some((re) => re.test(f)));
    expect(hits, `the promote reaches:\n  ${hits.join("\n  ")}`).toEqual([]);
  });

  it("the scan bites: the generation path is caught", () => {
    const hits = closureOf(join(SRC, "app/_lib/sites/generate.ts")).filter((f) => MODEL_REACH.some((re) => re.test(f)));
    expect(hits.length).toBeGreaterThan(0);
  });
});

describe("the owner photo emails are transactional (INV-8)", () => {
  it("the email module reaches nothing in the outbound tree", () => {
    const hits = closureOf(EMAIL).filter((f) => f.startsWith("src/lib/providers/outbound/"));
    expect(hits).toEqual([]);
    expect(closureOf(EMAIL)).toContain("src/app/_lib/photos/copy.ts");
  });

  it("the scan bites: the outbound compose path is caught", () => {
    const hits = closureOf(join(SRC, "lib/providers/outbound/index.ts")).filter((f) => f.startsWith("src/lib/providers/outbound/"));
    expect(hits.length).toBeGreaterThan(0);
  });
});
