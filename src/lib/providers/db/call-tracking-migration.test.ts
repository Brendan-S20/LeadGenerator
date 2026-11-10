import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CALL_LOG_TABLE, CALL_RECORDING_CLASS, CALL_SOURCES, CALL_STATUSES, CALLER_ID_MODES, E164_SHAPE, TRACKING_NUMBERS_TABLE } from "./call-tracking";

/**
 * Migration 0049 (issue #11) against the adapter's names and shapes, the way
 * directory-migration.test.ts checks 0048. The file's shape, without a
 * database: it is not applied anywhere.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0049_call_tracking.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0049_call_tracking.sql", () => {
  it("is the only 0049, says it is not applied, and names the issue", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0049_"))).toEqual(["0049_call_tracking.sql"]);
    expect(SQL).toMatch(/^-- 0049: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #11\b/);
    expect(SQL).toMatch(/BEGIN \.\.\. ROLLBACK dry run/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates the adapter's two tables keyed by tenant and alters no other table", () => {
    expect(CODE).toMatch(new RegExp(`create table ${TRACKING_NUMBERS_TABLE} \\(`));
    expect(CODE).toMatch(new RegExp(`create table ${CALL_LOG_TABLE} \\(`));
    expect(CODE).toMatch(/tenant_id\s+uuid not null references tenants\(id\) on delete cascade/);
    expect(CODE).not.toMatch(/alter table (?!tracking_numbers|call_log)/);
    expect(CODE).not.toMatch(/drop table/);
  });

  it("its lists are the adapter's", () => {
    const list = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(", ");
    expect(CODE).toContain(`source in (${list(CALL_SOURCES)})`);
    expect(CODE).toContain(`status in (${list(CALL_STATUSES)})`);
    expect(CODE).toContain(`caller_id_mode in (${list(CALLER_ID_MODES)})`);
    expect(CODE).toContain(`e164 ~ '${E164_SHAPE.source.replace("\\+", "\\+")}'`);
    expect(CODE).toContain(`alter type action_class add value if not exists '${CALL_RECORDING_CLASS}'`);
  });

  it("recording is off by default and needs a grant", () => {
    expect(CODE).toMatch(/recording_enabled\s+boolean not null default false/);
    expect(CODE).toMatch(/recording_grant_id\s+uuid references consent_grants\(id\) on delete restrict/);
    expect(CODE).toContain("check (not recording_enabled or recording_grant_id is not null)");
    expect(CODE).toMatch(/caller_id_mode\s+text not null default 'caller'/);
  });

  it("one live number per tenant and source and per number; a call SID logs once; a call belongs to its number's tenant", () => {
    expect(CODE).toMatch(/create unique index tracking_numbers_live_source on tracking_numbers \(tenant_id, source\) where released_at is null/);
    expect(CODE).toMatch(/create unique index tracking_numbers_live_e164 on tracking_numbers \(e164\) where released_at is null/);
    expect(CODE).toMatch(/provider_call_sid\s+text not null unique/);
    expect(CODE).toMatch(/foreign key \(tracking_number_id, tenant_id\)\s+references tracking_numbers \(id, tenant_id\)/);
  });

  it("both tables are service_role only behind RLS with the owns_tenant policy, and no delete grant", () => {
    for (const t of [TRACKING_NUMBERS_TABLE, CALL_LOG_TABLE]) {
      expect(CODE).toMatch(new RegExp(`alter table ${t} enable row level security;`));
      expect(CODE).toMatch(new RegExp(`create policy ${t}_tenant_scoped on ${t} for all\\s+using \\(owns_tenant\\(tenant_id\\)\\) with check \\(owns_tenant\\(tenant_id\\)\\)`));
      expect(CODE).toMatch(new RegExp(`revoke all on table ${t} from public, anon, authenticated, service_role;`));
      expect(CODE).toMatch(new RegExp(`grant select, insert, update on table ${t} to service_role;`));
      expect(CODE).not.toMatch(new RegExp(`^\\s*grant [^;]*delete[^;]* on table ${t}`, "m"));
    }
  });

  it("stores no credential", () => {
    expect(CODE).not.toMatch(/auth_token|api_key|secret/i);
  });
});
