/**
 * INV-28, as a scan. docs/03-compliance.md, condition C4 (amendment
 * 2026-09-24b). These are gate tests and do not get skipped.
 *
 * Clause 5 says sign-in and sign-out are the only writes under `/ops`, and
 * clause 3 says every other ops surface fails closed before it reads
 * anything. Both were code review only. This file makes them fail a test:
 *
 *   (a) no exported POST, PUT, PATCH or DELETE in any route under
 *       `src/app/control/ops` except `enter/route.ts` and `sign-out/route.ts`;
 *   (b) no "use server" directive under `src/app/control/ops` or
 *       `src/app/_lib/ops`, and none in any module an ops file imports; no
 *       function passed to a form `action` or `formAction` prop there; and no
 *       form, JSX or HTML, that submits anywhere but `/ops/enter` or
 *       `/ops/sign-out`;
 *   (c) every exported handler of every route there other than
 *       `enter/route.ts` calls `checkOperatorSession`, imported from
 *       `gate.ts`, in its first statement; and every read route (not a
 *       named write route, not sign-out) calls `operatorSessionIsLive`,
 *       imported from `require-operator.ts`, in its second, so a revoked,
 *       expired or disabled named session is refused by its row exactly as
 *       every page refuses it (security review 2026-09-28, M4);
 *   (d) every `page.tsx` there (and the layout) starts with
 *       `await requireOperator()`, imported from `require-operator.ts`;
 *   (e) no `searchParams` or `nextUrl` read (nor `useSearchParams`, nor a
 *       `.search` or `.hash` property) in `gate.ts`, `require-operator.ts`,
 *       `session-cookie.ts`, `return-path.ts` or anything under `enter/`,
 *       but one (issue #195, clause 1 as amended 2026-11-16): the sign-in
 *       route's GET may read the return path exactly as
 *       `safeOpsReturnPath(req.nextUrl.searchParams.get(OPS_RETURN_PARAM))`,
 *       once, both names imported from `return-path.ts`. A page path, never
 *       a credential, and never trusted unchecked;
 *   (f) the gate-state table's interface (`opsSigninFailures`, or the table
 *       name `ops_signin_failures` in a string) is used nowhere outside the
 *       sign-in path (`enter/`), the db provider and its fake
 *       (`src/lib/providers/db/`) and tests; the sign-in path's import
 *       closure reaches no other db table and no provider but the db
 *       provider and the composition root that hands it out; and the
 *       sign-out path's closure reaches no db table and no provider but
 *       those same two entries, which it needs only to revoke its own
 *       `ops_sessions` row through `accounts-db.ts` (security review
 *       2026-09-28, M4; `ops_sessions` is not a `Db` table); and (condition
 *       S1) the only `OpsAccounts` method reachable from sign-out is
 *       `revokeSession`, through `revokeSignedOutSession`;
 *   (g) ADR-0024: nothing under `src/app/_lib/ops` but `write-audit.ts` writes
 *       ops_audit through `writeOpsAudit` directly, and every named write
 *       route's POST hands the write to a console writer whose local call
 *       closure reaches `recordOpsAudit`; and (g3, sprint jj) every `audit:`
 *       writer a console module injects into a shared function (the stock
 *       withdraw's `takedownStockPhoto`) goes through `recordOpsAudit`.
 *
 * Test files are exempt from (a) to (e): Next serves none of them. The scan
 * parses with the TypeScript compiler, so comments never count, and it
 * imports nothing it scans. Each clause has a planted-source case below that
 * shows the scanner catching the shape it forbids, and each was also proven
 * against the real tree by mutation and revert (journal, sprint 2026-09-24-n).
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const OPS_LIB = HERE;
const SRC = resolve(HERE, "../../..");
const REPO = resolve(SRC, "..");
const OPS_ROUTES = join(SRC, "app/control/ops");
const ENTER = join(OPS_ROUTES, "enter");
const PROVIDERS = join(SRC, "lib/providers");
const DB_DIR = join(PROVIDERS, "db");
const SCRIPTS = join(REPO, "scripts");

const SIGN_IN_ROUTE = join(ENTER, "route.ts");
const SIGN_OUT_ROUTE = join(OPS_ROUTES, "sign-out/route.ts");
/**
 * The named write handlers the clause 5 amendment (ADR-0022 decision 4) permits,
 * and no others. Each is exempt from clause (a)'s ban on write handlers, and
 * clause (c) requires each to assert write capability (`requireWriteOperator`)
 * in its first statement, not merely a session. Widen this only for a handler
 * that has landed with that gate and a mutation proof; the scan still fails on
 * any other write route, a URL-borne credential, or a read-only path to a write.
 *
 * Sprint 2026-09-26-y, slice 3: stock approve/reject/withdraw, one route.
 * Sprint 2026-09-26-z, slice 4: owner-photo approve/reject/withdraw and
 * link-mint, one route (`uploads/act/route.ts`).
 * Sprint 2026-09-26-aa, slice 5: generation regenerate and clear_failed, one
 * route (`generation/act/route.ts`).
 * Sprint 2026-09-27-ff, slice 6d: subscription pause and cancel and the
 * sign-in link resend, one route (`subscriptions/act/route.ts`, L9).
 * Sprint ll1, ADR-0029 decision 8: the signed-in operator's own password
 * change, one route (`account/act/route.ts`). It acts on no customer; it is
 * the clause 5 allowlist addition the ADR names, held for this office's review.
 */
const STOCK_ACT_ROUTE = join(OPS_ROUTES, "stock/act/route.ts");
const UPLOADS_ACT_ROUTE = join(OPS_ROUTES, "uploads/act/route.ts");
const GENERATION_ACT_ROUTE = join(OPS_ROUTES, "generation/act/route.ts");
const SUBSCRIPTIONS_ACT_ROUTE = join(OPS_ROUTES, "subscriptions/act/route.ts");
const ACCOUNT_ACT_ROUTE = join(OPS_ROUTES, "account/act/route.ts");
const CHANGE_REQUESTS_ACT_ROUTE = join(OPS_ROUTES, "change-requests/act/route.ts");
/**
 * Issue #56: a /start request to a prospect, its preview link, and the link
 * emailed to the requester, one route (`intake/act/route.ts`). A clause 5
 * allowlist addition, held for this office's review with the email's words.
 */
const INTAKE_ACT_ROUTE = join(OPS_ROUTES, "intake/act/route.ts");
/**
 * Issue #100: an operator's Check again and Remove on a tenant's own domain,
 * one route (`domains/act/route.ts`). The clause 5 amendment of 2026-10-28,
 * held for this office's review.
 */
const DOMAINS_ACT_ROUTE = join(OPS_ROUTES, "domains/act/route.ts");
/**
 * Issue #98: the operator's Publish (outreach, or the owner's reviewed pages)
 * and Take offline, one route (`publishing/act/route.ts`). A clause 5
 * allowlist addition, approved by Product's ruling of 2026-10-28 (docs/03).
 */
const PUBLISHING_ACT_ROUTE = join(OPS_ROUTES, "publishing/act/route.ts");
/**
 * Issue #99, ADR-0039: an operator's fact edit and the browser resolution of an
 * owner's fact report, one route (`facts/act/route.ts`). A clause 5 allowlist
 * addition, held for this office's review with the INV-9 wording for edits
 * before and after a claim.
 */
const FACTS_ACT_ROUTE = join(OPS_ROUTES, "facts/act/route.ts");
/**
 * Issue #70: the Command service writes, one route (`command/act/route.ts`):
 * call times, a booking cancel, the named contact, the quarterly refresh and
 * ad landing pages. A clause 5 allowlist addition, held for this office's
 * review with the booking and refresh email wording (ADR-0043).
 */
const COMMAND_ACT_ROUTE = join(OPS_ROUTES, "command/act/route.ts");
/**
 * Issue #175 (Shop 2 of 8): an operator's edits to a tenant's product
 * catalog for onboarding help, one route (`shop/catalog/act/route.ts`), dark
 * behind SHOP_ENABLED. A clause 5 allowlist addition, held for this office's
 * review on the PR.
 */
const SHOP_CATALOG_ACT_ROUTE = join(OPS_ROUTES, "shop/catalog/act/route.ts");
/**
 * Issue #211 (Terms §5): an operator takes down one tenant's posted offer, one
 * route (`offers/act/route.ts`), with a reason, logged in ops_audit. A clause 5
 * allowlist addition, held for this office's review on the PR.
 */
const OFFERS_ACT_ROUTE = join(OPS_ROUTES, "offers/act/route.ts");
const NAMED_WRITE_ROUTES: ReadonlySet<string> = new Set([
  STOCK_ACT_ROUTE,
  UPLOADS_ACT_ROUTE,
  GENERATION_ACT_ROUTE,
  SUBSCRIPTIONS_ACT_ROUTE,
  ACCOUNT_ACT_ROUTE,
  CHANGE_REQUESTS_ACT_ROUTE,
  INTAKE_ACT_ROUTE,
  DOMAINS_ACT_ROUTE,
  PUBLISHING_ACT_ROUTE,
  FACTS_ACT_ROUTE,
  COMMAND_ACT_ROUTE,
  SHOP_CATALOG_ACT_ROUTE,
  OFFERS_ACT_ROUTE,
]);
const GATE = join(OPS_LIB, "gate.ts");
const REQUIRE_OPERATOR = join(OPS_LIB, "require-operator.ts");
const SESSION_COOKIE = join(OPS_LIB, "session-cookie.ts");
const RETURN_PATH = join(OPS_LIB, "return-path.ts");
const DB_TYPES = join(DB_DIR, "types.ts");

/**
 * The one email normalization (`normalizeEmail`, trim then lower case). ADR-0029
 * decision 1 keys operator sign-in on it, so the sign-in path imports it. It is
 * a pure module with no imports at all, which a test below pins, so this entry
 * can never carry a table or another provider into the sign-in closure.
 */
const NORMALIZE_EMAIL = join(PROVIDERS, "outbound/normalize.ts");
/** The only provider entry points the sign-in path may import (clause f). */
const SIGN_IN_PROVIDER_ENTRIES = [join(DB_DIR, "index.ts"), join(PROVIDERS, "index.ts"), NORMALIZE_EMAIL];
/**
 * The same two for sign-out, which revokes its own `ops_sessions` row through
 * `accounts-db.ts` (security review 2026-09-28, M4) and reaches no `Db` table.
 */
const SIGN_OUT_PROVIDER_ENTRIES = [join(DB_DIR, "index.ts"), join(PROVIDERS, "index.ts")];
/** The row check every read route makes second (clause c, M4). */
const LIVE_CHECK = "operatorSessionIsLive";

