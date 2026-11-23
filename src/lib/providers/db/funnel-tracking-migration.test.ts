import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0069 (funnel tracking): the file's shape, without a database.
 * The scratch-Postgres suite applies it for real when a cluster is present.
 */
const SQL = readFileSync(join(process.cwd(), "supabase/migrations/0069_funnel_tracking.sql"), "utf8");
const CODE = SQL.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n");

describe("0069_funnel_tracking.sql", () => {
  it("carries a pre-check, a post-check and rollback SQL, and says it is not applied", () => {
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/PRE-CHECK/);
    expect(SQL).toMatch(/POST-CHECK/);
    expect(SQL).toMatch(/ROLLBACK/);
    expect(SQL).toMatch(/drop column if exists intake_request_id/);
    expect(SQL).toMatch(/drop column if exists is_test/);
    expect(SQL).toMatch(/DEPLOY ORDER/);
  });

  it("adds is_test (not null, default false) and a nullable intake_request_id FK that sets null on delete", () => {
    expect(CODE).toMatch(/alter table trade_intake_requests\s+add column is_test boolean not null default false;/);
    expect(CODE).toMatch(/alter table tenants\s+add column intake_request_id uuid references trade_intake_requests \(id\) on delete set null;/);
  });

  it("is additive and leaves grants, subscriptions and the purge guards alone", () => {
    expect(CODE.replace(/on delete set null/g, "")).not.toMatch(/\bdrop\b|\bupdate\b|\bdelete\b|\btruncate\b/i);
    expect(CODE).not.toMatch(/\bgrant\b|\brevoke\b|policy|subscriptions/i);
    expect(CODE).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(CODE).not.toMatch(/concurrently/i);
  });
});
