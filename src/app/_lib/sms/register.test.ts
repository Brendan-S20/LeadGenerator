import { describe, expect, it, vi } from "vitest";
import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { memorySms } from "@/lib/providers/db/sms";
import { fakeSmsAccounts, fakeSmsRegistration, twilioSmsRegistration } from "@/lib/providers/telephony";
import { teardownSmsAccount } from "./account";
import { campaignSidOf, refreshCampaignStatus, registerSmsSender, type RegistrationRequest } from "./register";

const SLUG = "kent-plumbing";
const SUB = `AC${"b".repeat(32)}`;
const AT = new Date("2026-12-10T15:00:00Z");
const request: RegistrationRequest = {
  slug: SLUG,
  subscription: { state: "active", tier: "command", billingAnchorDay: 1, startedAt: "2026-10-01T00:00:00Z" },
  details: { legalName: "Kent Plumbing LLC", taxId: "12-3456789", street: "1 Main St", city: "Kent", region: "MI", postalCode: "49503", contactName: "Sam Kent", businessEmail: "sam@example.test" },
  forwardTo: "+16165550134",
  areaCode: "616",
};

async function world() {
  const sms = memorySms();
  const calls = memoryCallTracking();
  const provider = fakeSmsRegistration();
  await sms.createAccount(SLUG, { subaccountSid: SUB, at: AT });
  let at = AT;
  const deps = { sms, calls, provider, live: true, now: () => at };
  return { sms, calls, provider, deps, later: (d: Date) => (at = d) };
}