const WRITE_ROUTES: ReadonlySet<string> = new Set([SIGN_IN_ROUTE, SIGN_OUT_ROUTE, ...NAMED_WRITE_ROUTES]);
const WRITE_METHODS: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const HTTP_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);
const FORM_TARGETS: ReadonlySet<string> = new Set([
  "/ops/enter",
  "/ops/sign-out",
  "/ops/stock/act",
  "/ops/uploads/act",
  "/ops/generation/act",
  "/ops/subscriptions/act",
  "/ops/account/act",
  "/ops/change-requests/act",
  "/ops/intake/act",
  "/ops/domains/act",
  "/ops/publishing/act",
  "/ops/facts/act",
  "/ops/command/act",
  "/ops/shop/catalog/act",
  "/ops/offers/act",
]);
const URL_IDENTIFIERS: ReadonlySet<string> = new Set(["searchParams", "nextUrl", "useSearchParams"]);
const URL_PROPERTIES: ReadonlySet<string> = new Set(["search", "hash"]);
const GATE_STATE = "opsSigninFailures";
const GATE_STATE_TABLE = "ops_signin_failures";

const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TEST_CODE = /\.(test|suite)\.(ts|tsx)$/;
const ROUTE_FILE = /^route\.(ts|tsx|js|mjs)$/;
const PAGE_FILE = /^(page|layout)\.(ts|tsx|js|jsx)$/;

// ------------------------------------------------------------------ files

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

const inside = (target: string, dir: string) => target === dir || target.startsWith(dir + sep);
const isTest = (file: string) => TEST_CODE.test(file);
const served = (dir: string) => listSources(dir).filter((f) => !isTest(f));
const rel = (file: string) => relative(REPO, file);

function allSources(): string[] {
  const rootFiles = readdirSync(REPO)
    .map((name) => join(REPO, name))
    .filter((path) => statSync(path).isFile() && SOURCE_EXT.test(path));
  return [...listSources(SRC), ...listSources(SCRIPTS), ...rootFiles];
}

const read = (file: string) => readFileSync(file, "utf8");

function parse(fileName: string, source: string): ts.SourceFile {
  const kind = /\.tsx$/.test(fileName)
    ? ts.ScriptKind.TSX
    : /\.jsx$/.test(fileName)
      ? ts.ScriptKind.JSX
      : /\.(js|mjs|cjs)$/.test(fileName)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

const lineOf = (sf: ts.SourceFile, node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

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

// ----------------------------------------------------------------- exports

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);

/** A top-level function or `const f = () => ...` by local name. */
function localFunction(sf: ts.SourceFile, name: string): ts.Node | null {
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement;
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === name) return decl.initializer ?? null;
      }
    }
  }
  return null;
}

/**
 * Every export by name, mapped to the function that implements it when the
 * scan can see it, or null when it cannot (a re-export from another module,
 * a wrapped handler). `*` stands for `export * from`, which can re-export
 * anything.
 */
function exportsOf(sf: ts.SourceFile): Map<string, { node: ts.Node | null; line: number }> {
  const out = new Map<string, { node: ts.Node | null; line: number }>();
  for (const statement of sf.statements) {
    const line = lineOf(sf, statement);
    if (ts.isFunctionDeclaration(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      const name = hasModifier(statement, ts.SyntaxKind.DefaultKeyword) ? "default" : statement.name?.text;
      if (name) out.set(name, { node: statement, line });
    } else if (ts.isVariableStatement(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      for (const decl of statement.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) out.set(decl.name.text, { node: decl.initializer ?? null, line });
      }
    } else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      const clause = statement.exportClause;
      if (!clause || ts.isNamespaceExport(clause)) {
        out.set(clause ? clause.name.text : "*", { node: null, line });
        continue;
      }
      for (const spec of clause.elements) {
        if (spec.isTypeOnly) continue;
        const local = (spec.propertyName ?? spec.name).text;
        const node = statement.moduleSpecifier ? null : localFunction(sf, local);
        out.set(spec.name.text, { node, line });
      }
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const expr = statement.expression;
      out.set("default", { node: ts.isIdentifier(expr) ? localFunction(sf, expr.text) : expr, line });
    }
  }
  return out;
}

function statementsOf(fn: ts.Node | null): readonly ts.Node[] | null {
  if (fn === null) return null;
  if (ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn) || ts.isArrowFunction(fn)) {
    if (!fn.body) return null;
    return ts.isBlock(fn.body) ? fn.body.statements : [fn.body];
  }
  return null;
}

function containsCallTo(node: ts.Node, name: string): boolean {
  let found = false;
  walk(node, (n) => {
    if (!ts.isCallExpression(n)) return;
    const callee = n.expression;
    if ((ts.isIdentifier(callee) && callee.text === name) || (ts.isPropertyAccessExpression(callee) && callee.name.text === name)) {
      found = true;
    }
  });
  return found;
}

/** True when `name` is imported as a value, unrenamed, from a module that resolves to `target`. */
function importsFrom(file: string, sf: ts.SourceFile, name: string, target: string): boolean {
  return sf.statements.some((s) => {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) return false;
    if (resolveLocal(file, s.moduleSpecifier.text) !== target) return false;
    const clause = s.importClause;
    if (!clause || clause.isTypeOnly || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) return false;
    return clause.namedBindings.elements.some((e) => !e.isTypeOnly && !e.propertyName && e.name.text === name);
  });
}

// --------------------------------------------------------------- clause a

function writeHandlerViolations(file: string, source: string): string[] {
  if (WRITE_ROUTES.has(file)) return [];
  const out: string[] = [];
  for (const [name, { line }] of exportsOf(parse(file, source))) {
    if (WRITE_METHODS.has(name)) out.push(`${rel(file)}:${line} exports ${name}`);
    if (name === "*") out.push(`${rel(file)}:${line} re-exports everything from another module, which can carry a write handler`);
  }
  return out;
}

// --------------------------------------------------------------- clause b

function hasUseServer(sf: ts.SourceFile): ts.Node | null {
  let hit: ts.Node | null = null;
  walk(sf, (n) => {
    if (hit === null && ts.isExpressionStatement(n) && ts.isStringLiteral(n.expression) && n.expression.text === "use server") hit = n;
  });
  return hit;
}

const HTML_FORM = /<form\b([^>]*)>/gi;
const HTML_ACTION = /\baction\s*=\s*["']?([^"'\s>]*)/i;
const HTML_FORMACTION = /\bformaction\s*=\s*["']?([^"'\s>]*)/gi;

function serverActionViolations(file: string, source: string): string[] {
  const sf = parse(file, source);
  const out: string[] = [];
  const directive = hasUseServer(sf);
  if (directive) out.push(`${rel(file)}:${lineOf(sf, directive)} has a "use server" directive`);

  walk(sf, (n) => {
    if (ts.isJsxAttribute(n) && ts.isIdentifier(n.name) && (n.name.text === "action" || n.name.text === "formAction")) {
      const init = n.initializer;
      if (init && ts.isStringLiteral(init)) {
        if (!FORM_TARGETS.has(init.text)) out.push(`${rel(file)}:${lineOf(sf, n)} submits to ${init.text}`);
      } else {
        out.push(`${rel(file)}:${lineOf(sf, n)} passes an expression to ${n.name.text}, which is how a server action is wired`);
      }
    }
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && ts.isIdentifier(n.tagName) && n.tagName.text === "form") {
      const hasAction = n.attributes.properties.some((p) => ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === "action");
      if (!hasAction) out.push(`${rel(file)}:${lineOf(sf, n)} has a form with no action, which submits to the page itself`);
    }
    const text =
      ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)
        ? n.text
        : null;
    if (text === null) return;
    for (const form of text.matchAll(HTML_FORM)) {
      const target = HTML_ACTION.exec(form[1] ?? "")?.[1];
      if (target === undefined || !FORM_TARGETS.has(target)) {
        out.push(`${rel(file)}:${lineOf(sf, n)} has an HTML form submitting to ${target ?? "the page itself"}`);
      }
    }
    for (const attr of text.matchAll(HTML_FORMACTION)) {
      if (!FORM_TARGETS.has(attr[1] ?? "")) out.push(`${rel(file)}:${lineOf(sf, n)} has an HTML formaction to ${attr[1]}`);
    }
  });
  return out;
}

// --------------------------------------------------------------- clause c

function ungatedHandlerViolations(file: string, source: string): string[] {
  if (file === SIGN_IN_ROUTE) return [];
  // A named write route must assert WRITE capability first (`requireWriteOperator`,
  // which reads the ops_sessions row and refuses a read-only, revoked, expired or
  // disabled session); every other route asserts a session (`checkOperatorSession`).
  const named = NAMED_WRITE_ROUTES.has(file);
  // Sign-out gates on the signature only, so a session already revoked can
  // still clear its own cookie; every other non-write route is a read and
  // also checks the row.
  const readRoute = !named && file !== SIGN_OUT_ROUTE;
  const guard = named ? "requireWriteOperator" : "checkOperatorSession";
  const guardModule = named ? REQUIRE_OPERATOR : GATE;
  const sf = parse(file, source);
  const out: string[] = [];
  const exported = exportsOf(sf);
  let handlers = 0;
  for (const [name, { node, line }] of exported) {
    if (name === "*") {
      out.push(`${rel(file)}:${line} re-exports everything, so its handlers cannot be checked`);
      continue;
    }
    if (!HTTP_METHODS.has(name)) continue;
    handlers += 1;
    const body = statementsOf(node);
    if (body === null) {
      out.push(`${rel(file)}:${line} ${name} is not a function this scan can read`);
      continue;
    }
    const first = body[0];
    if (!first || !containsCallTo(first, guard)) {
      out.push(`${rel(file)}:${line} ${name} does not call ${guard} in its first statement`);
    }
    if (readRoute) {
      const second = body[1];
      if (!second || !containsCallTo(second, LIVE_CHECK)) {
        out.push(`${rel(file)}:${line} ${name} does not call ${LIVE_CHECK} in its second statement`);
      }
    }
  }
  if (handlers > 0 && !importsFrom(file, sf, guard, guardModule)) {
    out.push(`${rel(file)} does not import ${guard} from ${rel(guardModule)}`);
  }
  if (handlers > 0 && readRoute && !importsFrom(file, sf, LIVE_CHECK, REQUIRE_OPERATOR)) {
    out.push(`${rel(file)} does not import ${LIVE_CHECK} from ${rel(REQUIRE_OPERATOR)}`);
  }
  return out;
}

// --------------------------------------------------------------- clause d

function isAwaitRequireOperator(statement: ts.Node | undefined): boolean {
  if (!statement || !ts.isExpressionStatement(statement)) return false;
  const expr = statement.expression;
  if (!ts.isAwaitExpression(expr) || !ts.isCallExpression(expr.expression)) return false;
  const callee = expr.expression.expression;
  return ts.isIdentifier(callee) && callee.text === "requireOperator";
}

