import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { US_STATE_CODES } from "@/lib/geo/us-states";
import { INTEREST_TABLE, TRADE_INTAKE_COLUMNS, TRADE_INTAKE_TABLE } from "./postgres";

/**
 * Migration 0030 against the state list and the columns the adapter reads
 * and writes. The schema itself is a scratch-Postgres job; this checks the
 * file's shape without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0030_business_state.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0030_business_state.sql", () => {
  it("is the only 0030 and records where it was applied, names ADR-0033, and how to roll back", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0030_"))).toEqual(["0030_business_state.sql"]);
    expect(SQL).toMatch(/APPLIED to elbcbgvlkhavoebnepes/);
    expect(SQL).toMatch(/version 20261018000516 \(name 0030_business_state\)/);
    expect(SQL).not.toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/ADR-0033/);
    expect(SQL).toMatch(/drop column if exists state/);
  });

  it("runs inside a caller's transaction: no BEGIN, COMMIT or CONCURRENTLY", () => {
    expect(CODE).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(CODE).not.toMatch(/concurrently/i);
  });

  it("is additive: adds a nullable column to each table and drops nothing", () => {
    expect(CODE).not.toMatch(/\bdrop\b/i);
    expect(CODE).not.toMatch(/\bnot null\b/i);
    expect(CODE).not.toMatch(/^\s*(update|delete|truncate|create policy|grant)\s/im);
    for (const table of [INTEREST_TABLE, TRADE_INTAKE_TABLE]) {
      expect(CODE).toMatch(new RegExp(`alter table ${table}\\s+add column state text\\s+constraint ${table}_state_check check`));
    }
    expect(CODE.match(/alter table/gi)).toHaveLength(2);
  });

  it("allows exactly the fifty states plus DC in each CHECK", () => {
    const lists = [...CODE.matchAll(/state is null or state in \(([^)]*)\)/g)].map((m) =>
      [...m[1]!.matchAll(/'([A-Z]{2})'/g)].map((c) => c[1]).sort(),
    );
    expect(lists).toHaveLength(2);
    for (const list of lists) expect(list).toEqual([...US_STATE_CODES].sort());
  });

  it("ends in a postcondition block", () => {
    expect(CODE).toMatch(/do \$\$[\s\S]*raise exception '0030:[\s\S]*end \$\$;/);
  });

  it("is a column the trade intake adapter reads and writes", () => {
    expect(TRADE_INTAKE_COLUMNS).toContain("state");
  });
});
