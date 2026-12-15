import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import type { NewMessage } from "./sms";
import { postgresSmsStore } from "./sms-postgres";
import { pgHelpersOf } from "./postgres";

/**
 * The postgres texting store (issue #12) on a throwaway local cluster,
 * through the real adapter and PostgREST: an account's lifecycle passes
 * 0050's checks; consent is append only and the latest event decides; a
 * repeated SID, alert or ledger line is recorded once; one tenant cannot see
 * or reuse another's rows. The harness builds a fresh local database and
 * refuses any Supabase host, so 0050 is applied to nothing shared. Skips
 * loudly without a cluster. No text is sent: there is no sender here.
 * Numbers are 555-01xx, reserved for fiction; SIDs are made up.
 */

const config = requireScratchOrAnnounceSkip("lib/providers/db/sms.pg.test.ts");

const AT = new Date("2026-11-12T03:00:00.000Z");
const LATER = new Date("2026-11-12T04:00:00.000Z");
const CALLER = "+13135550188";
const BUSINESS = "+12025550143";
const sid = (prefix: string, n: string) => `${prefix}${n.repeat(32)}`;
const message = (patch: Partial<NewMessage> = {}): NewMessage => ({
  direction: "outbound",
  kind: "text_back",
  counterpart: CALLER,
  businessNumber: BUSINESS,
  body: "Sorry we missed you.",
  segments: 1,
  providerSid: sid("SM", "a"),
  at: AT,
  ...patch,
});

