import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FACT_CORRECTION_LEGACY_SOURCES, FACT_CORRECTION_STORED_SOURCES, FACT_CORRECTION_VERIFIED_SOURCES } from "./types";

/**
 * Migration 0031 (issue #40) against the source lists the app writes and
 * reads. The schema itself is a scratch-Postgres job
 * (src/app/_lib/sites/verified-source.pg.test.ts); this checks the file's
 * shape without a database.
 */

const FILE = "0031_practice_area_source_names.sql";
const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, FILE), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const REVERSE = SQL.slice(SQL.indexOf("-- ------------------------------------------------------------------ reverse"));

/** The header's applied state, in one place: applied 2026-10-18 at 1:14 AM ET. */
function expectAppliedState(sql: string): void {
  expect(sql).toMatch(/APPLIED to elbcbgvlkhavoebnepes/);
  expect(sql).toMatch(/version 20261018051456 \(name 0031_practice_area_source_names\)/);
  expect(sql).not.toMatch(/NOT APPLIED/);
}

describe("0031_practice_area_source_names.sql", () => {
  it("is the only 0031, records whether it was applied, names issue #40 and how to roll back", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0031_"))).toEqual([FILE]);
    expectAppliedState(SQL);
    expect(SQL).toMatch(/issue #40/);
    expect(SQL).toMatch(/EXISTING ROWS ARE NOT UPDATED/);
    expect(REVERSE).toMatch(/0031 reverse refused/);
  });

  it("runs inside a caller's transaction: no BEGIN, COMMIT or CONCURRENTLY", () => {
    expect(CODE).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(CODE).not.toMatch(/concurrently/i);
  });

  it("replaces only the one CHECK, in one statement, and touches no row, grant, policy or RLS setting", () => {
    expect(CODE.match(/alter table/gi)).toHaveLength(1);
    expect(CODE).toMatch(
      /alter table fact_corrections\s+drop constraint fact_corrections_verified_source_check,\s+add constraint fact_corrections_verified_source_check check/,
    );
    expect(CODE.match(/\bdrop\b/gi)).toHaveLength(1);
    expect(CODE).not.toMatch(/^\s*(update|delete|insert|truncate|create policy|drop policy|grant|revoke)\s/im);
    expect(CODE).not.toMatch(/row level security/i);
  });

  it("the CHECK is the written names in the app's order, then the three legacy names", () => {
    const lists = [...CODE.matchAll(/verified_source is null or verified_source in \(([^)]*)\)/g)].map((m) =>
      [...m[1]!.matchAll(/'([^']+)'/g)].map((c) => c[1]),
    );
    expect(lists).toEqual([[...FACT_CORRECTION_STORED_SOURCES]]);
    expect(lists[0]).toEqual([...FACT_CORRECTION_VERIFIED_SOURCES, ...Object.keys(FACT_CORRECTION_LEGACY_SOURCES)]);
  });

  it("ends in a postcondition block that reads the definition and inserts nothing", () => {
    const post = CODE.slice(CODE.lastIndexOf("do $$"));
    expect(post).toMatch(/pg_get_constraintdef\(oid\)/);
    expect(post).toContain("'''State bar directory'''");
    expect(post).toContain("'''LARA'''");
    expect(post).toMatch(/raise exception '0031:[\s\S]*end \$\$;/);
    expect(post).not.toMatch(/\binsert\b/i);
  });

  it("the commented reverse restores 0023's six names exactly", () => {
    const sql0023 = readFileSync(join(DIR, "0023_fact_correction_verified_source.sql"), "utf8").replace(/^\s*--.*$/gm, "");
    const listOf = (text: string) => {
      const m = /verified_source is null or verified_source in \(([^)]*)\)/.exec(text);
      return m ? [...m[1]!.matchAll(/'([^']+)'/g)].map((c) => c[1]) : null;
    };
    const reverseCode = REVERSE.split("\n")
      .filter((line) => line.startsWith("--   "))
      .map((line) => line.slice(5))
      .join("\n");
    expect(listOf(reverseCode)).toEqual(listOf(sql0023));
    expect(listOf(sql0023)).toEqual(["own website", "State Bar of Michigan directory", "DIFS licence lookup", "FINRA BrokerCheck", "SEC adviser search", "LARA"]);
  });
});
