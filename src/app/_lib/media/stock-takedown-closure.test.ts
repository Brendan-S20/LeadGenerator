/**
 * SR4 (docs/03 INV-29, "Ruling 2026-09-28 (sprint jj)"): the re-dress and the
 * notice path reach no billing code, by import closure. The scan parses with
 * the TypeScript compiler (comments and strings never count), follows value
 * imports and dynamic imports (a type-only import loads nothing at run
 * time), and imports nothing it scans.
 *
 *   1. The takedown logic (`stock-takedown.ts`) reaches nothing under
 *      `src/lib/providers/billing/` or `src/app/_lib/billing/`, and no
 *      `stripe` package: its one account fact, the stored subscription
 *      state, is injected.
 *   2. Its wiring, the stock CLI and the /ops withdraw writer reach nothing under
 *      `src/lib/providers/billing/` and no `stripe`; the wiring's own import
 *      from the app's billing store is `loadSubscription` alone, the stored
 *      status SR4 names as the source of `plan`.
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

interface ImportUse {
  readonly spec: string;
  readonly names: readonly string[];
}

function valueImports(file: string): ImportUse[] {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const out: ImportUse[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const clause = n.importClause;
      const named = clause?.namedBindings;
      const onlyTypes =
        clause?.isTypeOnly ||
        (clause !== undefined && !clause.name && named !== undefined && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly));
      if (!onlyTypes) {
        const names = named && ts.isNamedImports(named) ? named.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text) : ["*"];
        out.push({ spec: n.moduleSpecifier.text, names });
      }
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && !n.isTypeOnly) {
      out.push({ spec: n.moduleSpecifier.text, names: ["*"] });
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [first] = n.arguments;
      if (first && ts.isStringLiteralLike(first)) out.push({ spec: first.text, names: ["*"] });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function closureOf(root: string): { files: string[]; bare: string[] } {
  const seen = new Set<string>();
  const bare = new Set<string>();
  const queue = [root];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const { spec } of valueImports(file)) {
      const target = resolveLocal(file, spec);
      if (target) {
        if (!seen.has(target)) queue.push(target);
      } else if (!spec.startsWith(".") && !spec.startsWith("@/")) bare.add(spec);
    }
  }
  return { files: [...seen].map((f) => relative(REPO, f).split(sep).join("/")), bare: [...bare] };
}

const PROVIDER_BILLING = /^src\/lib\/providers\/billing\//;
const APP_BILLING = /^src\/app\/_lib\/billing\//;
const STRIPE = /^stripe(\/|$)/;

describe("SR4: the stock takedown reaches no billing code", () => {
  it("the logic module reaches no billing module and no stripe package", () => {
    const { files, bare } = closureOf(join(HERE, "stock-takedown.ts"));
    expect(files).toContain("src/app/_lib/photos/promote.ts");
    expect(files.filter((f) => PROVIDER_BILLING.test(f) || APP_BILLING.test(f))).toEqual([]);
    expect(bare.filter((b) => STRIPE.test(b))).toEqual([]);
  });

  it("the wiring, the stock CLI and the /ops withdraw writer reach no billing provider and no stripe package", () => {
    for (const root of ["stock-takedown-wiring.ts", "stock-cli.ts", "../ops/stock-write.ts"]) {
      const { files, bare } = closureOf(join(HERE, root));
      expect(files, root).toContain("src/app/_lib/media/stock-takedown.ts");
      expect(files.filter((f) => PROVIDER_BILLING.test(f)), root).toEqual([]);
      expect(bare.filter((b) => STRIPE.test(b)), root).toEqual([]);
    }
  });

  it("the wiring's own import from the app's billing store is loadSubscription alone", () => {
    const wiring = join(HERE, "stock-takedown-wiring.ts");
    const billing = valueImports(wiring).filter((u) => {
      const target = resolveLocal(wiring, u.spec);
      return target !== null && APP_BILLING.test(relative(REPO, target).split(sep).join("/"));
    });
    expect(billing).toEqual([{ spec: "@/app/_lib/billing/store", names: ["loadSubscription"] }]);
  });

  it("the scan sees a billing provider when one is reached (control)", () => {
    const { files } = closureOf(join(SRC, "app/_lib/accounts/customer-notices.ts"));
    expect(files.some((f) => PROVIDER_BILLING.test(f))).toBe(true);
  });
});