function ungatedPageViolations(file: string, source: string): string[] {
  const sf = parse(file, source);
  const page = exportsOf(sf).get("default");
  if (!page) return [`${rel(file)} has no default export this scan can read`];
  const body = statementsOf(page.node);
  const out: string[] = [];
  if (body === null || !isAwaitRequireOperator(body[0])) {
    out.push(`${rel(file)}:${page.line} does not start with await requireOperator()`);
  }
  if (!importsFrom(file, sf, "requireOperator", REQUIRE_OPERATOR)) {
    out.push(`${rel(file)} does not import requireOperator from ${rel(REQUIRE_OPERATOR)}`);
  }
  return out;
}

// --------------------------------------------------------------- clause e

/**
 * Issue #195, the one URL read clause (e) permits: the sign-in route's GET
 * reading `?next=` straight into `safeOpsReturnPath`. Exactly this text,
 * exactly once, inside the exported GET, with both names imported from
 * `return-path.ts`. Anything else (a second read, a read in POST, a read not
 * wrapped in the check, a different parameter) exempts nothing.
 */
const RETURN_PATH_READ = "safeOpsReturnPath(req.nextUrl.searchParams.get(OPS_RETURN_PARAM))";

function permittedReturnRead(file: string, sf: ts.SourceFile): ts.Node | null {
  if (file !== SIGN_IN_ROUTE) return null;
  if (!importsFrom(file, sf, "safeOpsReturnPath", RETURN_PATH) || !importsFrom(file, sf, "OPS_RETURN_PARAM", RETURN_PATH)) return null;
  const all: ts.CallExpression[] = [];
  walk(sf, (n) => {
    if (ts.isCallExpression(n) && n.getText(sf) === RETURN_PATH_READ) all.push(n);
  });
  if (all.length !== 1) return null;
  const get = exportsOf(sf).get("GET")?.node ?? null;
  const [only] = all as [ts.CallExpression];
  if (get === null || only.getStart(sf) < get.getStart(sf) || only.getEnd() > get.getEnd()) return null;
  return only.arguments[0] ?? null;
}

function urlReadViolations(file: string, source: string): string[] {
  const sf = parse(file, source);
  const out: string[] = [];
  const permitted = permittedReturnRead(file, sf);
  walk(sf, (n) => {
    if (permitted !== null && n.getStart(sf) >= permitted.getStart(sf) && n.getEnd() <= permitted.getEnd()) return;
    if (ts.isIdentifier(n) && URL_IDENTIFIERS.has(n.text)) out.push(`${rel(file)}:${lineOf(sf, n)} reads ${n.text}`);
    if (ts.isPropertyAccessExpression(n) && URL_PROPERTIES.has(n.name.text)) {
      out.push(`${rel(file)}:${lineOf(sf, n)} reads .${n.name.text}`);
    }
    if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression)) {
      const key = n.argumentExpression.text;
      if (URL_IDENTIFIERS.has(key) || URL_PROPERTIES.has(key)) out.push(`${rel(file)}:${lineOf(sf, n)} reads [${key}]`);
    }
  });
  return out;
}

// --------------------------------------------------------------- clause f

function gateStateUseViolations(file: string, source: string): string[] {
  if (isTest(file) || inside(file, ENTER) || inside(file, DB_DIR)) return [];
  const sf = parse(file, source);
  const out: string[] = [];
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && n.text === GATE_STATE) out.push(`${rel(file)}:${lineOf(sf, n)} uses ${GATE_STATE}`);
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      if (n.text.includes(GATE_STATE) || n.text.includes(GATE_STATE_TABLE)) out.push(`${rel(file)}:${lineOf(sf, n)} names the gate-state table`);
    }
  });
  return out;
}

/** The `Db` members that are tables, read from providers/db/types.ts so a new table is covered on arrival. */
function dbTables(): string[] {
  const sf = parse(DB_TYPES, read(DB_TYPES));
  const db = sf.statements.find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === "Db");
  if (!db) return [];
  return db.members
    .filter((m): m is ts.PropertySignature => ts.isPropertySignature(m))
    .filter((m) => m.type !== undefined && ts.isTypeReferenceNode(m.type) && /Table$/.test(m.type.typeName.getText(sf)))
    .map((m) => m.name.getText(sf));
}

/** Value (non type-only) import and re-export specifiers, static and dynamic. */
function valueImports(file: string, source: string): string[] {
  const sf = parse(file, source);
  const specs: string[] = [];
  walk(sf, (n) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const clause = n.importClause;
      if (clause?.isTypeOnly) return;
      const named = clause?.namedBindings;
      const onlyTypes =
        clause !== undefined && !clause.name && named !== undefined && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly);
      if (!onlyTypes) specs.push(n.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && !n.isTypeOnly) {
      specs.push(n.moduleSpecifier.text);
    } else if (ts.isCallExpression(n) && n.arguments.length > 0) {
      const [first] = n.arguments;
      const dynamic = n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require");
      if (dynamic && first && ts.isStringLiteralLike(first)) specs.push(first.text);
    }
  });
  return specs;
}

interface Closure {
  /** Application modules reached, providers excluded. */
  files: string[];
  /** Provider modules imported directly from an application module in the closure, with the importer. */
  providerEdges: Array<{ from: string; to: string }>;
}

/**
 * The value-import closure of `roots`, stopping at `src/lib/providers/`: the
 * db provider is clause 5's one road to a table, so the scan checks which
 * provider entries are imported and does not descend into them.
 */
function closureOf(roots: readonly string[], readFile: (file: string) => string = read): Closure {
  const seen = new Set<string>();
  const providerEdges: Closure["providerEdges"] = [];
  const queue = [...roots];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of valueImports(file, readFile(file))) {
      const target = resolveLocal(file, spec);
      if (target === null) continue;
      if (inside(target, PROVIDERS)) providerEdges.push({ from: file, to: target });
      else if (!seen.has(target)) queue.push(target);
    }
  }
  return { files: [...seen], providerEdges };
}

function tableReachViolations(file: string, source: string, forbidden: ReadonlySet<string>): string[] {
  const sf = parse(file, source);
  const out: string[] = [];
  const hit = (name: string, node: ts.Node) => {
    if (forbidden.has(name)) out.push(`${rel(file)}:${lineOf(sf, node)} reaches db table ${name}`);
  };
  walk(sf, (n) => {
    if (ts.isPropertyAccessExpression(n)) hit(n.name.text, n.name);
    else if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression)) hit(n.argumentExpression.text, n);
    else if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
      const key = n.propertyName ?? n.name;
      if (ts.isIdentifier(key) || ts.isStringLiteral(key)) hit(key.text, n);
    }
  });
  return out;
}

function signInRoots(): string[] {
  return served(ENTER);
}

function signInPathViolations(readFile: (file: string) => string = read): string[] {
  const tables = dbTables();
  const forbidden = new Set(tables.filter((t) => t !== GATE_STATE));
  const { files, providerEdges } = closureOf(signInRoots(), readFile);
  const out = files.flatMap((f) => tableReachViolations(f, readFile(f), forbidden));
  for (const edge of providerEdges) {
    if (!SIGN_IN_PROVIDER_ENTRIES.includes(edge.to)) out.push(`${rel(edge.from)} imports provider ${rel(edge.to)}`);
  }
  return out;
}

function signOutPathViolations(readFile: (file: string) => string = read): string[] {
  const forbidden = new Set(dbTables());
  const { files, providerEdges } = closureOf([SIGN_OUT_ROUTE], readFile);
  const out = files.flatMap((f) => tableReachViolations(f, readFile(f), forbidden));
  for (const edge of providerEdges) {
    if (!SIGN_OUT_PROVIDER_ENTRIES.includes(edge.to)) out.push(`${rel(edge.from)} imports provider ${rel(edge.to)}`);
  }
  return out;
}

// ------------------------------------------------ clause f, condition S1
//
// docs/03 INV-28, condition S1: the table check above pins which tables
// sign-out reaches, not which account methods. The only `OpsAccounts` call
// reachable from the sign-out closure is `revokeSession`, through
// `revokeSignedOutSession`. Three parts:
//   (S1a) no module in the closure but `accounts-db.ts` calls any `OpsAccounts`
//         method (read from the interface, so a new method is covered on
//         arrival), `revokeSession` included: the db entry sign-out may import
//         hands out a raw backing, and calling it directly skips the wrapper;
//   (S1b) no module in the closure imports anything from `accounts-db.ts` but
//         `revokeSignedOutSession` (no `opsAccounts`, `writeOpsAudit`, backing
//         constructor, namespace, re-export or dynamic import);
//   (S1c) inside `accounts-db.ts`, `revokeSignedOutSession` (every call in it,
//         nested functions included) and the local functions it reaches
//         (the backing resolver behind its default parameter) call no
//         `OpsAccounts` method but `revokeSession`, and it does call that one.
//         In the reached helpers, a nested function body is a method
//         implementation (the postgres backing's wrappers), which runs only
//         when its method is called, and those calls are what this pins.

const SIGN_OUT_REVOKER = "revokeSignedOutSession";
const SIGN_OUT_ACCOUNT_CALL = "revokeSession";

/**
 * The `OpsAccounts` method names, from the interface in accounts-db.ts, and
 * since ADR-0029 the `OpsEmailAccounts` methods beside it, so sign-out can no
 * more reach a password write or a bulk revoke than a create.
 */
function opsAccountsMethods(readFile: (file: string) => string = read): Set<string> {
  const sf = parse(ACCOUNTS_DB, readFile(ACCOUNTS_DB));
  const out = new Set<string>();
  for (const name of ["OpsAccounts", "OpsEmailAccounts"]) {
    const iface = sf.statements.find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === name);
    for (const m of iface?.members ?? []) {
      if ((ts.isMethodSignature(m) || ts.isPropertySignature(m)) && m.name && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name))) out.add(m.name.text);
    }
  }
  return out;
}

/** A call's name: `f()`, `x.f()`, `x?.f()` or `x["f"]()`. */
function callName(call: ts.CallExpression): string | null {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  if (ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression)) return callee.argumentExpression.text;
  return null;
}

const isFunctionLike = (n: ts.Node) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);

/** Calls under `node`; below the root, nested function bodies are skipped when `nested` is false. */
function callsUnder(node: ts.Node, nested: boolean): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const visit = (n: ts.Node, root: boolean) => {
    if (!root && !nested && isFunctionLike(n)) return;
    if (ts.isCallExpression(n)) out.push(n);
    ts.forEachChild(n, (c) => visit(c, false));
  };
  visit(node, true);
  return out;
}

