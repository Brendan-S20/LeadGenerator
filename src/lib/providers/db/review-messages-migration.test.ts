import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REVIEW_MESSAGES_TABLE } from "@/app/_lib/review-requests/message-ids";

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0087_review_message_ids.sql"), "utf8");
const CODE = SQL.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n");

describe("0087_review_message_ids.sql", () => {
  it("is the only 0087, says it is not applied, and has a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0087_"))).toEqual(["0087_review_message_ids.sql"]);
    expect(SQL).toMatch(/^-- 0087: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #65/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates the adapter's table, tenant-keyed, with a unique Message-ID, and alters no other table", () => {
    expect(CODE).toContain(`create table ${REVIEW_MESSAGES_TABLE}`);
    expect(CODE).toMatch(/tenant_id\s+uuid not null references tenants\(id\) on delete cascade/);
    expect(CODE).toMatch(/customer_id\s+uuid not null references review_request_customers\(id\) on delete cascade/);
    expect(CODE).toMatch(/create unique index \w+ on review_request_messages \(message_id\)/);
    expect(CODE).not.toMatch(/alter table (?!review_request_messages)/i);
  });

  it("turns RLS on with the tenant policy and grants service_role select, insert and delete (retention) but never update", () => {
    expect(CODE).toMatch(/alter table review_request_messages enable row level security/);
    expect(CODE).toMatch(/owns_tenant\(tenant_id\)/);
    expect(CODE).toMatch(/revoke all on table review_request_messages from public, anon, authenticated, service_role/);
    expect(CODE).toMatch(/grant select, insert, delete on table review_request_messages to service_role/);
    expect(CODE).not.toMatch(/grant [^;]*update[^;]*review_request_messages/i);
    expect(CODE).toMatch(/create index \w+ on review_request_messages \(sent_at\)/);
  });

  it("pins the guard function's search_path to public, pg_temp, and leaves it SECURITY INVOKER", () => {
    expect(CODE).toMatch(/create function review_request_messages_guard\(\) returns trigger\s+language plpgsql\s+set search_path = public, pg_temp as/);
    expect(CODE).not.toMatch(/security definer/i);
  });
});
