import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SITE_PHOTO_HOLD_ACTOR_MAX, SITE_PHOTO_HOLD_OUTCOMES, SITE_PHOTO_HOLDS_TABLE } from "./site-photo-holds";
import { TAKEDOWN_REQUESTS_TABLE, TAKEDOWN_RESOLUTIONS, TAKEDOWN_SCOPES, TAKEDOWN_TARGET_MAX } from "./takedown-requests";

/**
 * Migration 0067 (issue #257) against the adapters. The table, the RLS and
 * the DOWN block are proven on a throwaway local Postgres by
 * scripts/takedown-holds-scratch-proof.sh; this checks the file's shape.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const NAME = "0067_takedown_scope_and_photo_holds.sql";
const SQL = readFileSync(join(DIR, NAME), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const quoted = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(",");

describe(NAME, () => {
  it("is the only 0067, says where it was applied, names the issue, the snapshot, the dry run and its down path", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0067_"))).toEqual([NAME]);
    expect(SQL).toMatch(/^-- 0067: /);
    expect(SQL).toMatch(/APPLIED to elbcbgvlkhavoebnepes/);
    expect(SQL).toMatch(/issue #257/);
    expect(SQL).toMatch(/-- PRE-CHANGE SNAPSHOT/);
    expect(SQL).toMatch(/-- DRY RUN \(by hand\): BEGIN;/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("adds scope with 'site' as the default, so every existing row reads as a whole-site request", () => {
    expect(TAKEDOWN_SCOPES[0]).toBe("site");
    expect(CODE).toContain(`add column scope text not null default 'site' constraint takedown_requests_scope_check check (scope in (${quoted(TAKEDOWN_SCOPES)}))`);
    expect(CODE).toContain(`length(btrim(target)) between 1 and ${TAKEDOWN_TARGET_MAX} and target !~ '[\\r\\n]'`);
    expect(CODE).toContain("add column media_id uuid");
    expect(CODE).toContain("check (scope = 'site' or target is not null)");
    expect(CODE).toContain("check (media_id is null or scope = 'photo')");
  });

  it("widens the resolution check to the adapter's list", () => {
    expect(CODE).toContain("alter table takedown_requests drop constraint takedown_requests_resolution_check;");
    expect(CODE).toContain(`resolution in (${quoted(TAKEDOWN_RESOLUTIONS)})`);
  });

  it("creates the holds table with one open hold per tenant and photo, and the outcome list", () => {
    expect(CODE).toMatch(new RegExp(`create table ${SITE_PHOTO_HOLDS_TABLE} \\(`));
    expect(CODE).toContain(`outcome in (${quoted(SITE_PHOTO_HOLD_OUTCOMES)})`);
    expect(CODE).toContain(`length(btrim(held_by)) between 1 and ${SITE_PHOTO_HOLD_ACTOR_MAX}`);
    expect(CODE).toContain(`request_id   uuid references ${TAKEDOWN_REQUESTS_TABLE}(id) on delete set null`);
    expect(CODE).toContain("create unique index site_photo_holds_one_open on site_photo_holds (tenant_id, media_id) where released_at is null;");
  });

  it("puts RLS and grants on the holds table exactly as 0039 put them on takedown_requests", () => {
    const of0039 = readFileSync(join(DIR, "0039_outreach_publish.sql"), "utf8");
    for (const line of [
      "alter table takedown_requests enable row level security;",
      "create policy takedown_requests_tenant_scoped on takedown_requests for all",
      "  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));",
      "revoke all on table takedown_requests from public, anon, authenticated, service_role;",
      "grant select, insert, update on table takedown_requests to service_role;",
    ]) {
      expect(of0039).toContain(line);
      expect(CODE).toContain(line.replaceAll("takedown_requests", SITE_PHOTO_HOLDS_TABLE));
    }
    expect(CODE).not.toMatch(/grant [^;]*delete/i);
  });

  it("touches no billing table and alters no table but takedown_requests", () => {
    expect(CODE).not.toMatch(/alter table (?!takedown_requests|site_photo_holds)/);
    expect(CODE).not.toMatch(/subscriptions/);
  });

  it("carries a DOWN script that names everything it adds", () => {
    const down = SQL.split("\n")
      .filter((l) => l.startsWith("--   ") && SQL.indexOf(l) > SQL.indexOf("-- DOWN (by hand)"))
      .map((l) => l.slice(5));
    expect(down).toContain("drop table if exists public.site_photo_holds;");
    expect(down).toContain("alter table public.takedown_requests drop column if exists scope;");
    expect(down).toContain("alter table public.takedown_requests drop column if exists target;");
    expect(down).toContain("alter table public.takedown_requests drop column if exists media_id;");
    expect(down.join("\n")).toContain("resolution in ('taken_offline','declined')");
  });
});
