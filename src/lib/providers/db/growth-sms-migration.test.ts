import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALERT_SKIP_REASONS,
  ALERT_STATUSES,
  ALERT_TRIGGERS,
  OWNER_ALERTS_CLASS,
  OWNER_ALERT_LOG_TABLE,
  OWNER_ALERT_SETTINGS_TABLE,
  SMS_KEYWORD_METHOD,
  STOP_VIAS,
} from "./growth-sms";

/**
 * Migration 0052 (issue #68) against the adapter's names and shapes, the way
 * call-tracking-migration.test.ts checks 0049. The file's shape, without a
 * database: it is not applied anywhere.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0052_growth_sms_alerts.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const TABLES = [OWNER_ALERT_SETTINGS_TABLE, OWNER_ALERT_LOG_TABLE];
const list = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(", ");

describe("0052_growth_sms_alerts.sql", () => {
  it("is the only #68 migration, numbered 0052 (0050 is #158's, 0051 is #160's), and says it is not applied", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0052_"))).toEqual(["0052_growth_sms_alerts.sql"]);
    expect(readdirSync(DIR).filter((f) => /growth_sms/.test(f))).toEqual(["0052_growth_sms_alerts.sql"]);
    expect(SQL).toMatch(/^-- 0052: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #68\b/);
    expect(SQL).toMatch(/BEGIN \.\.\. ROLLBACK dry run/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates only the two owner alert tables, alters only consent_grants' method rule, drops nothing", () => {
    for (const t of TABLES) expect(CODE).toMatch(new RegExp(`create table ${t} \\(`));
    expect([...CODE.matchAll(/create table (\w+)/g)].map((m) => m[1])).toEqual(TABLES);
    expect(CODE).not.toMatch(/alter table (?!owner_alert_settings|owner_alert_log|consent_grants)/);
    expect([...CODE.matchAll(/alter table consent_grants\s+(\w+ \w+ \w+)/g)].map((m) => m[1])).toEqual(["drop constraint consent_grants_method_check", "add constraint consent_grants_method_check"]);
    expect(CODE).not.toMatch(/drop table/);
  });

  it("stores nothing about the missed-call press-1 text, which is #158's", () => {
    expect(CODE).not.toMatch(/keypress|instant_reply|missed_call_repl|sms_instant_reply/);
  });

  it("its lists are the adapter's", () => {
    expect(CODE).toContain(`alter type action_class add value if not exists '${OWNER_ALERTS_CLASS}'`);
    expect([...CODE.matchAll(/alter type action_class add value/g)]).toHaveLength(1);
    expect(CODE).toContain(`check (method in ('publish_flow', 'portal_toggle', 'signed_agreement', 'photo_link', '${SMS_KEYWORD_METHOD}'))`);
    expect(CODE).toContain(`check (method <> '${SMS_KEYWORD_METHOD}' or class::text = '${OWNER_ALERTS_CLASS}')`);
    expect(CODE).toContain(`trigger in (${list(ALERT_TRIGGERS)})`);
    expect(CODE).toContain(`status in (${list(ALERT_STATUSES)})`);
    expect(CODE).toContain(`skip_reason in (${list(ALERT_SKIP_REASONS)})`);
    expect(CODE).toContain(`stop_via in (${list(STOP_VIAS)})`);
  });

  it("alerts on need a grant; a sent alert names its grant; one alert per trigger", () => {
    expect(CODE).toContain("check (not enabled or consent_grant_id is not null)");
    expect(CODE).toContain("check (status <> 'sent' or (consent_grant_id is not null and provider_message_sid is not null))");
    expect(CODE).toMatch(/unique \(tenant_id, trigger, trigger_ref\)/);
  });

  it("the consent record restricts tenant deletion instead of cascading away", () => {
    const body = /create table owner_alert_settings \(([\s\S]*?)\n\);/.exec(CODE)?.[1] ?? "";
    expect(body).toMatch(/references tenants\(id\) on delete restrict/);
    expect(body).not.toMatch(/on delete cascade/);
  });

  it("every table is service_role only behind RLS with the owns_tenant policy, and no delete grant", () => {
    for (const t of TABLES) {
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