describe("texting registration (#12)", () => {
  it("registers once, buys and attaches one number, and records each fee once", async () => {
    const w = await world();
    expect(await registerSmsSender(request, w.deps)).toEqual({ kind: "submitted" });
    w.later(new Date("2027-01-05T00:00:00Z"));
    expect(await registerSmsSender(request, w.deps)).toEqual({ kind: "submitted" });
    expect(w.provider.calls.filter((c) => !c.endsWith("Status"))).toEqual(["profile", "brand", "service", "campaign", "buy", "attach"]);
    expect((await w.calls.activeNumbers(SLUG))[0]?.providerAccount).toBe(SUB);
    expect((await w.sms.ledger(SLUG)).map((l) => l.amountCents).sort((a, b) => a - b)).toEqual([450, 1500]);
    expect((await w.sms.account(SLUG))?.registrationStatus).toBe("campaign_pending");
    expect(JSON.stringify(await w.sms.steps(SLUG))).not.toContain("3456789");
  });

  it("waits for the brand before the campaign", async () => {
    const w = await world();
    w.provider.brand = { status: "pending" };
    expect(await registerSmsSender(request, w.deps)).toEqual({ kind: "brand_pending" });
    expect(await campaignSidOf(w.sms, SLUG)).toBeNull();
    w.provider.brand = { status: "approved" };
    expect(await registerSmsSender(request, w.deps)).toEqual({ kind: "submitted" });
  });

  it("keeps a rejection's reason and never resubmits", async () => {
    const w = await world();
    await registerSmsSender(request, w.deps);
    w.provider.campaign = { status: "rejected", reason: "Sample message\nmissing opt out" };
    expect(await refreshCampaignStatus(SLUG, w.deps)).toBe("rejected");
    expect(await w.sms.account(SLUG)).toMatchObject({ registrationStatus: "rejected", rejectionReason: "Sample message missing opt out", rejectionFault: "ours" });
    const before = w.provider.calls.length;
    expect((await registerSmsSender(request, w.deps)).kind).toBe("rejected");
    expect(w.provider.calls).toHaveLength(before);
  });

  it("records approval", async () => {
    const w = await world();
    await registerSmsSender(request, w.deps);
    w.provider.campaign = { status: "approved" };
    expect(await refreshCampaignStatus(SLUG, w.deps)).toBe("approved");
    expect((await w.sms.account(SLUG))?.registrationStatus).toBe("approved");
  });

  it("refuses off, on incomplete details, and with a number outside the subaccount", async () => {
    const w = await world();
    expect(await registerSmsSender(request, { ...w.deps, live: false })).toEqual({ kind: "refused", reason: "disabled" });
    expect(await registerSmsSender({ ...request, details: { ...request.details, taxId: "12" } }, w.deps)).toEqual({ kind: "refused", reason: "details" });
    await w.calls.saveNumber(SLUG, { source: "site", e164: "+16165550100", providerSid: `PN${"1".repeat(32)}`, providerAccount: `AC${"a".repeat(32)}`, forwardTo: "+16165550134", at: AT });
    expect(await registerSmsSender(request, w.deps)).toEqual({ kind: "refused", reason: "number_in_other_account" });
    expect(w.provider.calls).toEqual([]);
  });

  it("the Twilio adapter refuses every call", async () => {
    const w = await world();
    const spy = vi.spyOn(globalThis, "fetch");
    expect(await registerSmsSender(request, { ...w.deps, provider: twilioSmsRegistration() })).toEqual({ kind: "refused", reason: "failed" });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("teardown closes an account that has a campaign", async () => {
    const w = await world();
    await registerSmsSender(request, w.deps);
    const accounts = fakeSmsAccounts();
    const out = await teardownSmsAccount(SLUG, await campaignSidOf(w.sms, SLUG), { sms: w.sms, calls: w.calls, accounts, live: true });
    expect(out.kind).toBe("closed");
    expect(accounts.calls.some((c) => c.startsWith("deactivate:"))).toBe(true);
  });
});

describe("a number is bought once (#12)", () => {
  const buys = (calls: readonly string[]) => calls.filter((c) => c === "buy").length;
  const failOnce = <A extends unknown[], R>(run: (...args: A) => Promise<R>, when: (...args: A) => boolean = () => true) => {
    let failed = false;
    return async (...args: A): Promise<R> => {
      if (!failed && when(...args)) {
        failed = true;
        throw new Error("store down");
      }
      return run(...args);
    };
  };

  it("when saving the bought number fails, the rerun adopts it", async () => {
    const w = await world();
    const calls = { ...w.calls, saveNumber: failOnce(w.calls.saveNumber) };
    expect(await registerSmsSender(request, { ...w.deps, calls })).toEqual({ kind: "refused", reason: "failed" });
    expect(await registerSmsSender(request, { ...w.deps, calls })).toEqual({ kind: "submitted" });
    expect(buys(w.provider.calls)).toBe(1);
    expect(await w.calls.activeNumbers(SLUG)).toHaveLength(1);
  });

  it("when recording the purchase fails, the rerun finds it by subaccount and key", async () => {
    const w = await world();
    const sms = { ...w.sms, logStep: failOnce(w.sms.logStep, (_slug, input) => input.step === "number_bought") };
    expect((await registerSmsSender(request, { ...w.deps, sms })).kind).toBe("refused");
    expect(await registerSmsSender(request, { ...w.deps, sms })).toEqual({ kind: "submitted" });
    expect(buys(w.provider.calls)).toBe(1);
    expect((await w.calls.activeNumbers(SLUG))[0]?.providerAccount).toBe(SUB);
  });

  it("nothing is created when the claim cannot be recorded", async () => {
    const w = await world();
    const sms = { ...w.sms, logStep: failOnce(w.sms.logStep, (_slug, input) => input.step === "number_requested") };
    expect((await registerSmsSender(request, { ...w.deps, sms })).kind).toBe("refused");
    expect(buys(w.provider.calls)).toBe(0);
  });

  it("two runs at once create one of each", async () => {
    const w = await world();
    await Promise.all([registerSmsSender(request, w.deps), registerSmsSender(request, w.deps)]);
    expect(await registerSmsSender(request, w.deps)).toEqual({ kind: "submitted" });
    for (const kind of ["profile", "brand", "service", "campaign", "buy"]) expect(w.provider.calls.filter((c) => c === kind)).toEqual([kind]);
    expect(await w.calls.activeNumbers(SLUG)).toHaveLength(1);
  });
});
