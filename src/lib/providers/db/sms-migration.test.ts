import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONSENT_EVENTS,
  CONSENT_SOURCES,
  LEDGER_KINDS,
  REJECTION_FAULTS,
  SMS_ACCOUNT_EVENTS_TABLE,
  SMS_ACCOUNT_STEPS,
  SMS_ACCOUNTS_TABLE,
  SMS_CONSENT_TABLE,
  SMS_DIRECTIONS,
  SMS_KINDS,
  SMS_MESSAGES_TABLE,
  SMS_REGISTRATION_STATUSES,
  USAGE_ALERT_KINDS,
  USAGE_ALERTS_TABLE,
  USAGE_LEDGER_TABLE,
  USAGE_RESOURCES,
} from "./sms";

/** Migration 0050 (issue #12) against the store's names and lists. The file's shape, without a database: it is not applied anywhere. */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0050_sms_text_back.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const TABLES = [SMS_ACCOUNTS_TABLE, SMS_ACCOUNT_EVENTS_TABLE, SMS_MESSAGES_TABLE, SMS_CONSENT_TABLE, USAGE_ALERTS_TABLE, USAGE_LEDGER_TABLE];
const list = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(", ");

describe("0050_sms_text_back.sql", () => {
  it("is the only 0050, says it is not applied, names the issue, and is a new file after 0049", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0050_"))).toEqual(["0050_sms_text_back.sql"]);
    expect(SQL).toMatch(/^-- 0050: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #12\b/);
    expect(SQL).toMatch(/BEGIN \.\.\. ROLLBACK dry run/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).toMatch(/to_regclass\('public\.tracking_numbers'\) is null/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates the store's six tables keyed by tenant and alters no existing table", () => {
    for (const t of TABLES) expect(CODE).toMatch(new RegExp(`create table ${t} \\(`));
    expect(CODE).not.toMatch(/alter table (?!sms_|usage_)/);
    expect(CODE).not.toMatch(/alter type/);
    expect(CODE).not.toMatch(/drop table/);
  });

  it("its lists are the store's", () => {
    expect(CODE).toContain(`registration_status in (${list(SMS_REGISTRATION_STATUSES)})`);
    expect(CODE).toContain(`rejection_fault in (${list(REJECTION_FAULTS)})`);
    // 0080 and then 0082 widen the step list 0050 created.
    const read = (name: string) => readFileSync(new URL(`../../../../supabase/migrations/${name}`, import.meta.url), "utf8");
    expect(read("0080_sms_registration_steps.sql")).toContain(`check (step in (${list(SMS_ACCOUNT_STEPS.slice(0, 10))}));`);
    const claims = read("0082_sms_provision_claims.sql");
    expect(claims).toContain(`check (step in (${list(SMS_ACCOUNT_STEPS)}));`);
    expect(claims).toContain(`where step in (${list(SMS_ACCOUNT_STEPS.filter((s) => s.endsWith("_requested")))});`);
    expect(CODE).toContain(`direction in (${list(SMS_DIRECTIONS)})`);
    // 0083 widens the message kinds and consent events 0050 created.
    const pending = readFileSync(join(DIR, "0083_sms_consent_pending.sql"), "utf8");
    expect(pending).toContain(`check (kind in (${list(SMS_KINDS)}));`);
    expect(pending).toContain(`check (event in (${list(CONSENT_EVENTS)}));`);
    // 0081 widens the source list 0050 created.
    expect(readFileSync(join(DIR, "0081_sms_consent_quote_form.sql"), "utf8")).toContain(`check (source in (${list(CONSENT_SOURCES)}));`);
    expect(CODE).toContain(`resource in (${list(USAGE_RESOURCES)})`);
    expect(CODE).toContain(`kind in (${list(USAGE_ALERT_KINDS)})`);
    expect(CODE).toContain(`kind in (${list(LEDGER_KINDS)})`);
  });

  it("consent events are append only: no update or delete grant, and a trigger refuses both", () => {
    expect(CODE).toMatch(/grant select, insert on table sms_consent_events to service_role;/);
    expect(CODE).toMatch(/create trigger sms_consent_events_no_update before update or delete on sms_consent_events/);
    expect(CODE).toMatch(/tenant_id\s+uuid not null references tenants\(id\) on delete restrict,\s+phone/);
    expect(CODE).toMatch(/evidence\s+text not null check \(length\(evidence\) between 1 and 1600\)/);
  });

  it("alerts fire once per key, a text logs once, and a line item never names the provider", () => {
    expect(CODE).toContain("constraint usage_alerts_once unique (tenant_id, resource, kind, key)");
    expect(CODE).toMatch(/provider_sid\s+text unique/);
    expect(CODE).toContain("line_item !~* 'twilio'");
    expect(CODE).toContain("amount_cents = units * unit_cents");
  });

  it("every table is RLS on with owns_tenant, service_role only, and no delete grant", () => {
    for (const t of TABLES) {
      expect(CODE).toMatch(new RegExp(`alter table ${t} enable row level security;`));
      expect(CODE).toMatch(new RegExp(`create policy ${t}_tenant_scoped on ${t} for all\\s+using \\(owns_tenant\\(tenant_id\\)\\) with check \\(owns_tenant\\(tenant_id\\)\\)`));
      expect(CODE).toMatch(new RegExp(`revoke all on table ${t} from public, anon, authenticated, service_role;`));
      expect(CODE).not.toMatch(new RegExp(`^\\s*grant [^;]*delete[^;]* on table ${t}\\b`, "m"));
      expect(CODE).not.toMatch(new RegExp(`grant [^;]* on table ${t} to (anon|authenticated|public)`));
    }
    expect(CODE).toMatch(/grant select, insert, update on table sms_accounts to service_role;/);
  });

  it("stores no credential and no tax ID", () => {
    expect(CODE).not.toMatch(/auth_token|api_key|secret|tax_id|ein\b/i);
  });
});

describe("0054_sms_consent_search_path.sql", () => {
  const SQL54 = readFileSync(join(DIR, "0054_sms_consent_search_path.sql"), "utf8");
  const CODE54 = SQL54.split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

  it("is the only 0054, names the issue and the advisor warning, and says how to undo it", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0054_"))).toEqual(["0054_sms_consent_search_path.sql"]);
    expect(SQL54).toMatch(/^-- 0054: /);
    expect(SQL54).toMatch(/issue #12\b/);
    expect(SQL54).toMatch(/function_search_path_mutable/);
    expect(SQL54).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE54).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("sets an empty search_path on the schema-qualified function, and fails loudly if 0050 is missing", () => {
    expect(CODE54).toContain("alter function public.sms_consent_events_append_only() set search_path = '';");
    expect(CODE54).toMatch(/to_regprocedure\('public\.sms_consent_events_append_only\(\)'\) is null/);
  });

  it("is safe to re-run and changes nothing else: no create, drop or trigger statement", () => {
    expect(CODE54).not.toMatch(/\bcreate\b|\bdrop\b|\btrigger\b|\bgrant\b|\brevoke\b|alter table/i);
    expect(CODE54.match(/alter function/gi)).toHaveLength(1);
  });

  it("0050 itself still creates the function and the trigger unchanged", () => {
    expect(CODE).toMatch(/create function sms_consent_events_append_only\(\) returns trigger/);
    expect(CODE).toMatch(/create trigger sms_consent_events_no_update before update or delete on sms_consent_events/);
    expect(CODE).not.toMatch(/search_path/);
  });
});

describe("0076_sms_consent_prompt_version.sql", () => {
  const SQL76 = readFileSync(join(DIR, "0076_sms_consent_prompt_version.sql"), "utf8");
  const CODE76 = SQL76.split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

  it("is the only 0076, is marked NOT APPLIED, says how to undo it, and has no BEGIN, COMMIT or CONCURRENTLY", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0076_"))).toEqual(["0076_sms_consent_prompt_version.sql"]);
    expect(SQL76).toMatch(/NOT APPLIED/);
    expect(SQL76).toContain("alter table sms_consent_events drop column prompt_version;");
    expect(CODE76).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("adds one nullable sha256-hex column, with a precondition on 0050 and on the column being absent", () => {
    expect(CODE76).toMatch(/add column prompt_version text\s+constraint sms_consent_events_prompt_version_shape check \(prompt_version is null or prompt_version ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    expect(CODE76).not.toMatch(/not null/i);
    expect(CODE76).toMatch(/to_regclass\('public\.sms_consent_events'\) is null/);
    expect(CODE76).toMatch(/column_name = 'prompt_version'/);
    expect(CODE76.match(/alter table/gi)).toHaveLength(1);
    expect(CODE76).not.toMatch(/\bdrop\b|\btrigger\b|\bgrant\b|\brevoke\b|create table/i);
  });

  it("0050 itself is unchanged: no prompt_version, trigger and grants intact", () => {
    expect(CODE).not.toMatch(/prompt_version/);
    expect(CODE).toMatch(/grant select, insert on table sms_consent_events to service_role;/);
  });
});
