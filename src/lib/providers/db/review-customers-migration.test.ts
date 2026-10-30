import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  REVIEW_ACTOR_MAX,
  REVIEW_CUSTOMER_EMAIL_MAX,
  REVIEW_CUSTOMER_EMAIL_MIN,
  REVIEW_CUSTOMER_NAME_MAX,
  REVIEW_CUSTOMER_SOURCES,
  REVIEW_CUSTOMERS_MAX,
  REVIEW_CUSTOMERS_TABLE,
  REVIEW_REMINDER_AFTER_DAYS,
  REVIEW_SEND_OUTCOMES,
  REVIEW_STATEMENT_MAX,
} from "./review-customers";

/**
 * Migration 0042 (issue #65) against the adapter's table name and limits. The
 * schema itself is proven on a scratch cluster (review-customers.pg.test.ts);
 * this checks the file's shape without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0042_review_request_customers.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

describe("0042_review_request_customers.sql", () => {
  it("is the only 0042, says it is not applied, and names the issue", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0042_"))).toEqual(["0042_review_request_customers.sql"]);
    expect(SQL).toMatch(/^-- 0042: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #65/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates the adapter's table, tenant-keyed, and alters no other table", () => {
    expect(CODE).toMatch(new RegExp(`create table ${REVIEW_CUSTOMERS_TABLE} \\(`));
    expect(CODE).toMatch(/tenant_id\s+uuid not null references tenants\(id\) on delete cascade/);
    expect(CODE).not.toMatch(/alter table (?!review_request_customers)/);
    expect(CODE).not.toMatch(/outbound_suppressions/);
  });

  it("its limits, sources and outcomes are the adapter's", () => {
    expect(CODE).toContain(`length(btrim(name)) between 1 and ${REVIEW_CUSTOMER_NAME_MAX}`);
    expect(CODE).toContain(`length(email) between ${REVIEW_CUSTOMER_EMAIL_MIN} and ${REVIEW_CUSTOMER_EMAIL_MAX}`);
    expect(CODE).toContain(`length(btrim(owner_statement)) between 1 and ${REVIEW_STATEMENT_MAX}`);
    expect(CODE).toContain(`length(btrim(stated_by)) between 1 and ${REVIEW_ACTOR_MAX}`);
    expect(CODE).toContain(`source in (${list(REVIEW_CUSTOMER_SOURCES)})`);
    expect(CODE).toContain(`request_outcome in (${list(REVIEW_SEND_OUTCOMES)})`);
    expect(CODE).toContain(`reminder_outcome in (${list(REVIEW_SEND_OUTCOMES)})`);
    expect(CODE).toContain(`reminder_at >= request_at + interval '${REVIEW_REMINDER_AFTER_DAYS} days'`);
    expect(CODE).toContain(`>= ${REVIEW_CUSTOMERS_MAX} then`);
  });

  it("holds one row per address per tenant, a normalized address, and a reminder only after a sent request", () => {
    expect(CODE).toMatch(/unique index review_request_customers_once on review_request_customers \(tenant_id, email\)/);
    expect(CODE).toContain("email = lower(btrim(email))");
    // The NULL-safe form: `request_outcome = 'sent'` would let a NULL outcome pass the CHECK.
    expect(CODE).toContain("request_outcome is not distinct from 'sent' and request_at is not null");
    // Consent is withdrawable (compliance on #65, item 5): a canceled reminder is never claimed.
    expect(CODE).toContain("reminder_canceled_at is null or (request_at is not null and reminder_at is null)");
    expect(CODE).toContain("old.reminder_canceled_at is not null and new.reminder_canceled_at is distinct from old.reminder_canceled_at");
  });

  it("writes each send column once, sends nothing on insert, and keeps a claimed row", () => {
    expect(CODE).toMatch(/before insert or update or delete on review_request_customers/);
    expect(CODE).toContain("a request or reminder is recorded once");
    expect(CODE).toContain("a new customer has sent nothing");
    expect(CODE).toContain("a customer whose request was claimed is kept");
    expect(CODE).toContain("only the request and reminder columns may change");
  });

  it("is service_role only behind RLS, with the tenant policy", () => {
    expect(CODE).toMatch(/alter table review_request_customers enable row level security;/);
    expect(CODE).toMatch(/create policy review_request_customers_tenant_scoped on review_request_customers for all\s+using \(owns_tenant\(tenant_id\)\) with check \(owns_tenant\(tenant_id\)\)/);
    expect(CODE).toMatch(/revoke all on table review_request_customers from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert, update, delete on table review_request_customers to service_role;/);
  });
});
