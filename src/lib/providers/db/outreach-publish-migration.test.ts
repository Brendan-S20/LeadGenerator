import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OUTREACH_RESULT } from "@/app/_lib/publish/outreach";
import { TAKEDOWN_ACTOR_MAX, TAKEDOWN_EMAIL_MAX, TAKEDOWN_MESSAGE_MAX, TAKEDOWN_NAME_MAX, TAKEDOWN_RELATIONSHIPS, TAKEDOWN_REQUESTS_TABLE, TAKEDOWN_RESOLUTIONS } from "./takedown-requests";

/**
 * Migration 0039 (issue #98) against the adapter and the outreach publish.
 * The rule and the table themselves are proven on scratch Postgres in
 * src/app/_lib/publish/outreach.pg.test.ts; this checks the file's shape.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0039_outreach_publish.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const quoted = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(",");

describe("0039_outreach_publish.sql", () => {
  it("is the only 0039, says it is not applied, names the issue and its down path", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0039_"))).toEqual(["0039_outreach_publish.sql"]);
    expect(SQL).toMatch(/^-- 0039: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #98/);
    expect(SQL).toMatch(/-- DOWN \(by hand, restores 0035/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("the serving rule keeps 0035's paid branch and adds the outreach branch on the publish ledger's result", () => {
    expect(CODE).toMatch(/create or replace function resolve_published_tenant\(p_slug text\) returns text/);
    expect(CODE).toContain("when s.state in ('active', 'past_due') and s.live is not null");
    expect(CODE).toContain("then case when s.live then 'live' else 'test' end");
    expect(CODE).toContain("when coalesce(s.state, 'none') in ('none', 'claimed')");
    expect(CODE).toContain(`) = '${OUTREACH_RESULT}'`);
    expect(CODE).toContain("and t.status = 'live'");
    expect(CODE).toContain("and t.published_at is not null");
    expect(CODE).toMatch(/security definer\s+set search_path = public/);
    expect(CODE).not.toMatch(/resolve_custom_domain/);
  });

  it("creates the adapter's table with its lists and limits, and touches no billing table", () => {
    expect(CODE).toMatch(new RegExp(`create table ${TAKEDOWN_REQUESTS_TABLE} \\(`));
    expect(CODE).toContain(`relationship in (${quoted(TAKEDOWN_RELATIONSHIPS)})`);
    // 0039's own list; 0067 widens it (takedown-scope-migration.test.ts).
    expect(CODE).toContain(`resolution in (${quoted(TAKEDOWN_RESOLUTIONS.slice(0, 2))})`);
    expect(CODE).toContain(`length(btrim(requester_name)) between 1 and ${TAKEDOWN_NAME_MAX}`);
    expect(CODE).toContain(`length(btrim(requester_email)) between 3 and ${TAKEDOWN_EMAIL_MAX}`);
    expect(CODE).toContain(`length(btrim(message)) between 1 and ${TAKEDOWN_MESSAGE_MAX}`);
    expect(CODE).toContain(`length(btrim(resolved_by)) between 1 and ${TAKEDOWN_ACTOR_MAX}`);
    expect(CODE).not.toMatch(/alter table (?!takedown_requests)/);
    expect(CODE).not.toMatch(/subscriptions\s+(add|alter|drop)|update subscriptions|insert into subscriptions/);
  });

  it("is service_role only behind RLS with the tenant policy, and has no delete grant", () => {
    expect(CODE).toMatch(/alter table takedown_requests enable row level security;/);
    expect(CODE).toMatch(/create policy takedown_requests_tenant_scoped on takedown_requests for all/);
    expect(CODE).toMatch(/revoke all on table takedown_requests from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert, update on table takedown_requests to service_role;/);
  });
});
