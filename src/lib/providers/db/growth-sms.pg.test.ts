import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import type { OptInInput } from "./growth-sms";
import { postgresGrowthSmsStore } from "./growth-sms-postgres";
import { pgHelpersOf } from "./postgres";

/**
 * The postgres owner alert store (issue #68) on a throwaway local cluster,
 * through the real adapter and PostgREST: opt in, opt out and a replaced opt
 * in pass 0052's checks and leave one live grant at most, each logged; a
 * claim is once per trigger; a settled alert stays settled; one tenant cannot
 * touch another's rows; no client role reads either table. The harness builds
 * a fresh local database and refuses any Supabase host, so 0052 is applied to
 * nothing shared. Skips loudly without a cluster. No text is sent: there is
 * no sender here. Numbers are 555-01xx, reserved for fiction.
 */

const config = requireScratchOrAnnounceSkip("lib/providers/db/growth-sms.pg.test.ts");

const AT = new Date("2026-11-12T03:00:00.000Z");
const LATER = new Date("2026-11-12T04:00:00.000Z");
const MOBILE = "+12025550143";
const USER = "11111111-1111-4111-8111-111111111111";
const optIn = (at: Date, patch: Partial<OptInInput> = {}): OptInInput => ({ mobile: MOBILE, by: "owner:acct-1", method: "portal_toggle", evidence: "Text me new requests.", version: "a".repeat(64), ip: "203.0.113.7", at, ...patch });

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

