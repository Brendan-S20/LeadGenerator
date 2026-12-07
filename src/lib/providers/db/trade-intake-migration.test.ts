import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TRADE_INTAKE_COLUMNS, TRADE_INTAKE_TABLE } from "./postgres";

/**
 * Migration 0028 against the columns `postgresDb().tradeIntake` reads and
 * writes. The schema itself is a scratch-Postgres job; this checks the file's
 * shape and the column list without a database.
 */

const SQL = readFileSync(join(process.cwd(), "supabase/migrations/0028_trade_intake.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

function createdColumns(): string[] {
  const body = CODE.match(/create table trade_intake_requests \(([\s\S]*?)\n\);/)?.[1];
  if (!body) throw new Error("no create table in 0028");
  return body
    .split("\n")
    .map((line) => line.trim().match(/^([a-z_]+)\s/)?.[1])
    .filter((name): name is string => Boolean(name));
}

describe("0028_trade_intake.sql", () => {
  it("records where it was applied, that it follows 0029, names ADR-0032, and how to roll back", () => {
    expect(SQL).toMatch(/APPLIED to north-leads on 2026-10-17/);
    expect(SQL).toMatch(/version 20261017161613/);
    expect(SQL).toMatch(/after 0029/);
    expect(SQL).toMatch(/ADR-0032/);
    expect(SQL).toMatch(/drop table if exists trade_intake_requests/);
  });

  it("runs inside a caller's transaction: no BEGIN, COMMIT or CONCURRENTLY", () => {
    expect(CODE).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(CODE).not.toMatch(/concurrently/i);
  });

  it("creates one table, with RLS on, no policy, and only service_role granted", () => {
    expect(CODE.match(/create table/gi)).toHaveLength(1);
    expect(CODE).toMatch(/alter table trade_intake_requests enable row level security;/);
    expect(CODE).not.toMatch(/create policy/i);
    expect(CODE).toMatch(/revoke all on table trade_intake_requests from public, anon, authenticated;/);
    expect(CODE).toMatch(/grant select, insert on table trade_intake_requests to service_role;/);
    expect(CODE).not.toMatch(/grant [^;]* to (anon|authenticated)/i);
  });

  it("is additive: no drop, alter column or update outside the rollback note", () => {
    expect(CODE).not.toMatch(/\bdrop\b/i);
    expect(CODE).not.toMatch(/alter table (?!trade_intake_requests enable row level security)/i);
    expect(CODE).not.toMatch(/^\s*(update|delete|truncate)\s/im);
  });

  it("has exactly the columns the adapter reads and writes, less 0030's state, 0069's is_test and 0072's street", () => {
    expect(TRADE_INTAKE_TABLE).toBe("trade_intake_requests");
    expect(createdColumns().sort()).toEqual(TRADE_INTAKE_COLUMNS.filter((c) => c !== "state" && c !== "is_test" && c !== "street").sort());
  });

  it("names the CHECKs the fake raises (Postgres's default names for inline checks)", () => {
    for (const column of ["business_name", "trade", "owner_name", "email", "phone", "city", "services", "emergency", "consent_email"]) {
      expect(CODE).toMatch(new RegExp(`^\\s*${column}\\s+[^\\n]*\\bcheck\\b`, "m"));
    }
  });
});

describe("0072_trade_intake_street.sql (issue #484)", () => {
  const SQL72 = readFileSync(join(process.cwd(), "supabase/migrations/0072_trade_intake_street.sql"), "utf8");
  const CODE72 = SQL72.split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

  it("adds only the nullable street column the adapter reads, and says it is not applied", () => {
    expect(TRADE_INTAKE_COLUMNS).toContain("street");
    expect(CODE72.trim()).toBe("alter table trade_intake_requests add column if not exists street text;");
    expect(SQL72).toMatch(/NOT APPLIED/);
    expect(SQL72).toMatch(/drop column if exists street/);
  });
});
