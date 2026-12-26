import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/**
 * Some suites compare shipped wording with reference documents that are kept
 * outside this repository. Set REFERENCE_DOCS_DIR to a checkout of them to run
 * those comparisons. Without it they are left out and every other assertion
 * still runs. If it is set, a missing document is an error, never a pass.
 */
const ROOT = process.env.REFERENCE_DOCS_DIR?.trim() ?? "";

export const HAS_REFERENCE_DOCS = ROOT !== "";

/** The document's text, or an empty string when no reference checkout is configured. */
export function referenceDoc(path: string): string {
  if (!HAS_REFERENCE_DOCS) return "";
  const file = join(ROOT, path);
  if (!existsSync(file)) throw new Error(`REFERENCE_DOCS_DIR is set but has no ${path}`);
  return readFileSync(file, "utf8");
}

/** For a test that is only about a reference document: reported as skipped without one. */
export const itWithReference = it.skipIf(!HAS_REFERENCE_DOCS);

/** For one comparison inside a wider test: does nothing without the documents. */
export function withReference(check: (e: typeof expect) => void): void {
  if (HAS_REFERENCE_DOCS) check(expect);
}
