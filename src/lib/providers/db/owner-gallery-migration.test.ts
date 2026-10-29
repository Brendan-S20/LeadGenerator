import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OWNER_GALLERY_ACTOR_MAX, OWNER_GALLERY_CAPTION_MAX, OWNER_GALLERY_MAX_PAIRS, OWNER_GALLERY_TABLE } from "./owner-gallery";

/**
 * Migration 0041 (issue #66) against the adapter's table name and limits. The
 * schema itself is a scratch-Postgres job; this checks the file's shape
 * without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0041_owner_gallery_pairs.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0041_owner_gallery_pairs.sql", () => {
  it("is the only 0041, says it is not applied, and names the issue", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0041_"))).toEqual(["0041_owner_gallery_pairs.sql"]);
    expect(SQL).toMatch(/^-- 0041: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #66/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates the adapter's table, tenant-keyed, and alters no other table", () => {
    expect(CODE).toMatch(new RegExp(`create table ${OWNER_GALLERY_TABLE} \\(`));
    expect(CODE).toMatch(/tenant_id\s+uuid not null references tenants\(id\) on delete cascade/);
    expect(CODE).toMatch(/before_media_id\s+uuid not null references media\(id\) on delete cascade/);
    expect(CODE).toMatch(/after_media_id\s+uuid not null references media\(id\) on delete cascade/);
    expect(CODE).not.toMatch(/alter table (?!owner_gallery_pairs)/);
  });

  it("its limits are the adapter's", () => {
    expect(CODE).toContain(`length(btrim(caption)) between 1 and ${OWNER_GALLERY_CAPTION_MAX}`);
    expect(CODE).toContain(`length(btrim(set_by)) between 1 and ${OWNER_GALLERY_ACTOR_MAX}`);
    expect(CODE).toContain(`>= ${OWNER_GALLERY_MAX_PAIRS} then`);
  });

  it("holds one pair per photo, owner uploads of the same tenant only", () => {
    expect(CODE).toMatch(/unique index owner_gallery_pairs_before_once on owner_gallery_pairs \(tenant_id, before_media_id\)/);
    expect(CODE).toMatch(/unique index owner_gallery_pairs_after_once on owner_gallery_pairs \(tenant_id, after_media_id\)/);
    expect(CODE).toContain("m.tenant_id = new.tenant_id");
    expect(CODE).toContain("m.license = 'owner_upload'");
    expect(CODE).toContain("before_media_id <> after_media_id");
  });

  it("is service_role only behind RLS, with the tenant policy", () => {
    expect(CODE).toMatch(/alter table owner_gallery_pairs enable row level security;/);
    expect(CODE).toMatch(/create policy owner_gallery_pairs_tenant_scoped on owner_gallery_pairs for all/);
    expect(CODE).toMatch(/revoke all on table owner_gallery_pairs from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert, update, delete on table owner_gallery_pairs to service_role;/);
  });
});
