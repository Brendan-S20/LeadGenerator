import { describe, expect, it } from "vitest";
import { memoryGrowthSms } from "./growth-sms";

/**
 * Issue #68's store: consent shape, the claim-once rule, and tenant
 * isolation. The postgres adapter waits on 0052; these hold the in-memory
 * mirror to the migration's rules.
 */

const at = new Date("2026-11-10T15:00:00Z");
const V = "a".repeat(64);
const optIn = { mobile: "+16165550177", by: "owner:1", method: "portal_toggle" as const, evidence: "words", version: V, ip: "203.0.113.9", at };
const claim = { trigger: "missed_call" as const, triggerRef: `CA${"1".repeat(32)}`, caller: "+12485550111", localDay: "2026-11-10", at };

describe("memoryGrowthSms", () => {
  it("never writes an action_log row without a grant, and keeps each tenant's rows to itself", async () => {
    const s = memoryGrowthSms();
    await s.optIn("alpha", optIn);
    await s.optIn("beta", { ...optIn, mobile: "+16165550188" });
    expect(s.log.every((r) => r.consentGrantId.length > 0)).toBe(true);
    expect((await s.grants("alpha")).map((g) => g.slug)).toEqual(["alpha"]);
    expect((await s.actions("beta")).map((a) => a.slug)).toEqual(["beta"]);
    expect((await s.settings("alpha"))?.mobile).toBe("+16165550177");
  });

  it("refuses a bad number, a bad version, an empty statement and a method the class does not take", async () => {
    const s = memoryGrowthSms();
    await expect(s.optIn("alpha", { ...optIn, mobile: "555" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(s.optIn("alpha", { ...optIn, version: "x" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(s.optIn("alpha", { ...optIn, evidence: " " })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(s.optIn("alpha", { ...optIn, method: "photo_link" as never })).rejects.toMatchObject({ kind: "invalid_request" });
  });

  it("finds every tenant an owner's mobile is registered to (STOP covers both)", async () => {
    const s = memoryGrowthSms();
    await s.optIn("alpha", optIn);
    await s.optIn("beta", optIn);
    expect((await s.settingsByMobile("+16165550177")).map((r) => r.slug).sort()).toEqual(["alpha", "beta"]);
  });

  it("claims an alert once per tenant, trigger and ref; another tenant's identical ref is its own", async () => {
    const s = memoryGrowthSms();
    expect((await s.claimAlert("alpha", claim)).duplicate).toBe(false);
    expect((await s.claimAlert("alpha", claim)).duplicate).toBe(true);
    expect((await s.claimAlert("beta", claim)).duplicate).toBe(false);
  });

  it("settles a claim once; a sent row must name its grant and message SID", async () => {
    const s = memoryGrowthSms();
    const { row } = await s.claimAlert("alpha", claim);
    await expect(s.finishAlert("alpha", row.id, { status: "sent", consentGrantId: "", providerMessageSid: `SM${"1".repeat(32)}` })).rejects.toMatchObject({ kind: "constraint" });
    await s.finishAlert("alpha", row.id, { status: "skipped", skipReason: "daily_cap" });
    await expect(s.finishAlert("alpha", row.id, { status: "skipped", skipReason: "daily_cap" })).rejects.toMatchObject({ kind: "conflict" });
    await expect(s.finishAlert("beta", row.id, { status: "skipped", skipReason: "daily_cap" })).rejects.toMatchObject({ kind: "not_found" });
  });




});
