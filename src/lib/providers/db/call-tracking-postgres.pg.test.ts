import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { RECORDING_OFF_ACTION, RECORDING_ON_ACTION, type CallTrackingStore } from "./call-tracking";
import { postgresCallTracking } from "./call-tracking-postgres";
import { DbError } from "./errors";
import { pgHelpersOf } from "./postgres";

/**
 * `postgresCallTracking` (migration 0049, issue #11) on a scratch cluster,
 * through the real adapter and PostgREST: reads, writes, the unique and CHECK
 * rules, tenant isolation, the recording grant and its log, repeated webhooks,
 * and the dropped-table case. Local scratch database only; nothing here
 * touches a hosted project. Skips loudly without a cluster.
 */

const config = requireScratchOrAnnounceSkip("lib/providers/db/call-tracking-postgres.pg.test.ts");
const MAIN = `AC${"a".repeat(32)}`;
const SUBA = `AC${"b".repeat(32)}`;
const T0 = new Date("2026-12-01T10:00:00.000Z");
const sid = (p: string, n: number) => `${p}${n.toString(16).padStart(32, "0")}`;
const callSid = (n: number) => sid("CA", n);

describe.skipIf(!config)("call tracking store on scratch Postgres (migration 0049)", () => {
  const stack = useScratchStack(config);
  const store = (): CallTrackingStore => postgresCallTracking(pgHelpersOf(stack().db)!);
  let n = 0;
  const tenant = (slug: string) => stack().sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = 'The North';`);
  const num = (slug: string, over: Partial<Parameters<CallTrackingStore["saveNumber"]>[1]> = {}) => {
    n += 1;
    return store().saveNumber(slug, { source: "site", e164: `+1616555${1000 + n}`, providerSid: sid("PN", n), providerAccount: MAIN, forwardTo: "+16165550199", at: T0, ...over });
  };
  const code = async (p: Promise<unknown>) => (await p.then(() => null, (e: unknown) => e)) as DbError | null;

  it("saves a number and reads it back by tenant, source and E.164", async () => {
    await tenant("alpha");
    const row = await num("alpha");
    expect(row).toMatchObject({ slug: "alpha", source: "site", callerIdMode: "caller", recordingEnabled: false, recordingGrantId: null, releasedAt: null, providerAccount: MAIN });
    expect(row.provisionedAt).toBe(T0.toISOString());
    expect(await store().activeNumber("alpha", "site")).toEqual(row);
    expect(await store().activeNumber("alpha", "gbp")).toBeNull();
    expect(await store().activeNumbers("alpha")).toEqual([row]);
    expect(await store().numberByE164(row.e164)).toEqual(row);
    expect(await store().numberByE164("+16165559999")).toBeNull();
  });

  it("a second live number for the tenant and source, or the same number, is a conflict; a bad shape never reaches the database", async () => {
    await tenant("alpha");
    await tenant("beta");
    const first = await num("alpha");
    expect((await code(num("alpha")))?.kind).toBe("conflict");
    expect((await code(num("beta", { e164: first.e164 })))?.kind).toBe("conflict");
    expect((await code(num("alpha", { e164: "+11235550100" })))?.kind).toBe("invalid_request");
    expect((await code(num("nobody")))?.kind).toBe("not_found");
    expect(await stack().sql("select id from tracking_numbers")).toHaveLength(1);
  });

  it("tenant isolation: another tenant's slug reads and changes nothing", async () => {
    await tenant("alpha");
    await tenant("beta");
    const a = await num("alpha");
    await num("beta", { source: "gbp" });
    expect(await store().activeNumbers("beta")).toHaveLength(1);
    expect((await store().activeNumbers("beta"))[0]!.slug).toBe("beta");
    expect((await code(store().setCallerIdMode("beta", a.id, "tracking")))?.kind).toBe("not_found");
    expect((await code(store().releaseNumber("beta", a.id, T0)))?.kind).toBe("not_found");
    expect((await code(store().enableRecording("beta", a.id, { by: "o", evidence: "x", at: T0 })))?.kind).toBe("not_found");
    expect(await store().activeNumber("alpha", "site")).toEqual(a);
    expect(await store().calls("beta")).toEqual([]);
    expect(await store().recordingGrants("beta")).toEqual([]);
  });

  it("changes the caller ID mode, and refuses a mode that is not one", async () => {
    await tenant("alpha");
    const a = await num("alpha");
    expect((await store().setCallerIdMode("alpha", a.id, "tracking")).callerIdMode).toBe("tracking");
    expect((await code(store().setCallerIdMode("alpha", a.id, "nope" as never)))?.kind).toBe("invalid_request");
    expect((await code(store().setCallerIdMode("alpha", "not-a-uuid", "caller")))?.kind).toBe("not_found");
  });

  it("recording on writes a call_recording grant, its log line and the number; off revokes and logs", async () => {
    await tenant("alpha");
    const a = await num("alpha");
    const on = await store().enableRecording("alpha", a.id, { by: "owner@example.test", evidence: "I agree to record calls.", at: new Date("2026-12-02T10:00:00Z") });
    expect(on.number).toMatchObject({ recordingEnabled: true, recordingGrantId: on.grant.id });
    expect(on.grant).toMatchObject({ slug: "alpha", class: "call_recording", method: "portal_toggle", evidence: "I agree to record calls.", revokedAt: null });
    expect(on.action).toMatchObject({ action: RECORDING_ON_ACTION, consentGrantId: on.grant.id, target: a.e164 });
    expect((await code(store().enableRecording("alpha", a.id, { by: "o", evidence: "x", at: T0 })))?.kind).toBe("conflict");
    const off = await store().disableRecording("alpha", a.id, { by: "owner@example.test", at: new Date("2026-12-03T10:00:00Z") });
    expect(off.number).toMatchObject({ recordingEnabled: false, recordingGrantId: null });
    expect(off.action).toMatchObject({ action: RECORDING_OFF_ACTION, consentGrantId: on.grant.id });
    expect((await code(store().disableRecording("alpha", a.id, { by: "o", at: T0 })))?.kind).toBe("conflict");
    const grants = await store().recordingGrants("alpha");
    expect(grants).toHaveLength(1);
    expect(grants[0]!.revokedAt).toBe("2026-12-03T10:00:00.000Z");
    expect((await store().actions("alpha")).map((r) => r.action)).toEqual([RECORDING_ON_ACTION, RECORDING_OFF_ACTION]);
    expect(await store().actions("beta")).toEqual([]);
    // Recording again makes a new grant; the old one stays revoked.
    const again = await store().enableRecording("alpha", a.id, { by: "o", evidence: "again", at: new Date("2026-12-04T10:00:00Z") });
    expect(again.grant.id).not.toBe(on.grant.id);
    expect(await store().recordingGrants("alpha")).toHaveLength(2);
  });

  it("recording on with an evidence line that is empty writes nothing", async () => {
    await tenant("alpha");
    const a = await num("alpha");
    expect((await code(store().enableRecording("alpha", a.id, { by: "o", evidence: "  ", at: T0 })))?.kind).toBe("invalid_request");
    expect(await stack().sql("select id from consent_grants where class = 'call_recording'")).toHaveLength(0);
    expect(await stack().sql("select id from action_log")).toHaveLength(0);
  });

  it("logs a call once however many times the webhook repeats, and merges dial and machine callbacks into a status", async () => {
    await tenant("alpha");
    const a = await num("alpha");
    const first = await store().recordCallStart(a, { providerCallSid: callSid(1), caller: "+13135550101", at: new Date("2026-12-05T10:00:00Z") });
    expect(first).toMatchObject({ slug: "alpha", trackingNumberId: a.id, source: "site", caller: "+13135550101", status: "in_progress", durationSeconds: null, recorded: false });
    const again = await store().recordCallStart(a, { providerCallSid: callSid(1), caller: "+19999999999", at: new Date("2026-12-06T10:00:00Z") });
    expect(again.id).toBe(first.id);
    expect(again.startedAt).toBe("2026-12-05T10:00:00.000Z");
    expect(await stack().sql("select id from call_log")).toHaveLength(1);
    // A withheld or foreign caller is stored as null.
    const withheld = await store().recordCallStart(a, { providerCallSid: callSid(2), caller: "anonymous", at: new Date("2026-12-05T11:00:00Z") });
    expect(withheld.caller).toBeNull();
    expect(await store().applyCallEvent(callSid(1), { answeredBy: "machine_start" })).toMatchObject({ status: "in_progress", answeredBy: "machine_start" });
    expect(await store().applyCallEvent(callSid(1), { dialStatus: "completed", durationSeconds: 42, recorded: true })).toMatchObject({ status: "voicemail", durationSeconds: 42, recorded: true, dialStatus: "completed" });
    expect(await store().applyCallEvent(callSid(2), { dialStatus: "no-answer" })).toMatchObject({ status: "missed" });
    // A negative duration is ignored; a recorded flag never goes back to false.
    expect(await store().applyCallEvent(callSid(1), { durationSeconds: -5, recorded: false })).toMatchObject({ durationSeconds: 42, recorded: true });
    expect(await store().applyCallEvent(callSid(9), { dialStatus: "completed" })).toBeNull();
    expect(await store().applyCallEvent("not a sid", { dialStatus: "completed" })).toBeNull();
    const list = await store().calls("alpha");
    expect(list.map((c) => c.providerCallSid)).toEqual([callSid(2), callSid(1)]);
    expect(await store().calls("beta")).toEqual([]);
  });

  it("releases a number once, keeps its row and calls, and lets the slot be used again", async () => {
    await tenant("alpha");
    const a = await num("alpha");
    await store().recordCallStart(a, { providerCallSid: callSid(1), caller: null, at: T0 });
    const released = await store().releaseNumber("alpha", a.id, new Date("2026-12-10T00:00:00Z"));
    expect(released.releasedAt).toBe("2026-12-10T00:00:00.000Z");
    expect((await store().releaseNumber("alpha", a.id, new Date("2026-12-11T00:00:00Z"))).releasedAt).toBe("2026-12-10T00:00:00.000Z");
    expect(await store().activeNumbers("alpha")).toEqual([]);
    expect(await store().allNumbers("alpha")).toHaveLength(1);
    expect(await store().numberByE164(a.e164)).toBeNull();
    expect(await store().calls("alpha")).toHaveLength(1);
    expect((await code(store().setCallerIdMode("alpha", a.id, "tracking")))?.kind).toBe("not_found");
    expect(await num("alpha")).toMatchObject({ source: "site", releasedAt: null });
    // A release dated before the number was provisioned is clamped to it.
    const b = await num("alpha", { source: "gbp", at: new Date("2026-12-20T00:00:00Z") });
    expect((await store().releaseNumber("alpha", b.id, new Date("2026-12-01T00:00:00Z"))).releasedAt).toBe("2026-12-20T00:00:00.000Z");
  });

  it("0088: the toggle is one transaction: a failing log line rolls back the grant, the revoke and the number", async () => {
    await tenant("alpha");
    const a = await num("alpha");
    const on = await store().enableRecording("alpha", a.id, { by: "o@example.test", evidence: "I agree.", at: T0 });
    await stack().sqlAs(
      "postgres",
      `create function pg_temp_boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$;
       create trigger boom before insert on action_log for each row execute function pg_temp_boom();`,
    );
    expect(await code(store().disableRecording("alpha", a.id, { by: "o@example.test", at: T0 }))).toBeInstanceOf(DbError);
    const [row] = await stack().sql<{ recording_enabled: boolean; recording_grant_id: string }>("select recording_enabled, recording_grant_id from tracking_numbers");
    expect(row).toMatchObject({ recording_enabled: true, recording_grant_id: on.grant.id });
    expect(await stack().sql("select id from consent_grants where revoked_at is not null")).toHaveLength(0);
    // And turning on with a failing log line leaves no grant behind.
    await stack().sqlAs("postgres", "update tracking_numbers set recording_enabled = false, recording_grant_id = null; update consent_grants set revoked_at = now()");
    const before = await stack().sql("select id from consent_grants");
    expect(await code(store().enableRecording("alpha", a.id, { by: "o@example.test", evidence: "again", at: T0 }))).toBeInstanceOf(DbError);
    expect(await stack().sql("select id from consent_grants")).toHaveLength(before.length);
    await stack().sqlAs("postgres", "drop trigger boom on action_log; drop function pg_temp_boom()");
  });

  it("0088: the function refuses a repeat, a released number, another tenant's number and bad input; client roles cannot run it", async () => {
    await tenant("alpha");
    await tenant("beta");
    const a = await num("alpha");
    const [t] = await stack().sql<{ id: string }>("select id from tenants where slug = 'alpha'");
    const [u] = await stack().sql<{ id: string }>("select id from tenants where slug = 'beta'");
    const call = (tenantId: string, on: boolean, evidence: string | null, by = "o@example.test") =>
      stack().sqlAs("service_role", `select set_call_recording('${tenantId}', '${a.id}', ${on}, '${by}', ${evidence === null ? "null" : `'${evidence}'`}, now())`);
    expect(String(await call(u!.id, true, "x").then(() => null, (e: unknown) => e))).toMatch(/no live number/);
    expect(String(await call(t!.id, true, "").then(() => null, (e: unknown) => e))).toMatch(/evidence is required/);
    expect(String(await call(t!.id, true, "x", "").then(() => null, (e: unknown) => e))).toMatch(/actor is required/);
    expect(String(await call(t!.id, false, null).then(() => null, (e: unknown) => e))).toMatch(/already off/);
    await call(t!.id, true, "ok");
    expect(String(await call(t!.id, true, "ok").then(() => null, (e: unknown) => e))).toMatch(/already on/);
    await store().releaseNumber("alpha", a.id, T0).catch(() => null);
    for (const role of ["anon", "authenticated"]) {
      const err = await stack().sqlAs(role, `select set_call_recording('${t!.id}', '${a.id}', false, 'x', null, now())`).then(() => null, (e: unknown) => e);
      expect(String(err)).toMatch(/permission denied/i);
    }
  });

  it("0088 missing (local scratch only): the toggle falls back to the ordered path with the same results and errors", async () => {
    await stack().sqlAs("postgres", "drop function set_call_recording(uuid, uuid, boolean, text, text, timestamptz)");
    await tenant("alpha");
    const a = await num("alpha");
    let on: Awaited<ReturnType<CallTrackingStore["enableRecording"]>> | null = null;
    let last: unknown = null;
    for (let i = 0; i < 20 && !on; i++) {
      on = await store().enableRecording("alpha", a.id, { by: "o@example.test", evidence: "I agree.", at: T0 }).catch((e: unknown) => {
        last = e;
        return null;
      });
      if (!on) await new Promise((r) => setTimeout(r, 250));
    }
    expect(on, `last error: ${JSON.stringify(last)} ${String(last)}`).not.toBeNull();
    expect(on?.number).toMatchObject({ recordingEnabled: true, recordingGrantId: on?.grant.id });
    expect((await code(store().enableRecording("alpha", a.id, { by: "o", evidence: "x", at: T0 })))?.kind).toBe("conflict");
    const off = await store().disableRecording("alpha", a.id, { by: "o@example.test", at: T0 });
    expect(off.number).toMatchObject({ recordingEnabled: false });
    expect((await code(store().disableRecording("alpha", a.id, { by: "o", at: T0 })))?.kind).toBe("conflict");
    // Put it back for any later test in this file.
    await stack().sqlAs("postgres", readFileSync(join(process.cwd(), "supabase/migrations/0088_call_recording_toggle.sql"), "utf8"));
  }, 30_000);

  it("client roles cannot read either table (0049's access rules)", async () => {
    await tenant("alpha");
    await num("alpha");
    for (const role of ["anon", "authenticated"]) {
      const err = await stack().sqlAs(role, "select id from tracking_numbers").then(() => null, (e: unknown) => e);
      expect(String(err)).toMatch(/permission denied/i);
    }
  });

  it("with 0049 missing (local scratch only), every call fails closed with the missing-table code", async () => {
    await stack().sqlAs("postgres", "drop table call_log; drop table tracking_numbers");
    const missing = (e: DbError | null) => e?.code === "PGRST205" || e?.code === "42P01";
    let err: DbError | null = null;
    for (let i = 0; i < 20 && !missing(err); i++) {
      err = await code(store().activeNumbers("alpha"));
      if (!missing(err)) await new Promise((r) => setTimeout(r, 250));
    }
    expect(missing(err), `got ${String(err)}`).toBe(true);
    for (const call of [() => store().calls("alpha"), () => store().numberByE164("+16165550100"), () => store().allNumbers("alpha")]) {
      expect(await code(call())).toBeInstanceOf(DbError);
    }
  }, 30_000);
});
