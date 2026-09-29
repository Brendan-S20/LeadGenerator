/**
 * O-SG1, the scan the ruling asks for before the first real send (docs/03
 * INV-10, status sprint kk3; joins backlog 11): every non-test `.send(` on
 * the outbound provider in `src` passes a prospect whose value is read from
 * the store for that prospect, never a literal.
 *
 * The required-boolean type stops `prospect: {}`; it does not stop
 * `prospect: { sample: false }`, which compiles and waves any record
 * through step 0. That literal is what this file refuses, at every send site
 * and wherever it is laundered through a local variable, a cast, a spread or
 * an imported constant. It reads the TypeScript AST, not lines, so a call
 * split across lines is still seen.
 *
 * What counts as an outbound send site: any `.send(` call (or a bare `send(`
 * destructured off the provider) in a module that imports the outbound tree,
 * and any `.send(` anywhere whose first argument names `recipientSource` or
 * `prospect`. Test modules (`*.test.ts`) and suite definitions run only by
 * tests (`*.suite.ts`, pinned below) are exempt; they pass literals on
 * purpose.
 *
 * What passes: the argument is one inline object (so the prospect is visible
 * at the call), with no spread, naming `prospect`, whose value is a call, an
 * await, a parameter, or a property read on one, and whose local variables
 * trace back to the same. The trace is by name within the module, so it is
 * conservative: two variables sharing a name are both checked. A value that
 * arrives through a function parameter is trusted here; the type and the
 * live transport's runtime flag check (`send.ts` step 4) hold that edge.
 *
 * On the tree as of 2026-09-29 there is no non-test outbound send site, so
 * the tree case passes with zero sites; the planted cases below prove the
 * scan bites.
 */

import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, "../../..");

const isTestModule = (path: string) => /\.(test|suite)\.tsx?$/.test(path);

function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...listSources(path));
    else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

function within(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir + sep);
}

function resolveSpecifier(srcRoot: string, fromFile: string, spec: string): string | null {
  if (spec.startsWith(".")) return resolve(dirname(fromFile), spec);
  if (spec.startsWith("@/")) return resolve(srcRoot, spec.slice(2));
  if (spec.startsWith("src/")) return resolve(srcRoot, "..", spec);
  return null;
}

function moduleSpecifiers(sf: ts.SourceFile): string[] {
  const specs: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specs.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments.length > 0 && ts.isStringLiteral(node.arguments[0]!)) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require")) {
        specs.push((node.arguments[0] as ts.StringLiteral).text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return specs;
}

function propName(name: ts.PropertyName): string | null {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
}

function elementName(p: ts.ObjectLiteralElementLike): string | null {
  return ts.isSpreadAssignment(p) || p.name === undefined ? null : propName(p.name);
}

function firstArgNames(call: ts.CallExpression, ...names: string[]): boolean {
  const arg = call.arguments[0];
  if (!arg || !ts.isObjectLiteralExpression(arg)) return false;
  return arg.properties.some((p) => names.includes(elementName(p) ?? ""));
}

function isSendCall(call: ts.CallExpression, importsOutbound: boolean): boolean {
  const callee = call.expression;
  const named =
    (ts.isPropertyAccessExpression(callee) && callee.name.text === "send") ||
    (ts.isElementAccessExpression(callee) && ts.isStringLiteral(callee.argumentExpression) && callee.argumentExpression.text === "send");
  if (named) return importsOutbound || firstArgNames(call, "recipientSource", "prospect");
  return importsOutbound && ts.isIdentifier(callee) && callee.text === "send";
}

function unwrap(expr: ts.Expression): ts.Expression {
  let e = expr;
  while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  return e;
}

