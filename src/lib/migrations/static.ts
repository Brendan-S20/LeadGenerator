import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A static reading of supabase/migrations: what each file creates and what it
 * needs from earlier files. Nothing here touches a database. The files are
 * applied by hand, so there is no tracking table; the status script and the
 * order test both read the files through this one parser.
 */

export interface MigrationFile {
  /** `0049_call_tracking.sql` */
  readonly name: string;
  readonly number: number;
  readonly sql: string;
}

export interface MigrationReading {
  readonly name: string;
  readonly number: number;
  /** Public tables this file creates (or renames into place). */
  readonly createsTables: readonly string[];
  /** Public functions this file creates. */
  readonly createsFunctions: readonly string[];
  /** Public tables this file drops, so a later file's status does not expect them. */
  readonly dropsTables: readonly string[];
  readonly dropsFunctions: readonly string[];
  /** Public tables this file reads from or changes, which an earlier file must have made. */
  readonly needsTables: readonly string[];
}

// A name not followed by `.` or `%`, so `auth.users` and `public.%I` are not read as tables named auth or public.
const NAME = String.raw`(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?(?![a-z0-9_.%])`;

/** Line and block comments out, so a comment that names a table is not read as one. */
export function stripComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

function all(sql: string, re: RegExp): string[] {
  return [...sql.matchAll(re)].map((m) => (m[1] ?? "").toLowerCase());
}

export function listMigrationFiles(dir: string): MigrationFile[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
    .map((name) => ({ name, number: Number(name.slice(0, 4)), sql: readFileSync(join(dir, name), "utf8") }));
}

export function readMigration(file: MigrationFile): MigrationReading {
  const sql = stripComments(file.sql);
  const createsTables = new Set(all(sql, new RegExp(String.raw`create\s+table\s+(?:if\s+not\s+exists\s+)?${NAME}`, "gi")));
  for (const m of sql.matchAll(new RegExp(String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${NAME}\s+rename\s+to\s+"?([a-z_][a-z0-9_]*)"?`, "gi"))) {
    createsTables.add((m[2] ?? "").toLowerCase());
  }
  const createsFunctions = new Set(all(sql, new RegExp(String.raw`create\s+(?:or\s+replace\s+)?function\s+${NAME}\s*\(`, "gi")));

  const drops = new Set(all(sql, new RegExp(String.raw`drop\s+table\s+(?:if\s+exists\s+)?${NAME}`, "gi")));
  const dropFns = new Set(all(sql, new RegExp(String.raw`drop\s+function\s+(?:if\s+exists\s+)?${NAME}`, "gi")));
  const needs = new Set<string>();
  const add = (names: string[]) => names.forEach((n) => needs.add(n));
  add(all(sql, new RegExp(String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${NAME}`, "gi")));
  add(all(sql, new RegExp(String.raw`references\s+${NAME}`, "gi")));
  add(all(sql, new RegExp(String.raw`create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?\S+\s+on\s+(?:only\s+)?${NAME}`, "gi")));
  add(all(sql, new RegExp(String.raw`create\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s+\S+[\s\S]*?\bon\s+${NAME}`, "gi")));
  add(all(sql, new RegExp(String.raw`create\s+policy\s+\S+\s+on\s+${NAME}`, "gi")));
  add(all(sql, /to_regclass\(\s*'(?:public\.)?([a-z_][a-z0-9_]*)'\s*\)/gi));
  for (const own of createsTables) needs.delete(own);
  return {
    name: file.name,
    number: file.number,
    createsTables: [...createsTables].sort(),
    createsFunctions: [...createsFunctions].sort(),
    needsTables: [...needs].sort(),
    dropsTables: [...drops].sort(),
    dropsFunctions: [...dropFns].sort(),
  };
}

/** Tables the old lead project made on north-leads, outside these files (0004 references one; 0029 locks all three). */
export const LEGACY_TABLES = ["leads", "outreach_drafts", "runs"] as const;

export interface OrderProblem {
  readonly kind: "duplicate_number" | "unmet_dependency";
  readonly file: string;
  readonly detail: string;
}

/**
 * Walks the files in number order. A table a file needs must have been
 * created by an earlier file, or by that same file. Reads only the files;
 * `known` lists tables that exist outside these files (see LEGACY_TABLES).
 */
export function checkOrder(files: readonly MigrationFile[], known: readonly string[] = []): OrderProblem[] {
  const problems: OrderProblem[] = [];
  const seen = new Set<number>();
  const have = new Set(known);
  for (const file of [...files].sort((a, b) => a.number - b.number || a.name.localeCompare(b.name))) {
    if (seen.has(file.number)) problems.push({ kind: "duplicate_number", file: file.name, detail: `number ${file.number} is used twice` });
    seen.add(file.number);
    const r = readMigration(file);
    // A table made and used inside the same file is fine; `needsTables` already drops those.
    for (const t of r.needsTables) {
      if (!have.has(t)) problems.push({ kind: "unmet_dependency", file: file.name, detail: `needs table ${t}, which no earlier file creates` });
    }
    r.createsTables.forEach((t) => have.add(t));
  }
  return problems;
}

/** Numbers missing between the first and last file. */
export function gapsIn(files: readonly MigrationFile[]): number[] {
  const nums = new Set(files.map((f) => f.number));
  const max = Math.max(...nums);
  const gaps: number[] = [];
  for (let n = Math.min(...nums); n <= max; n += 1) if (!nums.has(n)) gaps.push(n);
  return gaps;
}
