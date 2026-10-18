import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SSL_STATUSES, TENANT_DOMAINS_TABLE } from "./tenant-domains";
import { TENANT_DOMAIN_COLS } from "./tenant-domains-postgres";

/**
 * Migration 0033 against the SSL values and the column the tenant_domains
 * adapter reads and writes. The schema itself is a scratch-Postgres job
 * (`src/app/_lib/domains/tenant-domains.pg.test.ts`); this checks the file's
 * shape without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0033_tenant_domain_ssl.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0033_tenant_domain_ssl.sql", () => {
  it("is the only 0033, says it is applied with its version, names ADR-0035 and how to roll back", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0033_"))).toEqual(["0033_tenant_domain_ssl.sql"]);
    expect(SQL).toMatch(/^-- 0033: /);
    expect(SQL).toMatch(/APPLIED to elbcbgvlkhavoebnepes/);
    expect(SQL).toMatch(/version 20261018060728 \(name 0033_tenant_domain_ssl\)/);
    expect(SQL).not.toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/ADR-0035/);
    expect(SQL).toMatch(/--\s+alter table tenant_domains drop column if exists ssl_status;/);
  });

  it("runs inside a caller's transaction: no BEGIN, COMMIT or CONCURRENTLY", () => {
    expect(CODE).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(CODE).not.toMatch(/concurrently/i);
  });

  it("is additive: one nullable column and its update grant, nothing dropped or rewritten", () => {
    expect(CODE).not.toMatch(/\bdrop\b/i);
    expect(CODE).not.toMatch(/\bnot null\b/i);
    expect(CODE).not.toMatch(/^\s*(update|delete|truncate|create policy|revoke)\s/im);
    expect(CODE).toMatch(new RegExp(`alter table ${TENANT_DOMAINS_TABLE}\\s+add column ssl_status text\\s+constraint tenant_domains_ssl_status_check check`));
    expect(CODE.match(/alter table/gi)).toHaveLength(1);
    expect(CODE).toMatch(/grant update \(ssl_status\) on table tenant_domains to service_role;/);
    expect(CODE.match(/\bgrant\b/gi)).toHaveLength(1);
  });

  it("allows exactly the adapter's SSL values", () => {
    const m = CODE.match(/ssl_status is null or ssl_status in \(([^)]*)\)/);
    expect(m).not.toBeNull();
    const values = [...m![1]!.matchAll(/'([a-z]+)'/g)].map((c) => c[1]).sort();
    expect(values).toEqual([...SSL_STATUSES].sort());
  });

  it("does not touch the serving rule", () => {
    expect(CODE).not.toMatch(/resolve_custom_domain/);
  });

  it("ends in a postcondition block", () => {
    expect(CODE).toMatch(/do \$\$[\s\S]*raise exception '0033:[\s\S]*end \$\$;\s*$/);
  });

  it("is a column the tenant_domains adapter reads", () => {
    expect(TENANT_DOMAIN_COLS).toContain("ssl_status");
  });
});
