import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SET_CALL_RECORDING_RPC } from "./call-tracking-postgres";
import { RECORDING_OFF_ACTION, RECORDING_ON_ACTION, CALL_RECORDING_CLASS, CONSENT_EVIDENCE_MAX, ACTOR_MAX } from "./call-tracking";

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0088_call_recording_toggle.sql"), "utf8");
const CODE = SQL.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n");

describe("0088_call_recording_toggle.sql", () => {
  it("is the only 0088, says it is not applied, and has a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0088_"))).toEqual(["0088_call_recording_toggle.sql"]);
    expect(SQL).toMatch(/^-- 0088: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #11\b/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("defines the adapter's function, invoker, search_path pinned, executable by service_role only", () => {
    expect(CODE).toContain(`create function ${SET_CALL_RECORDING_RPC}(`);
    expect(CODE).toMatch(/security invoker/);
    expect(CODE).toMatch(/set search_path = public, pg_temp/);
    expect(CODE).not.toMatch(/security definer/i);
    expect(CODE).toMatch(/revoke all on function set_call_recording\(.*\) from public, anon, authenticated/);
    expect(CODE).toMatch(/grant execute on function set_call_recording\(.*\) to service_role/);
  });

  it("uses the adapter's class, action names and limits, and scopes every write to the tenant", () => {
    expect(CODE).toContain(`'${CALL_RECORDING_CLASS}'`);
    expect(CODE).toContain(`'${RECORDING_ON_ACTION}'`);
    expect(CODE).toContain(`'${RECORDING_OFF_ACTION}'`);
    expect(CODE).toContain(`> ${CONSENT_EVIDENCE_MAX}`);
    expect(CODE).toContain(`> ${ACTOR_MAX}`);
    expect(CODE).toMatch(/tenant_id = p_tenant[\s\S]*for update/);
    expect(CODE).not.toMatch(/alter table|create table|drop /i);
  });
});