describe.skipIf(!config)("scratch Postgres: the owner alert store (0052)", () => {
  const stack = useScratchStack(config);

  async function tenant(s: ScratchStack, slug: string) {
    const org = `Org ${slug} ${randomUUID()}`;
    await s.sqlAs("postgres", `insert into organizations (name) values ('${org}'); insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = '${org}';`);
    return postgresGrowthSmsStore(pgHelpersOf(s.db)!);
  }

  it("opt in, a replacing opt in and an opt out leave at most one live grant, each change logged against its grant", async () => {
    const store = await tenant(stack(), "alpha-plumbing");
    const first = await store.optIn("alpha-plumbing", optIn(AT));
    expect(first.setting).toMatchObject({ enabled: true, consentGrantId: first.grant.id, mobile: MOBILE });
    const second = await store.optIn("alpha-plumbing", optIn(LATER, { method: "sms_keyword", ip: null, evidence: "START" }));
    expect(second.grant.id).not.toBe(first.grant.id);

    const grants = await store.grants("alpha-plumbing");
    expect(grants.map((g) => [g.id, g.revokedAt])).toEqual([
      [first.grant.id, LATER.toISOString()],
      [second.grant.id, null],
    ]);
    // The replaced opt out and the new opt in share one instant, so their order is not asserted.
    const logged = (await store.actions("alpha-plumbing")).map((a) => [a.action, a.consentGrantId, a.payload.via]);
    expect(logged).toHaveLength(3);
    expect(logged).toEqual(
      expect.arrayContaining([
        ["owner_alerts.opt_in", first.grant.id, "portal_toggle"],
        ["owner_alerts.opt_out", first.grant.id, "replaced"],
        ["owner_alerts.opt_in", second.grant.id, "sms_keyword"],
      ]),
    );

    const off = await store.optOut("alpha-plumbing", { by: "sms:stop", via: "sms_stop", at: new Date("2026-11-12T05:00:00.000Z") });
    expect(off?.setting).toMatchObject({ enabled: false, consentGrantId: null, stopVia: "sms_stop" });
    expect(await store.settings("alpha-plumbing")).toMatchObject({ enabled: false, consentGrantId: null, stopVia: "sms_stop", mobile: MOBILE });
    expect((await store.grants("alpha-plumbing")).every((g) => g.revokedAt !== null)).toBe(true);
    expect(await store.optOut("alpha-plumbing", { by: "sms:stop", via: "sms_stop", at: new Date("2026-11-12T06:00:00.000Z") })).toBeNull();
    expect(await store.actions("alpha-plumbing")).toHaveLength(4);
  });

  it("settingsByMobile finds every tenant the number opted in under, each with its own slug", async () => {
    const s = stack();
    const a = await tenant(s, "alpha-plumbing");
    const b = await tenant(s, "bravo-roofing");
    await a.optIn("alpha-plumbing", optIn(AT));
    await b.optIn("bravo-roofing", optIn(AT));
    expect((await a.settingsByMobile(MOBILE)).map((r) => r.slug).sort()).toEqual(["alpha-plumbing", "bravo-roofing"]);
    expect(await a.settingsByMobile("+12025550199")).toEqual([]);
  });

  it("a claim is once per tenant, trigger and ref; a settled row stays settled; a sent row names its grant and SID", async () => {
    const store = await tenant(stack(), "alpha-plumbing");
    const { grant } = await store.optIn("alpha-plumbing", optIn(AT));
    const claim = { trigger: "missed_call" as const, triggerRef: "CA0001", caller: "+13135550188", localDay: "2026-11-11", at: AT };
    const first = await store.claimAlert("alpha-plumbing", claim);
    expect(first).toMatchObject({ duplicate: false, row: { status: "pending", localDay: "2026-11-11", createdAt: AT.toISOString() } });
    const again = await store.claimAlert("alpha-plumbing", claim);
    expect(again).toMatchObject({ duplicate: true, row: { id: first.row.id } });

    const sid = `SM${"0".repeat(32)}`;
    expect(await store.finishAlert("alpha-plumbing", first.row.id, { status: "sent", consentGrantId: grant.id, providerMessageSid: sid })).toMatchObject({ status: "sent", providerMessageSid: sid });
    expect(await rejects(() => store.finishAlert("alpha-plumbing", first.row.id, { status: "failed", consentGrantId: null }))).toMatch(/conflict/);

    const skip = await store.claimAlert("alpha-plumbing", { ...claim, triggerRef: "CA0002", at: LATER });
    expect(await store.finishAlert("alpha-plumbing", skip.row.id, { status: "skipped", skipReason: "daily_cap" })).toMatchObject({ skipReason: "daily_cap" });
    expect((await store.alerts("alpha-plumbing")).map((r) => r.status)).toEqual(["sent", "skipped"]);
  });

  it("one tenant cannot read or settle another's alert, and each sees only its own rows", async () => {
    const s = stack();
    const a = await tenant(s, "alpha-plumbing");
    const b = await tenant(s, "bravo-roofing");
    await a.optIn("alpha-plumbing", optIn(AT));
    const mine = await a.claimAlert("alpha-plumbing", { trigger: "form", triggerRef: "req-1", caller: null, localDay: "2026-11-11", at: AT });
    // Same trigger and ref under another tenant is that tenant's own row.
    expect(await b.claimAlert("bravo-roofing", { trigger: "form", triggerRef: "req-1", caller: null, localDay: "2026-11-11", at: AT })).toMatchObject({ duplicate: false });
    expect(await rejects(() => b.finishAlert("bravo-roofing", mine.row.id, { status: "failed", consentGrantId: null }))).toMatch(/not_found/);
    expect((await a.alerts("alpha-plumbing")).find((r) => r.id === mine.row.id)?.status).toBe("pending");
    expect(await b.settings("bravo-roofing")).toBeNull();
    expect(await b.grants("bravo-roofing")).toEqual([]);
    expect(await b.actions("bravo-roofing")).toEqual([]);
    expect(await b.alerts("bravo-roofing")).toHaveLength(1);
  });

  it("0052's checks refuse what the store refuses: a sent row without a SID never lands", async () => {
    const s = stack();
    await tenant(s, "alpha-plumbing");
    expect(await rejects(() => s.sqlAs("service_role", `insert into owner_alert_log (tenant_id, trigger, trigger_ref, status, local_day) select id, 'form', 'r', 'sent', '2026-11-11' from tenants where slug = 'alpha-plumbing';`))).toMatch(/owner_alert_log_sent_names_grant/);
  });

  it("neither anon nor an owner session reads owner_alert_settings or owner_alert_log", async () => {
    for (const table of ["owner_alert_settings", "owner_alert_log"]) {
      for (const role of ["authenticated", "anon"]) {
        expect(await rejects(() => stack().sqlAs(role, `set request.jwt.claim.sub = '${USER}';\nselect * from ${table};`))).toMatch(/permission denied/);
      }
    }
  });
});