function accountsImportViolations(file: string, sf: ts.SourceFile): string[] {
  const out: string[] = [];
  const bad = (node: ts.Node, what: string) =>
    out.push(`${rel(file)}:${lineOf(sf, node)} ${what} from ${rel(ACCOUNTS_DB)}; sign-out may import only ${SIGN_OUT_REVOKER} (INV-28 S1)`);
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && resolveLocal(file, s.moduleSpecifier.text) === ACCOUNTS_DB) {
      const clause = s.importClause;
      if (!clause || clause.isTypeOnly) {
        if (!clause) bad(s, "imports for side effects");
        continue;
      }
      if (clause.name) bad(s, "imports the default export");
      const named = clause.namedBindings;
      if (named && ts.isNamespaceImport(named)) bad(s, "imports the whole module");
      if (named && ts.isNamedImports(named)) {
        for (const e of named.elements) {
          const imported = (e.propertyName ?? e.name).text;
          if (!e.isTypeOnly && imported !== SIGN_OUT_REVOKER) bad(e, `imports ${imported}`);
        }
      }
    } else if (ts.isExportDeclaration(s) && !s.isTypeOnly && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier)) {
      if (resolveLocal(file, s.moduleSpecifier.text) === ACCOUNTS_DB) bad(s, "re-exports");
    }
  }
  walk(sf, (n) => {
    if (!ts.isCallExpression(n) || n.arguments.length === 0) return;
    const [first] = n.arguments;
    const dynamic = n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require");
    if (dynamic && first && ts.isStringLiteralLike(first) && resolveLocal(file, first.text) === ACCOUNTS_DB) bad(n, "imports dynamically");
  });
  return out;
}

function signOutAccountCallViolations(readFile: (file: string) => string = read): string[] {
  const methods = opsAccountsMethods(readFile);
  if (!methods.has(SIGN_OUT_ACCOUNT_CALL)) return [`${rel(ACCOUNTS_DB)} OpsAccounts has no ${SIGN_OUT_ACCOUNT_CALL} this scan can read`];
  const { files } = closureOf([SIGN_OUT_ROUTE], readFile);
  const out: string[] = [];
  for (const file of files) {
    const sf = parse(file, readFile(file));
    if (file !== ACCOUNTS_DB) {
      out.push(...accountsImportViolations(file, sf));
      for (const call of callsUnder(sf, true)) {
        const name = callName(call);
        if (name !== null && methods.has(name)) {
          out.push(`${rel(file)}:${lineOf(sf, call)} calls OpsAccounts.${name}; sign-out reaches accounts only through ${SIGN_OUT_REVOKER} (INV-28 S1)`);
        }
      }
      continue;
    }
    const locals = localFunctions(sf);
    const revoker = locals.get(SIGN_OUT_REVOKER);
    if (!revoker) {
      out.push(`${rel(file)} does not define ${SIGN_OUT_REVOKER} as a function this scan can read`);
      continue;
    }
    const reached: ts.CallExpression[] = [];
    const seen = new Set<ts.Node>([revoker]);
    const queue: Array<{ node: ts.Node; nested: boolean }> = [{ node: revoker, nested: true }];
    while (queue.length > 0) {
      const { node, nested } = queue.shift() as { node: ts.Node; nested: boolean };
      for (const call of callsUnder(node, nested)) {
        reached.push(call);
        const name = callName(call);
        const local = name !== null && ts.isIdentifier(call.expression) ? locals.get(name) : undefined;
        if (local && !seen.has(local)) {
          seen.add(local);
          queue.push({ node: local, nested: false });
        }
      }
    }
    let revokes = 0;
    for (const call of reached) {
      const name = callName(call);
      if (name === null || !methods.has(name)) continue;
      if (name === SIGN_OUT_ACCOUNT_CALL) revokes += 1;
      else out.push(`${rel(file)}:${lineOf(sf, call)} ${SIGN_OUT_REVOKER} reaches OpsAccounts.${name}; sign-out may call only ${SIGN_OUT_ACCOUNT_CALL} (INV-28 S1)`);
    }
    if (revokes === 0) out.push(`${rel(file)} ${SIGN_OUT_REVOKER} does not call ${SIGN_OUT_ACCOUNT_CALL}`);
  }
  return out;
}

// --------------------------------------------------------------- clause g
//
// ADR-0024, owed before slice 6's customer writer merged: every allowlisted
// write handler audits through `recordOpsAudit` (which never throws and flags
// `audit=failed`), and nothing under `src/app/_lib/ops` but `write-audit.ts`
// writes ops_audit directly. (g1) bans a direct `writeOpsAudit`; (g2) requires
// each named write route's POST to hand the write to a console writer whose
// local call closure reaches `recordOpsAudit`, imported from `write-audit.ts`.

const WRITE_AUDIT = join(OPS_LIB, "write-audit.ts");
const ACCOUNTS_DB = join(OPS_LIB, "accounts-db.ts");

function calleeName(call: ts.CallExpression): string | null {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return null;
}

/**
 * The one shape a `writeOpsAudit` reference may take outside `write-audit.ts`:
 * the body of an arrow that is the value of an object property `p`, where every
 * `.p` read in the file is passed to `recordOpsAudit` as its writer (its second
 * argument). That is a default writer for a test seam, still audited through
 * `recordOpsAudit`. Anything else is a direct write.
 */
function isRecordOnlyWriter(sf: ts.SourceFile, ref: ts.Identifier): boolean {
  const call = ref.parent;
  if (!ts.isCallExpression(call) || call.expression !== ref) return false;
  const arrow = call.parent;
  if (!ts.isArrowFunction(arrow) || arrow.body !== call) return false;
  const prop = arrow.parent;
  if (!ts.isPropertyAssignment(prop) || prop.initializer !== arrow || !ts.isIdentifier(prop.name)) return false;
  const name = prop.name.text;
  let reads = 0;
  let fed = 0;
  walk(sf, (n) => {
    if (!ts.isPropertyAccessExpression(n) || n.name.text !== name) return;
    reads += 1;
    const parent = n.parent;
    if (ts.isCallExpression(parent) && calleeName(parent) === "recordOpsAudit" && parent.arguments[1] === n) fed += 1;
  });
  return reads > 0 && reads === fed;
}

function directAuditViolations(file: string, source: string): string[] {
  if (file === WRITE_AUDIT || file === ACCOUNTS_DB || isTest(file)) return [];
  const sf = parse(file, source);
  const out: string[] = [];
  walk(sf, (n) => {
    if (!ts.isIdentifier(n) || n.text !== "writeOpsAudit") return;
    if (ts.isImportSpecifier(n.parent)) return;
    if (isRecordOnlyWriter(sf, n)) return;
    out.push(`${rel(file)}:${lineOf(sf, n)} writes ops_audit through writeOpsAudit directly; a console writer audits through recordOpsAudit (ADR-0024)`);
  });
  return out;
}

/**
 * (g3), sprint jj: a console writer may hand the write to a shared function
 * that writes its own ops_audit row through an injected `audit` writer (the
 * stock withdraw hands `takedownStockPhoto` one). Every `audit:` property
 * whose value is a function must then go through `recordOpsAudit`, or be the
 * record-only writer shape (g1) already allows. Otherwise the handler would
 * still reach `recordOpsAudit` on another path and (g2) would pass while the
 * delegated write's row bypassed ADR-0024.
 */
function injectedAuditViolations(file: string, source: string): string[] {
  if (file === WRITE_AUDIT || file === ACCOUNTS_DB || isTest(file)) return [];
  const sf = parse(file, source);
  const out: string[] = [];
  walk(sf, (n) => {
    if (!ts.isPropertyAssignment(n) || !ts.isIdentifier(n.name) || n.name.text !== "audit") return;
    const init = n.initializer;
    if (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) return;
    let records = false;
    walk(init, (c) => {
      if (ts.isCallExpression(c) && calleeName(c) === "recordOpsAudit") records = true;
    });
    if (records) return;
    const body = ts.isArrowFunction(init) ? init.body : null;
    if (body && ts.isCallExpression(body) && ts.isIdentifier(body.expression) && body.expression.text === "writeOpsAudit" && isRecordOnlyWriter(sf, body.expression)) return;
    out.push(`${rel(file)}:${lineOf(sf, n)} hands a write an audit writer that does not go through recordOpsAudit (ADR-0024)`);
  });
  return out;
}

/** Top-level functions (declarations and const arrows or function expressions) by name. */
function localFunctions(sf: ts.SourceFile): Map<string, ts.Node> {
  const out = new Map<string, ts.Node>();
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) out.set(statement.name.text, statement);
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        const init = decl.initializer;
        if (ts.isIdentifier(decl.name) && init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) out.set(decl.name.text, init);
      }
    }
  }
  return out;
}

/** True when `start`, or a local function it calls (transitively), calls `target`. */
function reachesCall(sf: ts.SourceFile, start: ts.Node, target: string): boolean {
  const locals = localFunctions(sf);
  const seen = new Set<ts.Node>();
  const queue: ts.Node[] = [start];
  while (queue.length > 0) {
    const node = queue.shift() as ts.Node;
    if (seen.has(node)) continue;
    seen.add(node);
    let hit = false;
    walk(node, (n) => {
      if (!ts.isCallExpression(n)) return;
      const name = calleeName(n);
      if (name === target) hit = true;
      else if (name !== null && ts.isIdentifier(n.expression) && locals.has(name)) queue.push(locals.get(name) as ts.Node);
    });
    if (hit) return true;
  }
  return false;
}

/** The console-writer modules a route's source imports by value from `src/app/_lib/ops`, by imported name. */
function opsLibImports(file: string, sf: ts.SourceFile): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const target = resolveLocal(file, s.moduleSpecifier.text);
    if (target === null || !inside(target, OPS_LIB) || target === REQUIRE_OPERATOR) continue;
    const bindings = s.importClause?.namedBindings;
    if (s.importClause?.isTypeOnly || !bindings || !ts.isNamedImports(bindings)) continue;
    for (const e of bindings.elements) if (!e.isTypeOnly) out.set(e.name.text, target);
  }
  return out;
}

function unauditedWriterViolations(route: string, readFile: (file: string) => string = read): string[] {
  const sf = parse(route, readFile(route));
  const post = exportsOf(sf).get("POST");
  const body = statementsOf(post?.node ?? null);
  if (body === null) return [`${rel(route)} has no POST this scan can read`];
  const imported = opsLibImports(route, sf);
  const handlers: Array<{ name: string; module: string }> = [];
  for (const statement of body) {
    walk(statement, (n) => {
      if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return;
      const module = imported.get(n.expression.text);
      if (module) handlers.push({ name: n.expression.text, module });
    });
  }
  if (handlers.length === 0) return [`${rel(route)} POST hands the write to no console writer under src/app/_lib/ops`];
  const out: string[] = [];
  for (const { name, module } of handlers) {
    const msf = parse(module, readFile(module));
    const fn = localFunctions(msf).get(name);
    if (!fn) {
      out.push(`${rel(module)} does not define ${name} as a function this scan can read`);
      continue;
    }
    if (!reachesCall(msf, fn, "recordOpsAudit")) out.push(`${rel(module)} ${name} completes a write without recordOpsAudit (ADR-0024)`);
    if (!importsFrom(module, msf, "recordOpsAudit", WRITE_AUDIT)) out.push(`${rel(module)} does not import recordOpsAudit from ${rel(WRITE_AUDIT)}`);
  }
  return out;
}

