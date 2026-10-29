import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FACT_EDIT_FIELDS, FACT_EDIT_SOURCES, FACT_EDITS_TABLE, POST_CLAIM_SOURCES, PRE_CLAIM_SOURCES } from "./fact-edits";

/**
 * Migration 0040 (issue #99) against the adapter's table, field list, stages
 * and sources. The schema itself is a scratch-Postgres job; this checks the
 * file's shape without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0040_fact_edits.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const quoted = (list: readonly string[]) => list.map((v) => `'${v}'`).join(",");
const squash = (s: string) => s.replace(/\s+/g, "");

describe("0040_fact_edits.sql", () => {
  it("is the only 0040, says it is not applied, and names the issue", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0040_"))).toEqual(["0040_fact_edits.sql"]);
    expect(SQL).toMatch(/^-- 0040: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #99/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates the adapter's table and stores no value column", () => {
    expect(CODE).toMatch(new RegExp(`create table ${FACT_EDITS_TABLE} \\(`));
    const table = CODE.slice(CODE.indexOf(`create table ${FACT_EDITS_TABLE}`), CODE.indexOf("comment on table fact_edits"));
    expect(table).not.toMatch(/\bvalue\b|\bjsonb\b|\bnote\b/);
  });

  it("its field list, stages and sources are the adapter's", () => {
    expect(squash(CODE)).toContain(squash(`fields <@ array[${quoted(FACT_EDIT_FIELDS)}]::text[]`));
    expect(squash(CODE)).toContain(squash(`check (source in (${quoted(FACT_EDIT_SOURCES)}))`));
    expect(squash(CODE)).toContain(squash(`stage = 'pre_claim' and source in (${quoted(PRE_CLAIM_SOURCES)})`));
    expect(squash(CODE)).toContain(squash(`stage = 'post_claim' and source in (${quoted(POST_CLAIM_SOURCES)})`));
    expect(CODE).toContain(`cardinality(fields) between 1 and ${FACT_EDIT_FIELDS.length}`);
  });

  it("is append-only, service_role only behind RLS, with the tenant policy", () => {
    expect(CODE).toMatch(/fact_edits rows are not changed or deleted/);
    expect(CODE).toMatch(/alter table fact_edits enable row level security;/);
    expect(CODE).toMatch(/create policy fact_edits_tenant_scoped on fact_edits for all/);
    expect(CODE).toMatch(/revoke all on table fact_edits from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert on table fact_edits to service_role;/);
  });

  it("adds the closing edit to change_requests and keeps every 0026 rule", () => {
    expect(CODE).toMatch(/alter table change_requests\s+add column closed_by_edit_id uuid references fact_edits\(id\)/);
    expect(CODE).toMatch(/grant update \(closed_by_edit_id\) on table change_requests to service_role;/);
    const g0026 = readFileSync(join(DIR, "0026_change_requests.sql"), "utf8");
    for (const rule of ["a change request cannot be changed, only its status", "status_changed_at is required when status changes", "change_requests rows are not deleted"]) {
      expect(g0026).toContain(rule);
      expect(CODE).toContain(rule);
    }
    expect(CODE).toMatch(/the closing edit is set once/);
    expect(CODE).toMatch(/a closing edit is recorded only when the request is done/);
  });

  it("alters no other table", () => {
    expect(CODE.match(/alter table (\w+)/g)?.sort()).toEqual(["alter table change_requests", "alter table fact_edits"]);
  });
});
