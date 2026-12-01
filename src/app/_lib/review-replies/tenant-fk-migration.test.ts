import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0070 (issue #69): a reply's tenant is its review's tenant. This
 * checks the file only, without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0070_review_reply_same_tenant.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0070_review_reply_same_tenant.sql", () => {
  it("is the only 0070, says it is not applied, names the issue and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0070_"))).toEqual(["0070_review_reply_same_tenant.sql"]);
    expect(SQL).toMatch(/^-- 0070: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #69/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("keys the reply to its review and tenant together, cascading as 0001 did", () => {
    expect(CODE).toMatch(/add constraint reviews_id_tenant_key unique \(id, tenant_id\)/);
    expect(CODE).toMatch(/foreign key \(review_id, tenant_id\) references public\.reviews \(id, tenant_id\) on delete cascade/);
  });

  it("guards both adds, and drops the old key only after the new one, in the same statement", () => {
    expect(CODE.match(/if not exists \(\s*select 1 from pg_constraint/g)).toHaveLength(2);
    const block = CODE.split("do $$").at(-1)!.split("end $$;")[0]!;
    const added = block.indexOf("add constraint review_replies_review_tenant_fkey");
    const dropped = block.indexOf("drop constraint if exists review_replies_review_id_fkey");
    expect(added).toBeGreaterThan(-1);
    expect(dropped).toBeGreaterThan(added);
  });

  it("changes no data, column, grant or policy", () => {
    expect(CODE).not.toMatch(/\b(insert into|update|delete from|truncate|grant|revoke|create policy|drop policy|drop table|drop column|add column)\b/i);
  });
});
