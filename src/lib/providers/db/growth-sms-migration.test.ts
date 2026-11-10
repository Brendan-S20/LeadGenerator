import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALERT_SKIP_REASONS,
  ALERT_STATUSES,
  ALERT_TRIGGERS,
  MISSED_CALL_KEYPRESSES_TABLE,
  MISSED_CALL_REPLIES_TABLE,
  INSTANT_REPLY_SETTINGS_TABLE,
  INSTANT_REPLY_CLASS,
  OWNER_ALERTS_CLASS,
  OWNER_ALERT_LOG_TABLE,
  OWNER_ALERT_SETTINGS_TABLE,
  REPLY_SKIP_REASONS,
  SEND_STATUSES,
  SMS_KEYWORD_METHOD,
  STOP_VIAS,
} from "./growth-sms";

/**
 * Migration 0050 (issue #68) against the adapter's names and shapes, the way
 * call-tracking-migration.test.ts checks 0049. The file's shape, without a
 * database: it is not applied anywhere.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0050_growth_sms_alerts.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const TABLES = [OWNER_ALERT_SETTINGS_TABLE, INSTANT_REPLY_SETTINGS_TABLE, OWNER_ALERT_LOG_TABLE, MISSED_CALL_KEYPRESSES_TABLE, MISSED_CALL_REPLIES_TABLE];
const list = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(", ");

describe("0050_growth_sms_alerts.sql", () => {
  it("is the only 0050, says it is not applied, names the issue and its dependency on 0049", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0050_"))).toEqual(["0050_growth_sms_alerts.sql"]);
    expect(SQL).toMatch(/^-- 0050: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #68\b/);
    expect(SQL).toMatch(/BEGIN \.\.\. ROLLBACK dry run/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).toMatch(/to_regclass\('public\.tracking_numbers'\) is null/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates the adapter's five tables keyed by tenant, alters only consent_grants' method rule, drops nothing", () => {
    for (const t of TABLES) expect(CODE).toMatch(new RegExp(`create table ${t} \\(`));
    expect(CODE).not.toMatch(/alter table (?!owner_alert_settings|instant_reply_settings|owner_alert_log|missed_call_keypresses|missed_call_replies|consent_grants)/);
    expect([...CODE.matchAll(/alter table consent_grants\s+(\w+ \w+ \w+)/g)].map((m) => m[1])).toEqual(["drop constraint consent_grants_method_check", "add constraint consent_grants_method_check"]);
    expect(CODE).not.toMatch(/drop table/);
  });

  it("its lists are the adapter's", () => {
    expect(CODE).toContain(`alter type action_class add value if not exists '${OWNER_ALERTS_CLASS}'`);
    expect(CODE).toContain(`alter type action_class add value if not exists '${INSTANT_REPLY_CLASS}'`);
    expect(CODE).toContain(`check (method in ('publish_flow', 'portal_toggle', 'signed_agreement', 'photo_link', '${SMS_KEYWORD_METHOD}'))`);
    expect(CODE).toContain(`check (method <> '${SMS_KEYWORD_METHOD}' or class::text = '${OWNER_ALERTS_CLASS}')`);
    expect(CODE).toContain(`trigger in (${list(ALERT_TRIGGERS)})`);
    expect(CODE).toContain(`status in (${list(ALERT_STATUSES)})`);
    expect(CODE).toContain(`status in (${list(SEND_STATUSES)})`);
    expect(CODE).toContain(`skip_reason in (${list(ALERT_SKIP_REASONS)})`);
    expect(CODE).toContain(`skip_reason in (${list(REPLY_SKIP_REASONS)})`);
    expect(CODE).toContain(`stop_via in (${list(STOP_VIAS)})`);
  });

  it("alerts on need a grant; a sent alert names its grant; one alert per trigger; one keypress per call; one reply per keypress", () => {
    expect(CODE).toContain("check (not enabled or consent_grant_id is not null)");
    expect(CODE).toContain("check (status <> 'sent' or (consent_grant_id is not null and provider_message_sid is not null))");
    expect(CODE).toMatch(/unique \(tenant_id, trigger, trigger_ref\)/);
    expect(CODE).toMatch(/provider_call_sid\s+text not null unique/);
    expect(CODE).toMatch(/keypress_id\s+uuid not null unique/);
    expect(CODE).toMatch(/consented\s+boolean generated always as \(digits = '1'\) stored/);
    expect(CODE).toMatch(/foreign key \(tracking_number_id, tenant_id\)\s+references tracking_numbers \(id, tenant_id\)/);
    expect(CODE).toMatch(/foreign key \(keypress_id, tenant_id\)\s+references missed_call_keypresses \(id, tenant_id\)/);
    expect(CODE).toContain("check (billable = (status = 'sent'))");
    expect(CODE).toContain("check (status <> 'sent' or (provider_message_sid is not null and consent_grant_id is not null))");
  });

  it("consent evidence restricts tenant deletion instead of cascading away", () => {
    for (const t of [OWNER_ALERT_SETTINGS_TABLE, INSTANT_REPLY_SETTINGS_TABLE, MISSED_CALL_KEYPRESSES_TABLE, MISSED_CALL_REPLIES_TABLE]) {
      const body = new RegExp(`create table ${t} \\(([\\s\\S]*?)\\n\\);`).exec(CODE)?.[1] ?? "";
      expect(body).toMatch(/references tenants\(id\) on delete restrict/);
      expect(body).not.toMatch(/on delete cascade/);
    }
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