// ------------------------------------------------------------- the sets

const routeFiles = () => served(OPS_ROUTES).filter((f) => ROUTE_FILE.test(basename(f)));
const pageFiles = () => served(OPS_ROUTES).filter((f) => PAGE_FILE.test(basename(f)));
const urlFiles = () => [GATE, REQUIRE_OPERATOR, SESSION_COOKIE, RETURN_PATH, ...served(ENTER)];

function scan(files: string[], check: (file: string, source: string) => string[]): string[] {
  return files.flatMap((f) => check(f, read(f)));
}

/** A planted source in the real tree: every other file read from disk. */
function planted(target: string, source: string): (file: string) => string {
  return (file) => (file === target ? source : read(file));
}

const MESSAGE = "INV-28 (docs/03-compliance.md, clauses 3 and 5, condition C4). Offending uses";

// ------------------------------------------------------------------ tests

describe("the scan covers what it claims, so a pass is not vacuous", () => {
  it("finds both write routes, the stored-site viewer, and every page", () => {
    const routes = routeFiles().map(rel);
    expect(routes).toContain("src/app/control/ops/enter/route.ts");
    expect(routes).toContain("src/app/control/ops/sign-out/route.ts");
    expect(routes).toContain("src/app/control/ops/prospects/[slug]/site/[[...path]]/route.ts");
    // Slice B's owner photo thumbnail (sprint 2026-09-25-s): a GET that checks the session itself.
    expect(routes).toContain("src/app/control/ops/uploads/[slug]/[mediaId]/route.ts");
    // Slice 3's stock write handler (sprint 2026-09-26-y): the first console write.
    expect(routes).toContain("src/app/control/ops/stock/act/route.ts");
    // Slice 4's owner-photo write handler (sprint 2026-09-26-z): the second.
    expect(routes).toContain("src/app/control/ops/uploads/act/route.ts");
    // Slice 5's generation write handler (sprint 2026-09-26-aa): the third.
    expect(routes).toContain("src/app/control/ops/generation/act/route.ts");
    const pages = pageFiles().map(rel);
    expect(pages).toContain("src/app/control/ops/layout.tsx");
    expect(pages).toContain("src/app/control/ops/prospects/[slug]/page.tsx");
    expect(pages).toContain("src/app/control/ops/stock/confirm/page.tsx");
    expect(pages).toContain("src/app/control/ops/uploads/confirm/page.tsx");
    expect(pages).toContain("src/app/control/ops/generation/confirm/page.tsx");
    expect(pages.length).toBeGreaterThanOrEqual(8);
  });

  it("reads the exports of the real routes", () => {
    const names = (file: string) => [...exportsOf(parse(file, read(file))).keys()].sort();
    expect(names(SIGN_IN_ROUTE)).toEqual(expect.arrayContaining(["GET", "POST"]));
    expect(names(SIGN_OUT_ROUTE)).toEqual(expect.arrayContaining(["GET", "POST"]));
  });

  it("reads every db table from the Db interface, the gate state included", () => {
    const tables = dbTables();
    expect(tables).toEqual(expect.arrayContaining(["tenants", "sessions", "suppressions", "interest", GATE_STATE]));
  });

  it("the sign-in closure contains the gate state module and reaches the db provider", () => {
    const { files, providerEdges } = closureOf(signInRoots());
    expect(files.map(rel)).toEqual(expect.arrayContaining(["src/app/control/ops/enter/gate-state.ts", "src/app/_lib/ops/gate.ts", "src/app/_lib/data-backend.ts"]));
    expect(providerEdges.map((e) => rel(e.to))).toContain("src/lib/providers/db/index.ts");
  });

  it("the real gate-state use is where it should be", () => {
    const source = read(join(ENTER, "gate-state.ts"));
    expect(source).toContain(`.${GATE_STATE}`);
  });
});

describe("INV-28 over the real tree", () => {
  it("(a) no write handler under /control/ops but sign-in and sign-out", () => {
    const v = scan(routeFiles(), writeHandlerViolations);
    expect(v, `${MESSAGE}:\n  ${v.join("\n  ")}`).toEqual([]);
  });

  it("(b) no server action, no function-valued form action, no form to anywhere else", () => {
    const own = scan([...served(OPS_ROUTES), ...served(OPS_LIB)], serverActionViolations);
    const imported = closureOf(served(OPS_ROUTES))
      .files.filter((f) => hasUseServer(parse(f, read(f))) !== null)
      .map((f) => `${rel(f)} is a "use server" module imported into /control/ops`);
    const v = [...own, ...imported];
    expect(v, `${MESSAGE}:\n  ${v.join("\n  ")}`).toEqual([]);
  });

  it("(c) every route handler but sign-in checks the session first", () => {
    const v = scan(routeFiles(), ungatedHandlerViolations);
    expect(v, `${MESSAGE}:\n  ${v.join("\n  ")}`).toEqual([]);
  });

  it("(d) every page and the layout start with await requireOperator()", () => {
    const v = scan(pageFiles(), ungatedPageViolations);
    expect(v, `${MESSAGE}:\n  ${v.join("\n  ")}`).toEqual([]);
  });

  it("(e) no URL read in the gate, the session modules or the sign-in path", () => {
    const v = scan(urlFiles(), urlReadViolations);
    expect(v, `${MESSAGE}:\n  ${v.join("\n  ")}`).toEqual([]);
  });

  it("(f) gate state is used only by the sign-in path, the db provider and tests", () => {
    const v = scan(allSources(), gateStateUseViolations);
    expect(v, `${MESSAGE}:\n  ${v.join("\n  ")}`).toEqual([]);
  });

  it("(f) the sign-in path reaches no other db table and no other provider; sign-out reaches no db table and only the db entry", () => {
    const v = [...signInPathViolations(), ...signOutPathViolations()];
    expect(v, `${MESSAGE}:\n  ${v.join("\n  ")}`).toEqual([]);
  });

  it("(f) S1: the only OpsAccounts call reachable from sign-out is revokeSession, through revokeSignedOutSession", () => {
    const v = signOutAccountCallViolations();
    expect(v, `${MESSAGE}:\n  ${v.join("\n  ")}`).toEqual([]);
  });

  it("(g) ADR-0024: no console module writes ops_audit directly, and every named write handler audits through recordOpsAudit", () => {
    const v = [
      ...scan(served(OPS_LIB), directAuditViolations),
      ...scan(served(OPS_LIB), injectedAuditViolations),
      ...[...NAMED_WRITE_ROUTES].flatMap((r) => unauditedWriterViolations(r)),
    ];
    expect(v, `ADR-0024 (an audit write never throws). Offending uses:\n  ${v.join("\n  ")}`).toEqual([]);
  });

  it("(g) covers every named write route and finds each one's console writer", () => {
    const writers = [...NAMED_WRITE_ROUTES].map((route) => [...opsLibImports(route, parse(route, read(route))).values()].map(rel));
    expect(writers.flat()).toEqual(
      expect.arrayContaining([
        "src/app/_lib/ops/stock-write.ts",
        "src/app/_lib/ops/photo-write.ts",
        "src/app/_lib/ops/generation-write.ts",
        "src/app/_lib/ops/customer-write.ts",
        "src/app/_lib/ops/password-change.ts",
        "src/app/_lib/ops/publish-write.ts",
      ]),
    );
  });
});