describe.skipIf(!config)("scratch Postgres: the texting store (0050)", () => {
  const stack = useScratchStack(config);

  async function tenant(s: ScratchStack, slug: string) {
    const org = `Org ${slug} ${randomUUID()}`;
    await s.sqlAs("postgres", `insert into organizations (name) values ('${org}'); insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = '${org}';`);
    return postgresSmsStore(pgHelpersOf(s.db)!);
  }

  it("an account moves through registration, template and close, each passing 0050's checks", async () => {
    const store = await tenant(stack(), "alpha-plumbing");
    expect(await store.createAccount("alpha-plumbing", { subaccountSid: sid("AC", "1"), at: AT })).toMatchObject({ registrationStatus: "subaccount_created" });
    await expect(store.createAccount("alpha-plumbing", { subaccountSid: sid("AC", "2"), at: AT })).rejects.toMatchObject({ kind: "conflict" });
    expect(await store.setRegistration("alpha-plumbing", { status: "rejected", reason: "Brand mismatch", fault: "customer", at: AT })).toMatchObject({ rejectionFault: "customer" });
    expect(await store.setRegistration("alpha-plumbing", { status: "approved", at: LATER })).toMatchObject({ rejectionReason: null, rejectionFault: null });
    expect(await store.setTextBackTemplate("alpha-plumbing", { template: "Sorry we missed you.", at: LATER })).toMatchObject({ templateApprovedAt: LATER.toISOString() });
    expect((await store.accountBySubaccount(sid("AC", "1")))?.slug).toBe("alpha-plumbing");
    const closed = await store.closeAccount("alpha-plumbing", LATER);
    expect(closed).toMatchObject({ registrationStatus: "closed", closedAt: LATER.toISOString() });
    expect((await store.closeAccount("alpha-plumbing", new Date("2026-11-13T00:00:00Z"))).closedAt).toBe(LATER.toISOString());
    expect(await store.accountBySubaccount(sid("AC", "1"))).toBeNull();
    await store.logStep("alpha-plumbing", { step: "subaccount_closed", target: sid("AC", "1"), at: LATER });
    expect(await store.steps("alpha-plumbing")).toHaveLength(1);
  });

  it("one run holds each claim, per tenant; a release row is not limited (0082)", async () => {
    const s = stack();
    const a = await tenant(s, "epsilon-claims");
    const b = await tenant(s, "zeta-claims");
    const claim = { step: "number_requested", target: "attempt-1", at: AT } as const;
    const both = await Promise.allSettled([a.logStep("epsilon-claims", claim), a.logStep("epsilon-claims", claim)]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(both.find((r) => r.status === "rejected")).toMatchObject({ reason: { kind: "conflict" } });
    await b.logStep("zeta-claims", claim);
    await a.logStep("epsilon-claims", { ...claim, target: "attempt-2" });
    const freed = { step: "request_refused", target: "number_requested:1", at: AT } as const;
    await a.logStep("epsilon-claims", freed);
    await a.logStep("epsilon-claims", freed);
    expect(await a.steps("epsilon-claims")).toHaveLength(4);
  });

  it("consent is append only and the latest event decides", async () => {
    const s = stack();
    const store = await tenant(s, "beta-roofing");
    await store.appendConsent("beta-roofing", { phone: CALLER, event: "opt_in", source: "call_keypress", evidence: "Press 1 to get a text.", promptVersion: "b".repeat(64), at: AT });
    await store.appendConsent("beta-roofing", { phone: CALLER, event: "opt_out", source: "keyword_stop", evidence: "STOP", at: LATER });
    expect(await store.latestConsent("beta-roofing", CALLER)).toMatchObject({ event: "opt_out" });
    expect(await store.consentEvents("beta-roofing")).toHaveLength(2);
    await expect(s.sqlAs("service_role", "delete from sms_consent_events")).rejects.toThrow();
  });

  it("a SID, an alert and a ledger line are recorded once; another tenant can neither read nor reuse them", async () => {
    const s = stack();
    const a = await tenant(s, "gamma-heating");
    const b = await tenant(s, "delta-electric");
    const first = await a.recordMessage("gamma-heating", message());
    expect((await a.recordMessage("gamma-heating", message())).id).toBe(first.id);
    await expect(b.recordMessage("delta-electric", message())).rejects.toMatchObject({ kind: "conflict" });
    expect(await b.messages("delta-electric")).toEqual([]);
    expect(await a.messages("gamma-heating")).toHaveLength(1);

    const alert = { resource: "texts", kind: "owner_80", key: "2026-11-01", count: 80, baseline: 100, at: AT } as const;
    expect(await a.recordAlert("gamma-heating", alert)).not.toBeNull();
    expect(await a.recordAlert("gamma-heating", alert)).toBeNull();
    expect(await b.recordAlert("delta-electric", alert)).not.toBeNull();

    const line = { kind: "overage", periodKey: "2026-11-01", lineItem: "Extra texts", units: 10, unitCents: 5, billable: true, at: AT } as const;
    const l1 = await a.recordLedger("gamma-heating", line);
    expect((await a.recordLedger("gamma-heating", line)).id).toBe(l1.id);
    expect(l1.amountCents).toBe(50);
    expect(await b.ledger("delta-electric")).toEqual([]);
  });

  it("keeps a message's media count with the switch on, and never names the column with it off (0079)", async () => {
    const off = await tenant(stack(), "echo-glass");
    const on = postgresSmsStore(pgHelpersOf(stack().db)!, { countPictures: true });
    const written = await on.recordMessage("echo-glass", message({ providerSid: sid("MM", "e"), mediaCount: 3 }));
    expect(written.mediaCount).toBe(3);
    expect((await on.messages("echo-glass"))[0]?.mediaCount).toBe(3);
    expect((await off.messages("echo-glass"))[0]?.mediaCount).toBeUndefined();
    await expect(on.recordMessage("echo-glass", message({ providerSid: sid("MM", "f"), mediaCount: 11 }))).rejects.toMatchObject({ kind: "invalid_request" });
  });

  it("a pending form tick is one per number, never outranks a STOP, and its request is a message kind (0083)", async () => {
    const store = await tenant(stack(), "foxtrot-paving");
    const tick = { phone: CALLER, event: "opt_in_pending", source: "quote_form", evidence: "may text", promptVersion: "c".repeat(64), at: LATER } as const;
    await store.appendConsent("foxtrot-paving", tick);
    await expect(store.appendConsent("foxtrot-paving", tick)).rejects.toMatchObject({ kind: "conflict" });
    expect(await store.latestConsent("foxtrot-paving", CALLER)).toMatchObject({ event: "opt_in_pending" });
    await store.appendConsent("foxtrot-paving", { phone: CALLER, event: "opt_out", source: "keyword_stop", evidence: "STOP", at: AT });
    expect(await store.latestConsent("foxtrot-paving", CALLER)).toMatchObject({ event: "opt_out" });
    await expect(stack().sqlAs("service_role", "insert into sms_consent_events (tenant_id, phone, event, source, evidence, at) select id, '+13135550189', 'opt_in', 'quote_form', 'x', now() from tenants where slug = 'foxtrot-paving'")).rejects.toThrow();
    const asked = await store.recordMessage("foxtrot-paving", message({ kind: "consent_request", providerSid: sid("SM", "d") }));
    expect(asked.kind).toBe("consent_request");
  });
});
