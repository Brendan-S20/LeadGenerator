import ts from "typescript";

/**
 * A type-aware no-misused-promises check, ADR-0017 decision 1. Not a test
 * file; `../store-await.test.ts` runs it over the project and over planted
 * violations.
 *
 * Why it exists: the store swap made every store function return a Promise,
 * and a Promise is truthy. `if (readSession(id))` compiles, and it reads every
 * visitor as signed in. `expect(loadProspect(slug)).toBeNull()` compiles too,
 * and fails for the wrong reason. TypeScript catches an unawaited call only
 * when something reads a property off the result, so the rest needs a check.
 * The repository has no eslint, so this is the rule written against the
 * compiler API, with the type checker, which is what makes it type aware.
 *
 * Two rules:
 *   1. conditional: no expression whose type is thenable may sit where a
 *      boolean is tested (if, while, do, for, the ternary test, `!`, and the
 *      left side of `&&` and `||`). Applies to every file.
 *   2. floating: a call to an async function declared under `src/app/` (the
 *      stores, their loaders and their test helpers) must be consumed: awaited,
 *      returned, assigned, discarded with an explicit `void`, chained with
 *      `.then`, `.catch` or `.finally`, or handed to `Promise.all` and its
 *      siblings or to `expect(...)` followed by `.resolves` or `.rejects`.
 *      Anything else, a bare statement or an argument to an ordinary call, is
 *      a finding.
 */

export interface Finding {
  file: string;
  line: number;
  rule: "conditional" | "floating";
  text: string;
}

export interface AnalyzeOptions {
  /** Declarations under this path prefix are the "store surface" for rule 2. */
  surfacePrefix: string;
  /** Only report findings in files whose path passes this filter. */
  include?: (fileName: string) => boolean;
}

const PROMISE_COMBINATORS = new Set(["all", "allSettled", "race", "any"]);

export function analyzeProgram(program: ts.Program, options: AnalyzeOptions): Finding[] {
  const checker = program.getTypeChecker();
  const findings: Finding[] = [];

  for (const source of program.getSourceFiles()) {
    if (source.isDeclarationFile) continue;
    const fileName = source.fileName;
    if (fileName.includes("/node_modules/")) continue;
    if (options.include && !options.include(fileName)) continue;

    const report = (node: ts.Node, rule: Finding["rule"]): void => {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      findings.push({ file: fileName, line: line + 1, rule, text: node.getText(source).slice(0, 120) });
    };

    const checkCondition = (expr: ts.Expression | undefined): void => {
      if (expr && isAlwaysThenable(checker, checker.getTypeAtLocation(expr))) report(expr, "conditional");
    };

    const visit = (node: ts.Node): void => {
      if (ts.isIfStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)) checkCondition(node.expression);
      else if (ts.isForStatement(node)) checkCondition(node.condition);
      else if (ts.isConditionalExpression(node)) checkCondition(node.condition);
      else if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) checkCondition(node.operand);
      else if (
        ts.isBinaryExpression(node) &&
        (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
      ) {
        checkCondition(node.left);
      }

      if (ts.isCallExpression(node) && callsSurfaceAsync(checker, node, options.surfacePrefix) && !isConsumed(node)) {
        report(node, "floating");
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return findings;
}

function hasCallableThen(checker: ts.TypeChecker, type: ts.Type): boolean {
  const then = checker.getPropertyOfType(type, "then");
  if (!then) return false;
  return checker.getTypeOfSymbol(then).getCallSignatures().length > 0;
}

/** Any member of the type is thenable: what a returned value must be consumed as. */
function isThenable(checker: ts.TypeChecker, type: ts.Type): boolean {
  const parts = type.isUnion() ? type.types : [type];
  return parts.some((part) => hasCallableThen(checker, part));
}

/**
 * Every member is thenable, so the test can never be false: the conditional
 * rule, as typescript-eslint scopes it. `Promise<T> | undefined` (a map
 * lookup, `generate.ts`'s in-flight entry) is a real presence check and passes.
 */
function isAlwaysThenable(checker: ts.TypeChecker, type: ts.Type): boolean {
  const parts = type.isUnion() ? type.types : [type];
  return parts.length > 0 && parts.every((part) => hasCallableThen(checker, part));
}

function callsSurfaceAsync(checker: ts.TypeChecker, call: ts.CallExpression, surfacePrefix: string): boolean {
  const signature = checker.getResolvedSignature(call);
  const declaration = signature?.getDeclaration();
  if (!declaration) return false;
  const declFile = declaration.getSourceFile().fileName;
  if (!declFile.includes(surfacePrefix)) return false;
  return isThenable(checker, checker.getReturnTypeOfSignature(signature!));
}

function skipWrappers(node: ts.Node): ts.Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current.parent) ||
    ts.isAsExpression(current.parent) ||
    ts.isNonNullExpression(current.parent) ||
    ts.isSatisfiesExpression(current.parent)
  ) {
    current = current.parent;
  }
  return current;
}