describe("each clause bites: planted sources fail", () => {
  const viewer = join(OPS_ROUTES, "prospects/[slug]/site/[[...path]]/route.ts");
  const outbox = join(OPS_ROUTES, "outbox/page.tsx");

  it("(a) a DELETE beside the viewer's GET, a PATCH via export list, a star re-export", () => {
    expect(writeHandlerViolations(viewer, "export async function DELETE() {}\n")).toHaveLength(1);
    expect(writeHandlerViolations(viewer, "const h = async () => {};\nexport { h as PATCH };\n")).toHaveLength(1);
    expect(writeHandlerViolations(viewer, 'export const PUT = async () => {};\n')).toHaveLength(1);
    expect(writeHandlerViolations(viewer, 'export * from "./other";\n')).toHaveLength(1);
    expect(writeHandlerViolations(SIGN_OUT_ROUTE, "export function POST() {}\n")).toEqual([]);
  });

  it("(b) a use server directive, a function action, a stray form target, a formless action", () => {
    expect(serverActionViolations(join(OPS_LIB, "x.ts"), '"use server";\nexport async function act() {}\n')).toHaveLength(1);
    expect(serverActionViolations(join(OPS_LIB, "x.ts"), 'export async function act() {\n  "use server";\n}\n')).toHaveLength(1);
    expect(serverActionViolations(outbox, "export default function P() { return <form action={act}><button /></form>; }")).toHaveLength(1);
    expect(serverActionViolations(outbox, "export default function P() { return <button formAction={act} />; }")).toHaveLength(1);
    expect(serverActionViolations(outbox, 'export default function P() { return <form action="/ops/prospects/delete" />; }')).toHaveLength(1);
    expect(serverActionViolations(outbox, 'export default function P() { return <form method="post"><button /></form>; }')).toHaveLength(1);
    expect(serverActionViolations(join(ENTER, "x.ts"), 'const html = `<form method="post" action="/ops/wipe">`;')).toHaveLength(1);
    expect(serverActionViolations(join(ENTER, "x.ts"), 'const html = "<button formaction=\\"/ops/wipe\\">";')).toHaveLength(1);
    expect(serverActionViolations(outbox, 'export default function P() { return <form method="post" action="/ops/sign-out" />; }')).toEqual([]);
  });

  it("(b) a use server module imported into an ops page is caught through the closure", () => {
    const target = join(SRC, "app/control/account/actions.ts");
    const source = read(outbox).replace(/^/, 'import { signOut as _x } from "@/app/control/account/actions";\n');
    const files = closureOf([outbox], planted(outbox, source)).files;
    expect(files).toContain(target);
    expect(hasUseServer(parse(target, read(target)))).not.toBeNull();
  });

  it("(c) a handler that reads before it checks, a handler with no check, a check from elsewhere", () => {
    const real = read(viewer);
    expect(ungatedHandlerViolations(viewer, real)).toEqual([]);
    const readsFirst = real.replace(/(export async function GET\([\s\S]*?\{\n)/, "$1  await Promise.resolve(0);\n");
    expect(readsFirst).not.toBe(real);
    // Both checks move down a statement, so both are reported (M4 added the second).
    expect(ungatedHandlerViolations(viewer, readsFirst)).toEqual([
      expect.stringContaining("does not call checkOperatorSession in its first statement"),
      expect.stringContaining("does not call operatorSessionIsLive in its second statement"),
    ]);
    // No check, no row check, neither imported.
    expect(ungatedHandlerViolations(viewer, "export function HEAD() { return new Response(null); }\n")).toHaveLength(4);
    const localGate = ungatedHandlerViolations(
      viewer,
      'const checkOperatorSession = () => ({ ok: true });\nimport { operatorSessionIsLive } from "@/app/_lib/ops/require-operator";\nexport async function GET() { const v = checkOperatorSession(); if (!(await operatorSessionIsLive(v))) return null; }\n',
    );
    expect(localGate).toEqual([`${rel(viewer)} does not import checkOperatorSession from ${rel(GATE)}`]);
    expect(ungatedHandlerViolations(SIGN_IN_ROUTE, "export function GET() {}\n")).toEqual([]);
  });

  it("(a,c) the named stock write route is allowed a POST but must gate on write capability first", () => {
    // Allowed the write export, being on the allowlist...
    expect(writeHandlerViolations(STOCK_ACT_ROUTE, read(STOCK_ACT_ROUTE))).toEqual([]);
    // ...and the real route passes clause (c) with requireWriteOperator first.
    expect(ungatedHandlerViolations(STOCK_ACT_ROUTE, read(STOCK_ACT_ROUTE))).toEqual([]);
    // A session check that is not the write-capability check fails for a named write route.
    const sessionOnly =
      'import { checkOperatorSession } from "@/app/_lib/ops/gate";\nexport async function POST() { checkOperatorSession(null); }\n';
    expect(ungatedHandlerViolations(STOCK_ACT_ROUTE, sessionOnly).length).toBeGreaterThan(0);
    // A handler that reads before it asserts write capability fails.
    const readsFirst =
      'import { requireWriteOperator } from "@/app/_lib/ops/require-operator";\nexport async function POST() { await Promise.resolve(0); await requireWriteOperator(); }\n';
    expect(ungatedHandlerViolations(STOCK_ACT_ROUTE, readsFirst)).toHaveLength(1);
    // A write route NOT on the allowlist still fails clause (a): the allowlist is exact.
    const otherWrite = join(OPS_ROUTES, "stock/other/route.ts");
    expect(writeHandlerViolations(otherWrite, "export async function POST() {}\n")).toHaveLength(1);
  });

  it("(a,c) the named owner-photo write route is allowed a POST but must gate on write capability first", () => {
    // Allowed the write export, being on the allowlist...
    expect(writeHandlerViolations(UPLOADS_ACT_ROUTE, read(UPLOADS_ACT_ROUTE))).toEqual([]);
    // ...and the real route passes clause (c) with requireWriteOperator first.
    expect(ungatedHandlerViolations(UPLOADS_ACT_ROUTE, read(UPLOADS_ACT_ROUTE))).toEqual([]);
    // A session check that is not the write-capability check fails for a named write route.
    const sessionOnly =
      'import { checkOperatorSession } from "@/app/_lib/ops/gate";\nexport async function POST() { checkOperatorSession(null); }\n';
    expect(ungatedHandlerViolations(UPLOADS_ACT_ROUTE, sessionOnly).length).toBeGreaterThan(0);
    // A handler that reads before it asserts write capability fails.
    const readsFirst =
      'import { requireWriteOperator } from "@/app/_lib/ops/require-operator";\nexport async function POST() { await Promise.resolve(0); await requireWriteOperator(); }\n';
    expect(ungatedHandlerViolations(UPLOADS_ACT_ROUTE, readsFirst)).toHaveLength(1);
    // A write route NOT on the allowlist still fails clause (a): the allowlist is exact.
    const otherWrite = join(OPS_ROUTES, "uploads/other/route.ts");
    expect(writeHandlerViolations(otherWrite, "export async function POST() {}\n")).toHaveLength(1);
  });

  it("(a,c) the named generation write route is allowed a POST but must gate on write capability first", () => {
    // Allowed the write export, being on the allowlist...
    expect(writeHandlerViolations(GENERATION_ACT_ROUTE, read(GENERATION_ACT_ROUTE))).toEqual([]);
    // ...and the real route passes clause (c) with requireWriteOperator first.
    expect(ungatedHandlerViolations(GENERATION_ACT_ROUTE, read(GENERATION_ACT_ROUTE))).toEqual([]);
    // A session check that is not the write-capability check fails for a named write route.
    const sessionOnly =
      'import { checkOperatorSession } from "@/app/_lib/ops/gate";\nexport async function POST() { checkOperatorSession(null); }\n';
    expect(ungatedHandlerViolations(GENERATION_ACT_ROUTE, sessionOnly).length).toBeGreaterThan(0);
    // A handler that reads before it asserts write capability fails.
    const readsFirst =
      'import { requireWriteOperator } from "@/app/_lib/ops/require-operator";\nexport async function POST() { await Promise.resolve(0); await requireWriteOperator(); }\n';
    expect(ungatedHandlerViolations(GENERATION_ACT_ROUTE, readsFirst)).toHaveLength(1);
    // A write route NOT on the allowlist still fails clause (a): the allowlist is exact.
    const otherWrite = join(OPS_ROUTES, "generation/other/route.ts");
    expect(writeHandlerViolations(otherWrite, "export async function POST() {}\n")).toHaveLength(1);
  });

  it("(b) a stray form target on a generation surface still fails; /ops/generation/act is allowed", () => {
    const controls = join(OPS_ROUTES, "prospects/[slug]/generation-controls.tsx");
    expect(serverActionViolations(controls, 'export default function P() { return <form action="/ops/generation/wipe" method="post" />; }')).toHaveLength(1);
    expect(serverActionViolations(controls, 'export default function P() { return <form action="/ops/generation/act" method="post" />; }')).toEqual([]);
  });

  it("(a,c) the named subscriptions write route is allowed a POST but must gate on write capability first", () => {
    expect(writeHandlerViolations(SUBSCRIPTIONS_ACT_ROUTE, read(SUBSCRIPTIONS_ACT_ROUTE))).toEqual([]);
    expect(ungatedHandlerViolations(SUBSCRIPTIONS_ACT_ROUTE, read(SUBSCRIPTIONS_ACT_ROUTE))).toEqual([]);
    const sessionOnly =
      'import { checkOperatorSession } from "@/app/_lib/ops/gate";\nexport async function POST() { checkOperatorSession(null); }\n';
    expect(ungatedHandlerViolations(SUBSCRIPTIONS_ACT_ROUTE, sessionOnly).length).toBeGreaterThan(0);
    const readsFirst =
      'import { requireWriteOperator } from "@/app/_lib/ops/require-operator";\nexport async function POST() { await Promise.resolve(0); await requireWriteOperator(); }\n';
    expect(ungatedHandlerViolations(SUBSCRIPTIONS_ACT_ROUTE, readsFirst)).toHaveLength(1);
    // Exactly one route: a sibling write route, or the /api spelling, is not on the allowlist.
    expect(writeHandlerViolations(join(OPS_ROUTES, "subscriptions/other/route.ts"), "export async function POST() {}\n")).toHaveLength(1);
    expect(writeHandlerViolations(join(OPS_ROUTES, "subscriptions/confirm/route.ts"), "export async function POST() {}\n")).toHaveLength(1);
  });

  it("(b) a stray form target on the subscriptions surface still fails; /ops/subscriptions/act is allowed", () => {
    const confirm = join(OPS_ROUTES, "subscriptions/confirm/page.tsx");
    expect(serverActionViolations(confirm, 'export default function P() { return <form action="/ops/subscriptions/refund" method="post" />; }')).toHaveLength(1);
    expect(serverActionViolations(confirm, 'export default function P() { return <form action="/api/ops/subscriptions" method="post" />; }')).toHaveLength(1);
    expect(serverActionViolations(confirm, 'export default function P() { return <form action="/ops/subscriptions/act" method="post" />; }')).toEqual([]);
    // The real confirm page and list page pass.
    expect(serverActionViolations(confirm, read(confirm))).toEqual([]);
  });

  it("(g) a console writer that calls writeOpsAudit directly fails, however it is spelled", () => {
    const writer = join(OPS_LIB, "customer-write.ts");
    const direct = 'import { writeOpsAudit } from "./accounts-db";\nexport async function applyX() { await writeOpsAudit({ operatorId: "o", action: "a.b" }); }\n';
    expect(directAuditViolations(writer, direct)).toHaveLength(1);
    const aliased = 'import { writeOpsAudit } from "./accounts-db";\nconst w = writeOpsAudit;\nexport async function applyX() { await w({ operatorId: "o", action: "a.b" }); }\n';
    expect(directAuditViolations(writer, aliased)).toHaveLength(1);
    // A test-seam default is allowed only when every read of it feeds recordOpsAudit...
    const seam =
      'const deps = { audit: (e) => writeOpsAudit(e) };\nexport async function applyX() { await recordOpsAudit({ operatorId: "o", action: "a.b" }, deps.audit); }\n';
    expect(directAuditViolations(writer, seam)).toEqual([]);
    // ...and fails the moment one read calls it directly.
    const leaked = `${seam}export async function other() { await deps.audit({ operatorId: "o", action: "a.b" }); }\n`;
    expect(directAuditViolations(writer, leaked)).toHaveLength(1);
    // The definer and the one sanctioned caller are exempt.
    expect(directAuditViolations(ACCOUNTS_DB, read(ACCOUNTS_DB))).toEqual([]);
    expect(directAuditViolations(WRITE_AUDIT, read(WRITE_AUDIT))).toEqual([]);
  });

  it("(g) a named write handler that completes a write without recordOpsAudit fails", () => {
    const writer = join(OPS_LIB, "customer-write.ts");
    const real = read(writer);
    expect(unauditedWriterViolations(SUBSCRIPTIONS_ACT_ROUTE)).toEqual([]);
    // Every recordOpsAudit call renamed away: the handler still writes, but audits nothing.
    const stripped = real.replace(/recordOpsAudit\(/g, "Promise.resolve(");
    expect(stripped).not.toBe(real);
    const v = unauditedWriterViolations(SUBSCRIPTIONS_ACT_ROUTE, planted(writer, stripped));
    expect(v.some((line) => line.includes("applyCustomerWrite completes a write without recordOpsAudit"))).toBe(true);
    // A route whose POST hands off to nothing under _lib/ops fails too.
    const inline = 'import { requireWriteOperator } from "@/app/_lib/ops/require-operator";\nexport async function POST() { await requireWriteOperator(); return new Response(null); }\n';
    expect(unauditedWriterViolations(SUBSCRIPTIONS_ACT_ROUTE, planted(SUBSCRIPTIONS_ACT_ROUTE, inline))).toHaveLength(1);
    // The same bite on an existing writer: stock's handler with its audit calls removed.
    const stockWriter = join(OPS_LIB, "stock-write.ts");
    const stockStripped = read(stockWriter).replace(/recordOpsAudit\(/g, "Promise.resolve(");
    expect(unauditedWriterViolations(STOCK_ACT_ROUTE, planted(stockWriter, stockStripped)).length).toBeGreaterThan(0);
  });

  it("(g3) the stock withdraw's injected audit writer must be recordOpsAudit; a bypass is caught even while the handler reaches recordOpsAudit elsewhere", () => {
    const stockWriter = join(OPS_LIB, "stock-write.ts");
    const real = read(stockWriter);
    expect(injectedAuditViolations(stockWriter, real)).toEqual([]);
    const bypass = real.replace(/audit: \(e\) => recordOpsAudit\([^\n]*\),/, "audit: async () => true,");
    expect(bypass).not.toBe(real);
    // (g2) alone is fooled: approve and reject still reach recordOpsAudit.
    expect(unauditedWriterViolations(STOCK_ACT_ROUTE, planted(stockWriter, bypass))).toEqual([]);
    expect(injectedAuditViolations(stockWriter, bypass)).toEqual([expect.stringContaining("does not go through recordOpsAudit")]);
    const direct = real.replace(/audit: \(e\) => recordOpsAudit\(/, "audit: (e) => writeOpsAudit(");
    expect(injectedAuditViolations(stockWriter, direct)).toHaveLength(1);
    // photo-write's record-only default writer stays allowed.
    const photoWriter = join(OPS_LIB, "photo-write.ts");
    expect(injectedAuditViolations(photoWriter, read(photoWriter))).toEqual([]);
  });

  it("(d) a page that loads before it gates, or never gates", () => {
    const real = read(outbox);
    expect(ungatedPageViolations(outbox, real)).toEqual([]);
    const reordered = real.replace("await requireOperator();", "await Promise.resolve(0);\n  await requireOperator();");
    expect(reordered).not.toBe(real);
    expect(ungatedPageViolations(outbox, reordered)).toHaveLength(1);
    expect(ungatedPageViolations(outbox, "export default async function P() { return null; }\n")).toHaveLength(2);
  });

  it("(e) searchParams, nextUrl, useSearchParams, .search and .hash, in every spelling", () => {
    const f = join(ENTER, "route.ts");
    for (const source of [
      'const t = req.nextUrl.searchParams.get("t");',
      "const { searchParams } = new URL(req.url);",
      'const u = req["nextUrl"];',
      "const q = new URL(req.url).search;",
      "const h = new URL(req.url).hash;",
      "const p = useSearchParams();",
    ]) {
      expect(urlReadViolations(f, source).length, source).toBeGreaterThan(0);
    }
    expect(urlReadViolations(f, "const body = new URLSearchParams(text);\n// req.nextUrl.searchParams\n")).toEqual([]);
  });

  it("(e) #195: the one return-path read passes only exactly as written, once, in GET, through the check", () => {
    const real = read(SIGN_IN_ROUTE);
    expect(urlReadViolations(SIGN_IN_ROUTE, real)).toEqual([]);
    const READ = "safeOpsReturnPath(req.nextUrl.searchParams.get(OPS_RETURN_PARAM))";
    expect(real.split(READ).length - 1, "the real route reads it exactly once").toBe(1);
    const plants: Array<[string, string]> = [
      ["unwrapped", real.replace(READ, "req.nextUrl.searchParams.get(OPS_RETURN_PARAM)")],
      ["another parameter", real.replace(READ, 'safeOpsReturnPath(req.nextUrl.searchParams.get("t"))')],
      ["read twice", real.replace(READ, `${READ} ?? ${READ}`)],
      [
        "read in POST too",
        real.replace("const creds = await readCredentials(req);", `const creds = await readCredentials(req);\n  void ${READ};`),
      ],
      [
        "check not imported from return-path",
        real.replace('import { OPS_HOME, OPS_RETURN_PARAM, safeOpsReturnPath } from "@/app/_lib/ops/return-path";', 'import { OPS_HOME, OPS_RETURN_PARAM } from "@/app/_lib/ops/return-path";\nconst safeOpsReturnPath = (v: unknown) => v;'),
      ],
    ];
    for (const [label, source] of plants) {
      expect(source, `${label}: the plant changed the source`).not.toBe(real);
      expect(urlReadViolations(SIGN_IN_ROUTE, source).length, label).toBeGreaterThan(0);
    }
    // The same text in any other scanned file exempts nothing.
    expect(urlReadViolations(GATE, `import { OPS_RETURN_PARAM, safeOpsReturnPath } from "./return-path";\nexport function GET(req) { return ${READ}; }\n`).length).toBeGreaterThan(0);
  });

  it("#195: only requireOperator calls unauthorized(), and the sign-in screen imports nothing that reads a store", () => {
    const callers: string[] = [];
    for (const file of listSources(SRC)) {
      if (isTest(file)) continue;
      const sf = parse(file, read(file));
      walk(sf, (n) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "unauthorized") callers.push(rel(file));
      });
    }
    expect(callers).toEqual([rel(REQUIRE_OPERATOR)]);

    const screen = join(SRC, "app/control/unauthorized.tsx");
    const sf = parse(screen, read(screen));
    const specs = sf.statements
      .filter(ts.isImportDeclaration)
      .map((s) => (s.moduleSpecifier as ts.StringLiteral).text)
      .sort();
    expect(specs).toEqual(["./_components/ops-sign-in-link", "./ops/_components/ops-surface"]);
    // #274: the screen reads no request data; the link is a client island that imports only the return-path helper.
    expect(read(screen)).not.toContain("next/headers");
    expect(read(join(SRC, "app/control/_components/ops-sign-in-link.tsx"))).not.toMatch(/from "(?!react"|@\/app\/_lib\/ops\/return-path")/);
    expect(read(join(SRC, "app/control/ops/_components/ops-surface.ts"))).not.toMatch(/^import /m);
    expect(read(RETURN_PATH)).not.toMatch(/^import /m);
  });

  it("(f) gate state from an ops page, a store, or a raw table name; allowed in enter, the provider and tests", () => {
    const page = join(OPS_ROUTES, "page.tsx");
    expect(gateStateUseViolations(page, "await storeDb().opsSigninFailures.countSince(new Date());")).toHaveLength(1);
    expect(gateStateUseViolations(join(SRC, "app/_lib/sites/store.ts"), 'const { opsSigninFailures } = db;')).toHaveLength(1);
    expect(gateStateUseViolations(join(SCRIPTS, "reset.ts"), 'await sql("delete from ops_signin_failures");')).toHaveLength(1);
    expect(gateStateUseViolations(join(ENTER, "gate-state.ts"), "db.opsSigninFailures.insert();")).toEqual([]);
    expect(gateStateUseViolations(join(DB_DIR, "fake.ts"), "db.opsSigninFailures.insert();")).toEqual([]);
    expect(gateStateUseViolations(join(SRC, "app/x.test.ts"), "db.opsSigninFailures.insert();")).toEqual([]);
  });

  it("(f) the sign-in path touching another table or an outbound provider fails", () => {
    const gateState = join(ENTER, "gate-state.ts");
    const touchesSessions = `${read(gateState)}\nexport async function sweep() { await storeDb().sessions.deleteExpired(); }\n`;
    expect(signInPathViolations(planted(gateState, touchesSessions))).toHaveLength(1);
    const mails = `import { sendEmail } from "@/lib/providers/email";\n${read(gateState)}`;
    expect(signInPathViolations(planted(gateState, mails))).toHaveLength(1);
    const viaStore = `import { isSuppressed } from "@/app/_lib/suppression/store";\n${read(SIGN_IN_ROUTE)}`;
    expect(signInPathViolations(planted(SIGN_IN_ROUTE, viaStore)).length).toBeGreaterThan(0);
  });

  it("(f) the sign-out path touching gate state, any Db table, or any other provider fails", () => {
    const touches = `import { storeDb } from "@/app/_lib/data-backend";\n${read(SIGN_OUT_ROUTE)}\nexport async function x() { await storeDb().opsSigninFailures.insert(); }\n`;
    const v = signOutPathViolations(planted(SIGN_OUT_ROUTE, touches));
    expect(v.some((line) => line.includes(`reaches db table ${GATE_STATE}`))).toBe(true);
    const sessionsTable = `import { storeDb } from "@/app/_lib/data-backend";\n${read(SIGN_OUT_ROUTE)}\nexport async function x() { await storeDb().sessions.insert(); }\n`;
    expect(signOutPathViolations(planted(SIGN_OUT_ROUTE, sessionsTable)).some((line) => line.includes("reaches db table sessions"))).toBe(true);
    const mails = `import { sendEmail } from "@/lib/providers/email";\n${read(SIGN_OUT_ROUTE)}`;
    expect(signOutPathViolations(planted(SIGN_OUT_ROUTE, mails)).some((line) => line.includes("imports provider"))).toBe(true);
  });

  it("(f) S1: sign-out calling any other OpsAccounts method, importing anything else from accounts-db, or calling the backing directly fails", () => {
    const route = read(SIGN_OUT_ROUTE);
    const accounts = read(ACCOUNTS_DB);
    const methods = opsAccountsMethods();
    expect([...methods]).toEqual(expect.arrayContaining(["revokeSession", "insertWriteSession", "disableOperator", "appendAudit", "createOperator"]));
    const hits = (target: string, source: string) => signOutAccountCallViolations(planted(target, source));

    // (S1c) the revoker reaching another method, directly or through a local helper.
    const REVOKE = "    await accounts.revokeSession(sessionId);\n";
    expect(accounts).toContain(REVOKE);
    const audits = accounts.replace(REVOKE, `${REVOKE}    await accounts.appendAudit({ operatorId: "x", action: "ops.sign_out" });\n`);
    expect(hits(ACCOUNTS_DB, audits)).toEqual([expect.stringContaining("reaches OpsAccounts.appendAudit")]);
    const nestedMint = accounts.replace(REVOKE, `${REVOKE}    await [1].reduce(async () => { await accounts.insertWriteSession({ operatorId: "x", expiresAt: new Date() }); }, Promise.resolve());\n`);
    expect(hits(ACCOUNTS_DB, nestedMint)).toEqual([expect.stringContaining("reaches OpsAccounts.insertWriteSession")]);
    const viaHelper = `${accounts.replace(REVOKE, `${REVOKE}    await disableAll(accounts);\n`)}\nasync function disableAll(a: OpsAccounts) { await a.disableOperator("x"); }\n`;
    expect(hits(ACCOUNTS_DB, viaHelper)).toEqual([expect.stringContaining("reaches OpsAccounts.disableOperator")]);
    const swapped = accounts.replace(REVOKE, "    await accounts.getLiveSession(sessionId);\n");
    expect(hits(ACCOUNTS_DB, swapped)).toEqual([
      expect.stringContaining("reaches OpsAccounts.getLiveSession"),
      expect.stringContaining("does not call revokeSession"),
    ]);

    // (S1b) the route importing anything else from accounts-db.
    const IMPORT = 'import { revokeSignedOutSession } from "@/app/_lib/ops/accounts-db";\n';
    expect(route).toContain(IMPORT);
    const auditImport = route.replace(IMPORT, 'import { revokeSignedOutSession, writeOpsAudit } from "@/app/_lib/ops/accounts-db";\n');
    expect(hits(SIGN_OUT_ROUTE, auditImport)).toEqual([expect.stringContaining("imports writeOpsAudit")]);
    const whole = route.replace(IMPORT, 'import * as accountsDb from "@/app/_lib/ops/accounts-db";\nconst revokeSignedOutSession = accountsDb.revokeSignedOutSession;\n');
    expect(hits(SIGN_OUT_ROUTE, whole)).toEqual([expect.stringContaining("imports the whole module")]);

    // (S1a) the route calling a method itself, even revokeSession, on a backing from accounts-db or the db entry.
    const direct = `${route.replace(IMPORT, 'import { opsAccounts, revokeSignedOutSession } from "@/app/_lib/ops/accounts-db";\n')}\nexport async function x() { await opsAccounts()?.createOperator({ displayName: "x", secretScrypt: "y" }); }\n`;
    const v = hits(SIGN_OUT_ROUTE, direct);
    expect(v.some((line) => line.includes("imports opsAccounts"))).toBe(true);
    expect(v.some((line) => line.includes("calls OpsAccounts.createOperator"))).toBe(true);
    const raw = `import { postgresOpsAccounts } from "@/lib/providers/db";\n${route}\nexport async function x(id: string) { await postgresOpsAccounts().revokeSession(id); }\n`;
    expect(hits(SIGN_OUT_ROUTE, raw)).toEqual([expect.stringContaining("calls OpsAccounts.revokeSession")]);
  });

  it("(f) the real sign-out closure reaches accounts-db, for the row revoke, and nothing past the db entry", () => {
    const { files, providerEdges } = closureOf([SIGN_OUT_ROUTE]);
    expect(files.map(rel)).toContain("src/app/_lib/ops/accounts-db.ts");
    for (const edge of providerEdges) expect(SIGN_OUT_PROVIDER_ENTRIES).toContain(edge.to);
  });

  it("(c) a read route that checks only the signature, not the row, fails (M4)", () => {
    const real = read(viewer);
    expect(ungatedHandlerViolations(viewer, real)).toEqual([]);
    const signatureOnly = real.replace("if (!(await operatorSessionIsLive(verdict))) return refuse();", "if (!verdict.ok) return refuse();");
    expect(signatureOnly).not.toBe(real);
    expect(ungatedHandlerViolations(viewer, signatureOnly)).toEqual([
      expect.stringContaining("does not call operatorSessionIsLive in its second statement"),
    ]);
    const unimported = real.replace('import { operatorSessionIsLive } from "@/app/_lib/ops/require-operator";\n', "const operatorSessionIsLive = async () => true;\n");
    expect(unimported).not.toBe(real);
    expect(ungatedHandlerViolations(viewer, unimported)).toEqual([expect.stringContaining("does not import operatorSessionIsLive")]);
    for (const route of [
      join(OPS_ROUTES, "prospects/[slug]/site-media/[mediaId]/[file]/route.ts"),
      join(OPS_ROUTES, "uploads/[slug]/[mediaId]/route.ts"),
    ]) {
      const src = read(route);
      expect(ungatedHandlerViolations(route, src), rel(route)).toEqual([]);
      const cut = src.replace("if (!(await operatorSessionIsLive(verdict))) return refuse();", "if (!verdict.ok) return refuse();");
      expect(cut, rel(route)).not.toBe(src);
      expect(ungatedHandlerViolations(route, cut), rel(route)).toHaveLength(1);
    }
    // Sign-out is exempt: a revoked session must still be able to clear its cookie.
    expect(ungatedHandlerViolations(SIGN_OUT_ROUTE, read(SIGN_OUT_ROUTE))).toEqual([]);
  });
});

// ------------------------------------------------- ADR-0029, Deploy A (sprint ll1)
//
// Three widenings, each pinned so it cannot grow quietly:
//   1. the account route joins the named write allowlist (clause 5 review);
//   2. the sign-in path may import `normalizeEmail`, a module with no imports;
//   3. the gate-state reservation (`admitSignIn`) gains exactly one caller
//      outside the sign-in route, the password change, which ADR-0029
//      decision 6 counts against the same cap.

const ADMIT = "admitSignIn";
const GATE_STATE_MODULE = join(ENTER, "gate-state.ts");
const PASSWORD_CHANGE = join(OPS_LIB, "password-change.ts");
const ADMIT_CALLERS: ReadonlySet<string> = new Set([SIGN_IN_ROUTE, PASSWORD_CHANGE]);

/** Every non-test module that imports `admitSignIn` from the gate-state module, by any spelling. */
function admitImportViolations(file: string, source: string): string[] {
  if (isTest(file) || file === GATE_STATE_MODULE || ADMIT_CALLERS.has(file)) return [];
  const sf = parse(file, source);
  const out: string[] = [];
  for (const spec of valueImports(file, source)) {
    if (resolveLocal(file, spec) === GATE_STATE_MODULE) out.push(`${rel(file)} imports the gate-state module; only the sign-in route and the password change reserve a row`);
  }
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && n.text === ADMIT && !ts.isImportSpecifier(n.parent)) {
      out.push(`${rel(file)}:${lineOf(sf, n)} names ${ADMIT}`);
    }
  });
  return out;
}

describe("ADR-0029 Deploy A widenings, each exact", () => {
  it("(a,c) the account write route is allowed a POST but must gate on write capability first", () => {
    expect(writeHandlerViolations(ACCOUNT_ACT_ROUTE, read(ACCOUNT_ACT_ROUTE))).toEqual([]);
    expect(ungatedHandlerViolations(ACCOUNT_ACT_ROUTE, read(ACCOUNT_ACT_ROUTE))).toEqual([]);
    const sessionOnly = 'import { checkOperatorSession } from "@/app/_lib/ops/gate";\nexport async function POST() { checkOperatorSession(null); }\n';
    expect(ungatedHandlerViolations(ACCOUNT_ACT_ROUTE, sessionOnly).length).toBeGreaterThan(0);
    const readsFirst =
      'import { requireWriteOperator } from "@/app/_lib/ops/require-operator";\nexport async function POST() { await Promise.resolve(0); await requireWriteOperator(); }\n';
    expect(ungatedHandlerViolations(ACCOUNT_ACT_ROUTE, readsFirst)).toHaveLength(1);
    expect(writeHandlerViolations(join(OPS_ROUTES, "account/other/route.ts"), "export async function POST() {}\n")).toHaveLength(1);
  });

  it("(b) /ops/account/act is a form target; a sibling is not", () => {
    const page = join(OPS_ROUTES, "account/page.tsx");
    expect(serverActionViolations(page, read(page))).toEqual([]);
    expect(serverActionViolations(page, 'export default function P() { return <form action="/ops/account/reset" method="post" />; }')).toHaveLength(1);
  });

  it("(g) the password change audits through recordOpsAudit, and stripping it fails", () => {
    expect(unauditedWriterViolations(ACCOUNT_ACT_ROUTE)).toEqual([]);
    const stripped = read(PASSWORD_CHANGE).replace(/recordOpsAudit\(/g, "Promise.resolve(");
    expect(unauditedWriterViolations(ACCOUNT_ACT_ROUTE, planted(PASSWORD_CHANGE, stripped)).length).toBeGreaterThan(0);
  });

  it("(f) normalizeEmail, the one new sign-in provider entry, imports nothing at all", () => {
    expect(valueImports(NORMALIZE_EMAIL, read(NORMALIZE_EMAIL))).toEqual([]);
    expect(parse(NORMALIZE_EMAIL, read(NORMALIZE_EMAIL)).statements.some((s) => ts.isImportDeclaration(s) || ts.isExportDeclaration(s))).toBe(false);
    // The sign-in closure really does reach it, so the entry is not dead weight.
    const { providerEdges } = closureOf(signInRoots());
    expect(providerEdges.map((e) => rel(e.to))).toContain("src/lib/providers/outbound/normalize.ts");
    // Sign-out is not widened.
    expect(SIGN_OUT_PROVIDER_ENTRIES).not.toContain(NORMALIZE_EMAIL);
    // Any other outbound module on the sign-in path still fails.
    const named = join(ENTER, "named-signin.ts");
    const widened = `import { send } from "@/lib/providers/outbound/send";\n${read(named)}`;
    expect(signInPathViolations(planted(named, widened)).some((l) => l.includes("imports provider src/lib/providers/outbound/send"))).toBe(true);
  });

  it("(f) the gate-state reservation has exactly two callers: the sign-in route and the password change", () => {
    const v = scan(allSources(), admitImportViolations);
    expect(v, `INV-28 clause 4 and 5, ADR-0029 decision 6:\n  ${v.join("\n  ")}`).toEqual([]);
    for (const caller of ADMIT_CALLERS) expect(read(caller), rel(caller)).toContain(`${ADMIT}(`);
    const stock = join(OPS_LIB, "stock-write.ts");
    expect(admitImportViolations(stock, `import { admitSignIn } from "@/app/control/ops/enter/gate-state";\n${read(stock)}`).length).toBeGreaterThan(0);
  });

  it("(f) S1 covers the email methods: sign-out cannot reach a password write or a bulk revoke", () => {
    const methods = opsAccountsMethods();
    for (const m of ["findOperatorByEmail", "setOperatorEmail", "setOperatorPassword", "revokeOperatorSessions", "createEmailOperator"]) {
      expect(methods.has(m), m).toBe(true);
    }
    const revoker = read(ACCOUNTS_DB).replace("await accounts.revokeSession(sessionId);", "await (accounts as never as { revokeOperatorSessions(id: string): Promise<number> }).revokeOperatorSessions(sessionId);");
    expect(revoker).not.toBe(read(ACCOUNTS_DB));
    expect(signOutAccountCallViolations(planted(ACCOUNTS_DB, revoker)).some((l) => l.includes("revokeOperatorSessions"))).toBe(true);
  });
});