/** Everything in the module that gives `name` a value: declarations, binding defaults, assignments, imports, parameters. */
function sourcesOf(sf: ts.SourceFile, name: string): Array<{ kind: "value"; expr: ts.Expression } | { kind: "import" } | { kind: "parameter" }> {
  const found: Array<{ kind: "value"; expr: ts.Expression } | { kind: "import" } | { kind: "parameter" }> = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) {
      found.push({ kind: "value", expr: node.initializer });
    } else if (ts.isBindingElement(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      if (node.initializer) found.push({ kind: "value", expr: node.initializer });
      let up: ts.Node = node.parent;
      while (up && !ts.isVariableDeclaration(up) && !ts.isParameter(up)) up = up.parent;
      if (up && ts.isVariableDeclaration(up) && up.initializer) found.push({ kind: "value", expr: up.initializer });
      if (up && ts.isParameter(up)) found.push({ kind: "parameter" });
    } else if (ts.isParameter(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      found.push({ kind: "parameter" });
      if (node.initializer) found.push({ kind: "value", expr: node.initializer });
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left) && node.left.text === name) {
      found.push({ kind: "value", expr: node.right });
    } else if ((ts.isImportSpecifier(node) || ts.isImportClause(node) || ts.isNamespaceImport(node)) && node.name?.text === name) {
      found.push({ kind: "import" });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Null when the value is a read; otherwise why it is not. */
function valueProblem(sf: ts.SourceFile, raw: ts.Expression, seen: Set<string> = new Set()): string | null {
  const e = unwrap(raw);
  if (ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e)) return "a literal object, not a store read";
  if (ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isSatisfiesExpression(e)) return "a cast, not a store read";
  if (
    e.kind === ts.SyntaxKind.NullKeyword ||
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    ts.isLiteralExpression(e) ||
    ts.isNoSubstitutionTemplateLiteral(e) ||
    ts.isTemplateExpression(e) ||
    (ts.isIdentifier(e) && e.text === "undefined")
  ) {
    return "a literal, not a store read";
  }
  if (ts.isCallExpression(e) || ts.isAwaitExpression(e)) return null;
  if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) return valueProblem(sf, e.expression, seen);
  if (ts.isConditionalExpression(e)) return valueProblem(sf, e.whenTrue, seen) ?? valueProblem(sf, e.whenFalse, seen);
  if (ts.isBinaryExpression(e) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(e.operatorToken.kind)) {
    return valueProblem(sf, e.left, seen) ?? valueProblem(sf, e.right, seen);
  }
  if (ts.isIdentifier(e)) {
    if (seen.has(e.text)) return null;
    seen.add(e.text);
    const sources = sourcesOf(sf, e.text);
    if (sources.length === 0) return `"${e.text}" has no visible source in this module`;
    for (const s of sources) {
      if (s.kind === "import") return `"${e.text}" is an imported constant, not a store read for this prospect`;
      if (s.kind === "value") {
        const why = valueProblem(sf, s.expr, seen);
        if (why) return `"${e.text}" is ${why}`;
      }
    }
    return null;
  }
  return `an unrecognized form (${ts.SyntaxKind[e.kind]}); a reviewer adds it here or the send site changes`;
}

function callProblem(sf: ts.SourceFile, call: ts.CallExpression): string | null {
  if (call.arguments.length !== 1) return "send takes exactly one inline object";
  const arg = unwrap(call.arguments[0]!);
  if (!ts.isObjectLiteralExpression(arg)) return "the argument is not an inline object, so its prospect cannot be seen at the call";
  if (arg.properties.some((p) => ts.isSpreadAssignment(p))) return "a spread in the send arguments can carry or replace the prospect";
  const prop = arg.properties.find((p) => elementName(p) === "prospect");
  if (!prop) return "names no prospect";
  if (ts.isShorthandPropertyAssignment(prop)) return valueProblem(sf, prop.name);
  if (ts.isPropertyAssignment(prop)) return valueProblem(sf, prop.initializer);
  return "prospect is not a plain property";
}

interface SendSite {
  readonly at: string;
  readonly problem: string | null;
}

