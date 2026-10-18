import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PAGES_SHA256_PATTERN,
  PUBLISH_EVENT_ACTIONS,
  PUBLISH_EVENTS_TABLE,
  PUBLISH_RESULT_PATTERN,
  PUBLISH_REVIEWS_TABLE,
  RESOLVE_PUBLISHED_FUNCTION,
} from "./publishing";

/**
 * Migration 0032 against the adapter's table names, its action list and its
 * code patterns. The schema itself is a scratch-Postgres job
 * (`src/app/_lib/publish/publish.pg.test.ts`); this checks the file's shape
 * without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0032_publish_reviews.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0032_publish_reviews.sql", () => {
  it("is the only 0032, says it is applied with its version, names ADR-0034 and how to roll back", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0032_"))).toEqual(["0032_publish_reviews.sql"]);
    // 0031 is the practice-area source names migration (#40), applied on its own.
    expect(readdirSync(DIR).filter((f) => f.startsWith("0031_"))).toEqual(["0031_practice_area_source_names.sql"]);
    expect(SQL).toMatch(/^-- 0032: /);
    expect(SQL).toMatch(/APPLIED to elbcbgvlkhavoebnepes/);
    expect(SQL).toMatch(/version 20261018061042 \(name 0032_publish_reviews\)/);
    expect(SQL).not.toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/ADR-0034/);
    expect(SQL).toMatch(/--\s+drop function if exists resolve_published_tenant\(text\);/);
    expect(SQL).toMatch(/--\s+drop table if exists publish_events;/);
    expect(SQL).toMatch(/--\s+drop table if exists publish_reviews;/);
  });

  it("runs inside a caller's transaction: no BEGIN, COMMIT or CONCURRENTLY", () => {
    expect(CODE).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(CODE).not.toMatch(/concurrently/i);
  });

  it("is additive: creates its own objects, alters and drops nothing that exists", () => {
    expect(CODE).not.toMatch(/\bdrop\b/i);
    expect(CODE).not.toMatch(/^\s*alter table (?!publish_reviews|publish_events)/im);
    expect(CODE).not.toMatch(/^\s*(update|delete|truncate|create policy)\s/im);
    expect(CODE).toMatch(new RegExp(`create table ${PUBLISH_REVIEWS_TABLE} \\(`));
    expect(CODE).toMatch(new RegExp(`create table ${PUBLISH_EVENTS_TABLE} \\(`));
    expect(CODE).toMatch(new RegExp(`create function ${RESOLVE_PUBLISHED_FUNCTION}\\(p_slug text\\) returns text`));
  });

  it("keeps RLS on with no policy and grants only service_role, select and insert", () => {
    for (const table of [PUBLISH_REVIEWS_TABLE, PUBLISH_EVENTS_TABLE]) {
      expect(CODE).toMatch(new RegExp(`alter table ${table} enable row level security;`));
      expect(CODE).toMatch(new RegExp(`revoke all on table ${table} from public, anon, authenticated, service_role;`));
      expect(CODE).toMatch(new RegExp(`grant select, insert on table ${table} to service_role;`));
      expect(CODE).toMatch(new RegExp(`create trigger ${table}_append_only before update or delete on ${table}`));
    }
    const grants = [...CODE.matchAll(/^\s*grant .*$/gim)].map((m) => m[0].trim());
    for (const g of grants) expect(g).toMatch(/to service_role;$/);
    expect(CODE).toMatch(/revoke all on function resolve_published_tenant\(text\) from public, anon, authenticated;/);
    expect(CODE).toMatch(/grant execute on function resolve_published_tenant\(text\) to service_role;/);
  });

  it("the serving rule wants live, published and an active plan, and answers the plan's mode", () => {
    const fn = CODE.slice(CODE.indexOf(`create function ${RESOLVE_PUBLISHED_FUNCTION}`));
    expect(fn).toMatch(/security definer/);
    expect(fn).toMatch(/set search_path = public/);
    expect(fn).toMatch(/t\.status = 'live'/);
    expect(fn).toMatch(/t\.published_at is not null/);
    expect(fn).toMatch(/s\.state = 'active'/);
    expect(fn).toMatch(/case when s\.live then 'live' else 'test' end/);
  });

  it("mirrors the adapter's action list and code patterns", () => {
    const actions = CODE.match(/action in \(([^)]*)\)/)?.[1]?.match(/'([a-z]+)'/g)?.map((a) => a.slice(1, -1));
    expect(actions).toEqual([...PUBLISH_EVENT_ACTIONS]);
    expect(CODE).toContain(`result ~ '${PUBLISH_RESULT_PATTERN.source}'`);
    expect(CODE).toContain(`pages_sha256 ~ '${PAGES_SHA256_PATTERN.source}'`);
  });

  it("opens with a precondition block and ends in a postcondition block", () => {
    expect(CODE.trim().indexOf("do $$")).toBeLessThan(CODE.indexOf("create table"));
    expect(CODE).toMatch(/do \$\$[\s\S]*raise exception '0032: RLS is off[\s\S]*end \$\$;\s*$/);
  });
});
