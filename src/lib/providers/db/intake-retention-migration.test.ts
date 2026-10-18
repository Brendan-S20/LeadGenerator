import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INTEREST_TABLE, TRADE_INTAKE_TABLE } from "./postgres";

/**
 * Migration 0034 (issue #39): DELETE on the two request tables to
 * service_role, and nothing else. The grants themselves are a scratch
 * Postgres job; this checks the file's shape without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0034_intake_retention.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0034_intake_retention.sql", () => {
  it("is the only 0034, says APPLIED with its version, names issue #39 and how to reverse it", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0034_"))).toEqual(["0034_intake_retention.sql"]);
    expect(SQL).toMatch(/^-- 0034:/);
    expect(SQL).toMatch(/APPLIED to elbcbgvlkhavoebnepes/);
    expect(SQL).toMatch(/20261018042408 \(name 0034_intake_retention\)/);
    expect(SQL).not.toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #39/);
    expect(SQL).toMatch(/revoke delete on table trade_intake_requests from service_role;/);
    expect(SQL).toMatch(/revoke delete on table interest_submissions from service_role;/);
  });

  it("runs inside a caller's transaction: no BEGIN, COMMIT or CONCURRENTLY", () => {
    expect(CODE).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(CODE).not.toMatch(/concurrently/i);
  });

  it("grants DELETE on exactly the two request tables to service_role, and nothing else", () => {
    const grants = [...CODE.matchAll(/^\s*grant\s+([^;]+);/gim)].map((m) => m[1]!.replace(/\s+/g, " ").trim());
    expect(grants.sort()).toEqual([`delete on table ${INTEREST_TABLE} to service_role`, `delete on table ${TRADE_INTAKE_TABLE} to service_role`].sort());
    // Outside string literals (the postcondition names anon and authenticated to check them), no role but service_role.
    expect(CODE.replace(/'[^']*'/g, "''")).not.toMatch(/\b(anon|authenticated|public)\b/i);
    expect(CODE).not.toMatch(/^\s*(revoke|create|alter|drop|update|delete|insert|truncate)\s/im);
    expect(CODE).not.toMatch(/disable row level security/i);
  });

  it("ends in a postcondition that checks RLS, no policy, no anon or authenticated privilege, and service_role's three", () => {
    expect(CODE).toMatch(/do \$\$[\s\S]*end \$\$;/);
    expect(CODE).toMatch(/relrowsecurity/);
    expect(CODE).toMatch(/pg_policies/);
    expect(CODE).toMatch(/array\['anon', 'authenticated'\]/);
    expect(CODE).toMatch(/array\['SELECT', 'INSERT', 'DELETE'\]/);
    expect(CODE).toMatch(/raise exception '0034: service_role lacks/);
    expect(CODE).toMatch(/array\['interest_submissions', 'trade_intake_requests'\]/);
  });
});