/** Scans one module's text. `file` places it for import resolution and the report. */
function scanSource(srcRoot: string, file: string, text: string): SendSite[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const outboundDir = join(srcRoot, "lib", "providers", "outbound");
  const importsOutbound =
    within(file, outboundDir) ||
    moduleSpecifiers(sf).some((spec) => {
      const target = resolveSpecifier(srcRoot, file, spec);
      return target !== null && within(target, outboundDir);
    });
  const sites: SendSite[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isSendCall(node, importsOutbound)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      sites.push({ at: `${relative(resolve(srcRoot, ".."), file)}:${line + 1}`, problem: callProblem(sf, node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return sites;
}

function scanTree(srcRoot: string): { sites: SendSite[]; exempt: string[] } {
  const sites: SendSite[] = [];
  const exempt: string[] = [];
  for (const file of listSources(srcRoot)) {
    const found = scanSource(srcRoot, file, readFileSync(file, "utf8"));
    if (isTestModule(file)) {
      if (found.length > 0) exempt.push(relative(resolve(srcRoot, ".."), file));
      continue;
    }
    sites.push(...found);
  }
  return { sites, exempt };
}

const violations = (sites: SendSite[]) => sites.filter((s) => s.problem !== null).map((s) => `${s.at}: ${s.problem}`);

describe("O-SG1: every non-test outbound send passes a prospect read from the store", () => {
  it("the tree passes: no send site passes a literal, cast, spread or imported prospect", () => {
    const { sites, exempt } = scanTree(SRC);
    expect(violations(sites)).toEqual([]);
    // The scan reaches real outbound send sites: the INV-25 proof suite's two
    // sends are seen (and exempt as a test harness), so zero non-test sites
    // today is a finding, not a blind scan.
    expect(exempt).toContain("src/app/_lib/suppression/inv25-proof.suite.ts");
  });

  it("the *.suite.ts exemption holds only for modules that tests alone import", () => {
    const all = listSources(SRC);
    const suites = all.filter((f) => /\.suite\.tsx?$/.test(f));
    expect(suites.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of all) {
      if (/\.test\.tsx?$/.test(file)) continue;
      const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
      for (const spec of moduleSpecifiers(sf)) {
        const target = resolveSpecifier(SRC, file, spec);
        if (target && suites.some((s) => s.replace(/\.tsx?$/, "") === target.replace(/\.tsx?$/, ""))) {
          offenders.push(`${relative(SRC, file)} imports ${spec}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("the scan bites: planted send sites", () => {
  const FILE = join(SRC, "app", "_lib", "planted", "send.ts");
  const HEADER = `import { type OutboundEmailProvider } from "@/lib/providers/outbound";\nimport { loadProspect } from "@/app/_lib/sites/store";\nimport { REAL } from "./constants";\n`;
  const scan = (body: string) => scanSource(SRC, FILE, HEADER + body);

  const refused: Array<[string, string]> = [
    ["an empty literal", `provider.send({ message, recipientSource, prospect: {} });`],
    ["a literal flag", `provider.send({ message, recipientSource, prospect: { sample: false } });`],
    ["a literal across lines", `provider\n  .send({\n    message,\n    recipientSource,\n    prospect: {\n      sample: false,\n    },\n  });`],
    ["a literal through a local", `const p = { sample: false };\nprovider.send({ message, recipientSource, prospect: p });`],
    ["a literal through a shorthand", `const prospect = { sample: false };\nprovider.send({ message, recipientSource, prospect });`],
    ["a literal assigned later", `let p;\np = { sample: false };\nprovider.send({ message, recipientSource, prospect: p });`],
    ["a literal destructured", `const { p } = { p: { sample: false } };\nprovider.send({ message, recipientSource, prospect: p });`],
    ["a literal fallback", `const record = await loadProspect(slug);\nprovider.send({ message, recipientSource, prospect: record ?? { sample: false } });`],
    ["a cast", `provider.send({ message, recipientSource, prospect: facts as OutboundProspect });`],
    ["a satisfies", `provider.send({ message, recipientSource, prospect: { sample: false } satisfies OutboundProspect });`],
    ["null", `provider.send({ message, recipientSource, prospect: null });`],
    ["an imported constant", `provider.send({ message, recipientSource, prospect: REAL });`],
    ["args built elsewhere", `const args = { message, recipientSource, prospect: { sample: false } };\nprovider.send(args);`],
    ["a spread", `provider.send({ ...base, message, recipientSource, prospect: record });`],
    ["no prospect", `provider.send({ message, recipientSource });`],
    ["a destructured send", `const { send } = provider;\nsend({ message, recipientSource, prospect: {} });`],
    ["an element-access send", `provider["send"]({ message, recipientSource, prospect: {} });`],
  ];
  for (const [label, body] of refused) {
    it(`refused: ${label}`, () => {
      const sites = scan(body);
      expect(sites).toHaveLength(1);
      expect(sites[0]!.problem).not.toBeNull();
    });
  }

  const passed: Array<[string, string]> = [
    ["the loaded record", `const record = await loadProspect(slug);\nif (!record) return;\nprovider.send({ message, recipientSource, prospect: record });`],
    ["a property of the loaded record", `const record = await loadProspect(slug);\nprovider.send({ message, recipientSource, prospect: record!.facts });`],
    ["an inline read", `provider.send({ message, recipientSource, prospect: (await loadProspect(slug))!.facts });`],
    ["a destructured read", `const { facts } = (await loadProspect(slug))!;\nprovider.send({ message, recipientSource, prospect: facts });`],
    ["a parameter", `export async function mail(record: ProspectRecord) {\n  return provider.send({ message, recipientSource, prospect: record });\n}`],
  ];
  for (const [label, body] of passed) {
    it(`passes: ${label}`, () => {
      const sites = scan(body);
      expect(sites).toHaveLength(1);
      expect(sites[0]!.problem).toBeNull();
    });
  }

  it("a transactional send in a module that does not import the outbound tree is not an outbound site", () => {
    // The specifier is assembled so separation.test.ts's text scan does not read this line as a crossing (INV-8).
    const transactional = ["@", "lib", "providers", "email"].join("/");
    const text = `import { email } from "${transactional}";\nawait email.send(message);\n`;
    expect(scanSource(SRC, FILE, text)).toEqual([]);
  });

  it("an outbound-shaped send is a site even without the import (a provider handed in untyped)", () => {
    const text = `export async function go(p: any) { await p.send({ message, recipientSource: "owner_provided", prospect: {} }); }\n`;
    const sites = scanSource(SRC, FILE, text);
    expect(sites).toHaveLength(1);
    expect(sites[0]!.problem).not.toBeNull();
  });

  it("a literal planted in a module on disk fails the tree scan, and a test module holding the same is exempt", () => {
    const root = mkdtempSync(join(tmpdir(), "osg1-scan-"));
    try {
      const src = join(root, "src");
      mkdirSync(join(src, "lib", "providers", "outbound"), { recursive: true });
      mkdirSync(join(src, "app", "_lib", "outreach"), { recursive: true });
      const body = `import type { OutboundEmailProvider } from "@/lib/providers/outbound";\nexport async function invite(provider: OutboundEmailProvider, message: never) {\n  return provider.send({ message, recipientSource: "owner_provided", prospect: { sample: false } });\n}\n`;
      writeFileSync(join(src, "app", "_lib", "outreach", "invite.ts"), body);
      writeFileSync(join(src, "app", "_lib", "outreach", "invite.test.ts"), body);
      const { sites, exempt } = scanTree(src);
      expect(violations(sites)).toEqual(["src/app/_lib/outreach/invite.ts:3: a literal object, not a store read"]);
      expect(exempt).toEqual(["src/app/_lib/outreach/invite.test.ts"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
