import { describe, expect, it } from "vitest";
import { senderReadiness } from "./readiness";
import { memorySms } from "@/lib/providers/db/sms";
import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { BUSINESS, OWNER, SUB_SID, smsWorld, tenantOf } from "./testing";

const T0 = new Date("2026-11-01T00:00:00Z");

describe("senderReadiness (#12, 12-A): read-only, fails closed", () => {
  it("a Command client with subaccount, approved registration, template and number in that subaccount is ready", async () => {
    const w = await smsWorld();
    expect(await senderReadiness(w.tenant, w.deps)).toEqual({ ready: true });
  });

  it("names the first missing piece: plan, account, subaccount, registration, template, number", async () => {
    const w = await smsWorld();
    expect(await senderReadiness(tenantOf("kent-plumbing", { tier: "foundation" }), w.deps)).toEqual({ ready: false, missing: "plan" });
    expect(await senderReadiness(w.tenant, { ...w.deps, live: false })).toEqual({ ready: false, missing: "plan" });
    expect(await senderReadiness(tenantOf("nobody"), w.deps)).toEqual({ ready: false, missing: "account" });

    const pending = await smsWorld({ approved: false });
    expect(await senderReadiness(pending.tenant, pending.deps)).toEqual({ ready: false, missing: "registration" });

    const noTemplate = await smsWorld({ template: null });
    expect(await senderReadiness(noTemplate.tenant, noTemplate.deps)).toEqual({ ready: false, missing: "template" });

    const sms = memorySms();
    const calls = memoryCallTracking();
    await sms.createAccount("kent-plumbing", { subaccountSid: SUB_SID, at: T0 });
    await sms.setRegistration("kent-plumbing", { status: "approved", at: T0 });
    await sms.setTextBackTemplate("kent-plumbing", { template: "Hi from Kent Plumbing.", at: T0 });
    expect(await senderReadiness(w.tenant, { sms, calls, live: true })).toEqual({ ready: false, missing: "number" });
    // A number that lives in the main account, not the client's subaccount, is not the client's sender.
    await calls.saveNumber("kent-plumbing", { source: "site", e164: BUSINESS, providerSid: `PN${"2".repeat(32)}`, providerAccount: `AC${"c".repeat(32)}`, forwardTo: OWNER, at: T0 });
    expect(await senderReadiness(w.tenant, { sms, calls, live: true })).toEqual({ ready: false, missing: "number" });
  });

  it("a closed account is not ready", async () => {
    const w = await smsWorld();
    const sms = { account: async (slug: string) => ({ ...(await w.sms.account(slug))!, closedAt: "2026-11-05T00:00:00.000Z" }) };
    expect(await senderReadiness(w.tenant, { ...w.deps, sms })).toEqual({ ready: false, missing: "account" });
  });

  it("a read that throws is unknown, never ready", async () => {
    const w = await smsWorld();
    const sms = { account: async () => { throw new Error("db down"); } };
    expect(await senderReadiness(w.tenant, { ...w.deps, sms })).toEqual({ ready: false, missing: "unknown" });
  });
});
