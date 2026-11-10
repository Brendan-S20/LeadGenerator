import { describe, expect, it } from "vitest";
import * as mod from "./sms";
import { memorySms } from "./sms";

const AT = new Date("2026-11-10T15:00:00Z");
const A = `AC${"a".repeat(31)}1`;
const B = `AC${"a".repeat(31)}2`;
const P1 = "+16165550177";

describe("texting store: tenant isolation", () => {
  it("every read is keyed by slug: one tenant never sees another's account, texts, consent, alerts or ledger", async () => {
    const s = memorySms();
    await s.createAccount("alpha", { subaccountSid: A, at: AT });
    await s.createAccount("bravo", { subaccountSid: B, at: AT });
    await s.recordMessage("alpha", { direction: "inbound", kind: "inbound", counterpart: P1, businessNumber: "+16165550100", body: "alpha only", segments: 1, providerSid: null, at: AT });
    await s.appendConsent("alpha", { phone: P1, event: "opt_out", source: "keyword_stop", evidence: "test words", at: AT });
    await s.recordAlert("alpha", { resource: "texts", kind: "spike", key: "2026-11-10", count: 50, baseline: 5, at: AT });
    await s.recordLedger("alpha", { kind: "overage", periodKey: "2026-11-01", lineItem: "Text messaging", units: 1, unitCents: 3, billable: true, at: AT });
    expect(await s.messages("bravo")).toEqual([]);
    expect(await s.latestConsent("bravo", P1)).toBeNull();
    expect(await s.consentEvents("bravo")).toEqual([]);
    expect(await s.alerts("bravo")).toEqual([]);
    expect(await s.ledger("bravo")).toEqual([]);
    expect((await s.account("bravo"))?.subaccountSid).toBe(B);
    expect((await s.accountBySubaccount(A))?.slug).toBe("alpha");
  });

  it("one account per tenant and one tenant per subaccount", async () => {
    const s = memorySms();
    await s.createAccount("alpha", { subaccountSid: A, at: AT });
    await expect(s.createAccount("alpha", { subaccountSid: B, at: AT })).rejects.toMatchObject({ kind: "conflict" });
    await expect(s.createAccount("bravo", { subaccountSid: A, at: AT })).rejects.toMatchObject({ kind: "conflict" });
  });

  it("an opt-out has no delete or update path: the store exports none and the only writer appends", () => {
    const s = memorySms();
    const methods = Object.keys(s).filter((k) => typeof (s as unknown as Record<string, unknown>)[k] === "function");
    expect(methods.filter((m) => /consent/i.test(m)).sort()).toEqual(["appendConsent", "consentEvents", "latestConsent"]);
    expect(methods.filter((m) => /delete|remove|clear|purge/i.test(m))).toEqual([]);
    expect(Object.keys(mod).filter((k) => /delete|remove|clear|purge/i.test(k))).toEqual([]);
  });

  it("a rejection must carry a reason and whose fault it was", async () => {
    const s = memorySms();
    await s.createAccount("alpha", { subaccountSid: A, at: AT });
    await expect(s.setRegistration("alpha", { status: "rejected", at: AT })).rejects.toMatchObject({ kind: "invalid_request" });
    const r = await s.setRegistration("alpha", { status: "rejected", reason: "Legal name does not match the EIN letter", fault: "customer", at: AT });
    expect(r).toMatchObject({ registrationStatus: "rejected", rejectionFault: "customer" });
    const ok = await s.setRegistration("alpha", { status: "approved", at: AT });
    expect(ok).toMatchObject({ rejectionReason: null, rejectionFault: null });
  });

  it("an alert is recorded once per tenant, resource, kind and key", async () => {
    const s = memorySms();
    const input = { resource: "texts" as const, kind: "owner_80" as const, key: "2026-11-01", count: 800, baseline: 1000, at: AT };
    expect(await s.recordAlert("alpha", input)).not.toBeNull();
    expect(await s.recordAlert("alpha", input)).toBeNull();
    expect(await s.recordAlert("alpha", { ...input, resource: "call_minutes" })).not.toBeNull();
    expect(await s.recordAlert("bravo", input)).not.toBeNull();
  });

  it("a step names a Twilio identifier, never a phone number", async () => {
    const s = memorySms();
    await expect(s.logStep("alpha", { step: "number_released", target: P1, at: AT })).rejects.toMatchObject({ kind: "invalid_request" });
  });
});
