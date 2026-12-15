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
    const calls = Object.values(twilioSmsRegistration()) as ((args: object) => Promise<unknown>)[];
    for (const call of calls) await expect(call({})).rejects.toMatchObject({ kind: "disabled" });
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

describe("a number is attached once (#12)", () => {
  const attaches = (calls: readonly string[]) => calls.filter((c) => c === "attach").length;
  const attachRows = async (sms: ReturnType<typeof memorySms>) => (await sms.steps(SLUG)).filter((s) => s.step === "number_attached");

  /** Everything is recorded up to the bought number; only the attach is left. */
  async function readyToAttach() {
    const w = await world();
    const down = { ...w.provider, attachNumber: async () => Promise.reject(new Error("carrier down")) };
    expect(await registerSmsSender(request, { ...w.deps, provider: down })).toEqual({ kind: "refused", reason: "failed" });
    return w;
  }

  it("when recording the attach fails, the rerun records it without attaching again", async () => {
    const w = await world();
    let failed = false;
    const sms = {
      ...w.sms,
      logStep: async (...args: Parameters<typeof w.sms.logStep>) => {
        if (!failed && args[1].step === "number_attached") {
          failed = true;
          throw new Error("store down");
        }
        return w.sms.logStep(...args);
      },
    };
    expect(await registerSmsSender(request, { ...w.deps, sms })).toEqual({ kind: "refused", reason: "failed" });
    expect(await registerSmsSender(request, { ...w.deps, sms })).toEqual({ kind: "submitted" });
    expect(attaches(w.provider.calls)).toBe(1);
    expect(await attachRows(w.sms)).toHaveLength(1);
  });

  it("two runs that both reach the attach both succeed", async () => {
    const w = await readyToAttach();
    // Both read "not attached" before either attaches, so one is refused.
    let reads = 0;
    let release = () => {};
    const bothRead = new Promise<void>((resolve) => (release = resolve));
    const provider = {
      ...w.provider,
      numberAttached: async (args: Parameters<typeof w.provider.numberAttached>[0]) => {
        const answer = await w.provider.numberAttached(args);
        if (++reads === 2) release();
        await bothRead;
        return answer;
      },
    };
    const both = await Promise.all([registerSmsSender(request, { ...w.deps, provider }), registerSmsSender(request, { ...w.deps, provider })]);
    expect(both).toEqual([{ kind: "submitted" }, { kind: "submitted" }]);
    expect(reads).toBe(3);
    expect(attaches(w.provider.calls)).toBe(1);
    expect((await attachRows(w.sms)).length).toBeGreaterThan(0);
  });

  it("an attach that fails is reported, and a later rerun succeeds", async () => {
    const w = await readyToAttach();
    expect(await attachRows(w.sms)).toHaveLength(0);
    expect(attaches(w.provider.calls)).toBe(0);
    expect(await registerSmsSender(request, w.deps)).toEqual({ kind: "submitted" });
    expect(attaches(w.provider.calls)).toBe(1);
    expect(await attachRows(w.sms)).toHaveLength(1);
  });

  it("an attach that errors after landing is recorded", async () => {
    const w = await world();
    const provider = {
      ...w.provider,
      attachNumber: async (args: Parameters<typeof w.provider.attachNumber>[0]) => {
        await w.provider.attachNumber(args);
        throw new Error("timed out");
      },
    };
    expect(await registerSmsSender(request, { ...w.deps, provider })).toEqual({ kind: "submitted" });
    expect(await attachRows(w.sms)).toHaveLength(1);
  });
});
