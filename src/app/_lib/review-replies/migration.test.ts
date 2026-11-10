import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0050 (issue #69) against the reply store's shape. Not applied to
 * any database; this checks the file only.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0050_review_reply_approval.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0050_review_reply_approval.sql", () => {
  it("is the only 0050, says it is not applied, names the issue and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0050_"))).toEqual(["0050_review_reply_approval.sql"]);
    expect(SQL).toMatch(/^-- 0050: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #69/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("is additive: no drop of a column or table, and refuses to run over rows", () => {
    expect(CODE).not.toMatch(/drop (column|table)/i);
    expect(CODE).toMatch(/if exists \(select 1 from review_replies\) then/);
  });

  it("adds every column the store row needs", () => {
    for (const column of ["connection_id", "draft_source", "owner_edited", "approved_by", "approved_at", "approved_text_hash", "published_at", "updated_at"]) {
      expect(CODE).toMatch(new RegExp(`add column ${column} `));
    }
    expect(CODE).toMatch(/approved_text_hash ~ '\^\[0-9a-f\]\{64\}\$'/);
    expect(CODE).toMatch(/foreign key \(connection_id, tenant_id\) references gbp_connections \(id, tenant_id\) on delete cascade/);
  });

  it("holds the approval rules in the database too", () => {
    expect(CODE).toMatch(/review_replies_approval_whole/);
    expect(CODE).toMatch(/status not in \('approved', 'published'\) or approved_by is not null/);
    expect(CODE).toMatch(/\(status = 'published'\) = \(published_at is not null\)/);
  });

  it("never stores the reviewer's name or the review text", () => {
    expect(CODE).not.toMatch(/reviewer|author|comment/i);
  });

  it("takes the owner session's direct write away (service_role only)", () => {
    expect(CODE).toMatch(/drop policy if exists tenant_scoped on review_replies;/);
    expect(CODE).toMatch(/revoke all on review_replies from public, anon, authenticated;/);
    expect(CODE).not.toMatch(/create policy/);
  });
});
