import type { MigrationReading } from "./static";

/**
 * What a database shows of each migration file. There is no tracking table
 * (the files are applied by hand), so this looks for the public tables and
 * functions each file creates:
 *
 *   applied     every object it creates is there
 *   partial     some are, some are not (a half-applied file, or a later drop)
 *   missing     none are there
 *   no_objects  the file creates no table or function (a column, a policy, a
 *               grant), so this check cannot say either way
 *
 * A table a later file drops is not expected from the earlier one.
 */
export type MigrationState = "applied" | "partial" | "missing" | "no_objects";

export interface PresentObjects {
  readonly tables: ReadonlySet<string>;
  readonly functions: ReadonlySet<string>;
}

export interface MigrationStatus {
  readonly name: string;
  readonly state: MigrationState;
  readonly found: number;
  readonly total: number;
}

export function statusOf(readings: readonly MigrationReading[], present: PresentObjects): MigrationStatus[] {
  const sorted = [...readings].sort((a, b) => a.number - b.number || a.name.localeCompare(b.name));
  return sorted.map((r, i) => {
    const droppedLater = new Set(sorted.slice(i + 1).flatMap((l) => l.dropsTables));
    const fnsDroppedLater = new Set(sorted.slice(i + 1).flatMap((l) => l.dropsFunctions));
    const tables = r.createsTables.filter((t) => !droppedLater.has(t));
    const fns = r.createsFunctions.filter((f) => !fnsDroppedLater.has(f));
    const total = tables.length + fns.length;
    const found = tables.filter((t) => present.tables.has(t)).length + fns.filter((f) => present.functions.has(f)).length;
    const state: MigrationState = total === 0 ? "no_objects" : found === total ? "applied" : found === 0 ? "missing" : "partial";
    return { name: r.name, state, found, total };
  });
}

export function formatStatus(rows: readonly MigrationStatus[]): string {
  return rows.map((r) => `${r.name.padEnd(48)} ${r.state.padEnd(10)} ${r.state === "no_objects" ? "" : `${r.found}/${r.total}`}`.trimEnd()).join("\n");
}