function isConsumed(expr: ts.Expression): boolean {
  const node = skipWrappers(expr);
  const parent = node.parent;

  if (ts.isAwaitExpression(parent)) return true;
  // A branch of a ternary is consumed when the ternary is.
  if (ts.isConditionalExpression(parent) && parent.condition !== node) return isConsumed(parent);
  if (ts.isReturnStatement(parent)) return true;
  if (ts.isArrowFunction(parent) && parent.body === node) return true;
  if (ts.isVoidExpression(parent)) return true;
  if (ts.isVariableDeclaration(parent) && parent.initializer === node) return true;
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === node) {
    return true;
  }
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
    return ["then", "catch", "finally"].includes(parent.name.text);
  }
  if (ts.isArrayLiteralExpression(parent)) return isCombinatorArgument(parent);
  if (ts.isCallExpression(parent) && parent.arguments.includes(node as ts.Expression)) {
    return isCombinatorCall(parent) || isExpectAsync(parent);
  }
  return false;
}

function isCombinatorArgument(array: ts.ArrayLiteralExpression): boolean {
  const node = skipWrappers(array);
  return ts.isCallExpression(node.parent) && isCombinatorCall(node.parent);
}

function isCombinatorCall(call: ts.CallExpression): boolean {
  const callee = call.expression;
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "Promise" &&
    PROMISE_COMBINATORS.has(callee.name.text)
  );
}

/** `expect(promise).resolves...` or `expect(promise).rejects...`. */
function isExpectAsync(call: ts.CallExpression): boolean {
  if (!ts.isIdentifier(call.expression) || call.expression.text !== "expect") return false;
  const parent = call.parent;
  return ts.isPropertyAccessExpression(parent) && (parent.name.text === "resolves" || parent.name.text === "rejects");
}

/** A program over the repository's own tsconfig. */
export function projectProgram(root: string): ts.Program {
  const configPath = ts.findConfigFile(root, ts.sys.fileExists, "tsconfig.json");
  if (!configPath) throw new Error(`no tsconfig.json under ${root}`);
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  return ts.createProgram({
    rootNames: parsed.fileNames,
    options: { ...parsed.options, noEmit: true, incremental: false, tsBuildInfoFile: undefined },
  });
}

/** A program over in-memory sources, for the guard's own planted-violation tests. */
export function virtualProgram(files: Record<string, string>): ts.Program {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    lib: ["lib.es2022.d.ts"],
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.readFile = (name) => files[name] ?? readFile(name);
  host.fileExists = (name) => name in files || fileExists(name);
  // Module resolution walks directories before files; the virtual ones exist
  // only as prefixes of the in-memory file names.
  const directoryExists = host.directoryExists?.bind(host);
  host.directoryExists = (dir) =>
    Object.keys(files).some((name) => name.startsWith(dir.endsWith("/") ? dir : `${dir}/`)) || (directoryExists?.(dir) ?? false);
  host.getSourceFile = (name, languageVersion) => {
    const text = files[name] ?? readFile(name);
    return text === undefined ? undefined : ts.createSourceFile(name, text, languageVersion, true);
  };
  return ts.createProgram({ rootNames: Object.keys(files), options, host });
}
