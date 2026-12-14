import { describe, expect, it } from "vitest";
import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { memorySms } from "@/lib/providers/db/sms";
import { fakeSmsAccounts, twilioSmsAccounts, TelephonyError } from "@/lib/providers/telephony";
import { ensureSmsAccount, teardownSmsAccount } from "./account";
import { CLAIM_LEASE_MS } from "./provision";
import { CUSTOMER } from "./testing";

const AT = new Date("2026-11-10T15:00:00Z");

function world() {
  const sms = memorySms();
  const calls = memoryCallTracking();
  const accounts = fakeSmsAccounts();
  return { sms, calls, accounts, deps: { sms, calls, accounts, live: true, now: () => AT } };
}

describe("one subaccount per client", () => {
  it("publishing creates one subaccount, recorded against the tenant; publishing again creates none", async () => {
    const w = world();
    const first = await ensureSmsAccount("kent-plumbing", w.deps);
    expect(first.kind).toBe("created");
    const again = await ensureSmsAccount("kent-plumbing", w.deps);
    expect(again.kind).toBe("exists");
    expect(w.accounts.calls).toEqual(["create:cr-kent-plumbing"]);
    expect(w.sms.accounts).toHaveLength(1);
    expect(w.sms.accounts[0]).toMatchObject({ slug: "kent-plumbing", registrationStatus: "subaccount_created" });
    expect((await w.sms.steps("kent-plumbing")).map((s) => s.step)).toEqual(["subaccount_requested", "subaccount_created"]);
  });

  it("refuses while the flag is off and calls nothing", async () => {
    const w = world();
    expect(await ensureSmsAccount("kent-plumbing", { ...w.deps, live: false })).toEqual({ kind: "refused", reason: "disabled" });
    expect(w.accounts.calls).toEqual([]);
  });

  it("the Twilio implementation refuses every lifecycle call: nothing is created or closed live in this build", async () => {
    const live = twilioSmsAccounts();
    for (const call of [
      () => live.createSubaccount({ friendlyName: "x" }),
      () => live.closeSubaccount({ accountSid: `AC${"b".repeat(32)}` }),
      () => live.releaseNumber({ account: `AC${"b".repeat(32)}`, numberSid: `PN${"1".repeat(32)}` }),
      () => live.deactivateCampaign({ account: `AC${"b".repeat(32)}`, campaignSid: "CMx" }),
    ]) {
      await expect(call()).rejects.toSatisfy((e: unknown) => e instanceof TelephonyError && e.kind === "disabled");
    }
  });
});

describe("teardown after cancel", () => {
  it("releases the number, deactivates the campaign and closes the subaccount, in that order, keeping consent and messages", async () => {
    const w = world();
    const made = await ensureSmsAccount("kent-plumbing", w.deps);
    if (made.kind !== "created") throw new Error("setup");
    const sub = made.account.subaccountSid!;
    const number = await w.calls.saveNumber("kent-plumbing", { source: "site", e164: "+16165550100", providerSid: `PN${"1".repeat(32)}`, providerAccount: sub, forwardTo: "+16165550134", at: new Date("2026-11-01T00:00:00Z") });
    await w.sms.appendConsent("kent-plumbing", { phone: CUSTOMER, event: "opt_out", source: "keyword_stop", evidence: "test words", at: AT });
    await w.sms.recordMessage("kent-plumbing", { direction: "inbound", kind: "inbound", counterpart: CUSTOMER, businessNumber: "+16165550100", body: "STOP", segments: 1, providerSid: null, at: AT });

    const out = await teardownSmsAccount("kent-plumbing", "CM0123", w.deps);
    expect(out).toEqual({ kind: "closed", steps: ["number_released", "campaign_deactivated", "subaccount_closed"] });
    expect(w.accounts.calls).toEqual(["create:cr-kent-plumbing", `release:${sub}:${number.providerSid}`, `deactivate:${sub}:CM0123`, `close:${sub}`]);
    expect(await w.calls.activeNumber("kent-plumbing", "site")).toBeNull();
    expect((await w.sms.account("kent-plumbing"))).toMatchObject({ registrationStatus: "closed", closedAt: AT.toISOString() });
    expect((await w.sms.steps("kent-plumbing")).map((s) => s.step)).toEqual(["subaccount_requested", "subaccount_created", "number_released", "campaign_deactivated", "subaccount_closed"]);
    // Kept: the opt-out still answers, and the thread is still there.
    expect((await w.sms.latestConsent("kent-plumbing", CUSTOMER))?.event).toBe("opt_out");
    expect(await w.sms.messages("kent-plumbing")).toHaveLength(1);
    // Done once: a second run does nothing, and a closed tenant does not get a new subaccount.
    expect(await teardownSmsAccount("kent-plumbing", "CM0123", w.deps)).toEqual({ kind: "nothing" });
    expect(await ensureSmsAccount("kent-plumbing", w.deps)).toEqual({ kind: "refused", reason: "closed" });
  });

  it("a failed step stops the teardown and a rerun finishes it", async () => {
    const w = world();
    await ensureSmsAccount("kent-plumbing", w.deps);
    const failing = { ...w.accounts, closeSubaccount: async () => { throw new TelephonyError("upstream", "telephony.closeSubaccount"); } };
    const out = await teardownSmsAccount("kent-plumbing", null, { ...w.deps, accounts: failing });
    expect(out).toEqual({ kind: "refused", reason: "failed", steps: [] });
    expect((await w.sms.account("kent-plumbing"))?.closedAt).toBeNull();
    expect((await teardownSmsAccount("kent-plumbing", null, w.deps)).kind).toBe("closed");
  });

  describe("a retry does not repeat what the provider already accepted (#682)", () => {
    const SID = `PN${"1".repeat(32)}`;
    const once = () => {
      let failed = false;
      return () => {
        if (!failed) {
          failed = true;
          throw new Error("store down");
        }
      };
    };

    async function withNumber() {
      const w = world();
      const made = await ensureSmsAccount("kent-plumbing", w.deps);
      if (made.kind !== "created") throw new Error("setup");
      const sub = made.account.subaccountSid!;
      await w.calls.saveNumber("kent-plumbing", { source: "site", e164: "+16165550100", providerSid: SID, providerAccount: sub, forwardTo: "+16165550134", at: AT });
      return { ...w, sub, all: ["create:cr-kent-plumbing", `release:${sub}:${SID}`, `deactivate:${sub}:CM0123`, `close:${sub}`] };
    }

    it("our number write fails after the release", async () => {
      const w = await withNumber();
      const trip = once();
      const calls = { ...w.calls, releaseNumber: async (...a: Parameters<typeof w.calls.releaseNumber>) => (trip(), w.calls.releaseNumber(...a)) };
      expect((await teardownSmsAccount("kent-plumbing", "CM0123", { ...w.deps, calls })).kind).toBe("refused");
      expect((await teardownSmsAccount("kent-plumbing", "CM0123", { ...w.deps, calls })).kind).toBe("closed");
      expect(w.accounts.calls).toEqual(w.all);
      expect(await w.calls.activeNumber("kent-plumbing", "site")).toBeNull();
    });

    it("closing the subaccount fails after the campaign stopped", async () => {
      const w = await withNumber();
      const trip = once();
      const accounts = { ...w.accounts, closeSubaccount: async (a: { accountSid: string }) => (trip(), w.accounts.closeSubaccount(a)) };
      expect((await teardownSmsAccount("kent-plumbing", "CM0123", { ...w.deps, accounts })).kind).toBe("refused");
      expect((await teardownSmsAccount("kent-plumbing", "CM0123", { ...w.deps, accounts })).kind).toBe("closed");
      expect(w.accounts.calls).toEqual(w.all);
    });

    it("marking the account closed fails after the subaccount closed", async () => {
      const w = await withNumber();
      const trip = once();
      const sms = { ...w.sms, closeAccount: async (...a: Parameters<typeof w.sms.closeAccount>) => (trip(), w.sms.closeAccount(...a)) };
      expect((await teardownSmsAccount("kent-plumbing", "CM0123", { ...w.deps, sms })).kind).toBe("refused");
      expect(await teardownSmsAccount("kent-plumbing", "CM0123", { ...w.deps, sms })).toEqual({ kind: "closed", steps: ["subaccount_closed"] });
      expect(w.accounts.calls).toEqual(w.all);
      expect((await w.sms.account("kent-plumbing"))?.closedAt).toBe(AT.toISOString());
      expect((await w.sms.steps("kent-plumbing")).filter((s) => s.step === "subaccount_closed")).toHaveLength(1);
    });
  });
});

describe("publish makes one subaccount even when something goes wrong", () => {
  const SLUG = "kent-plumbing";

  it("a failed save of the account adopts the subaccount on the rerun", async () => {
    const w = world();
    let fail = true;
    const sms = { ...w.sms, createAccount: async (...args: Parameters<typeof w.sms.createAccount>) => {
      if (fail) {
        fail = false;
        throw new Error("store down");
      }
      return w.sms.createAccount(...args);
    } };
    expect((await ensureSmsAccount(SLUG, { ...w.deps, sms })).kind).toBe("refused");
    expect((await ensureSmsAccount(SLUG, { ...w.deps, sms })).kind).toBe("created");
    expect(w.accounts.calls).toEqual(["create:cr-kent-plumbing"]);
  });

  it("a failed record of the create adopts it by name on the rerun", async () => {
    const w = world();
    let fail = true;
    const sms = { ...w.sms, logStep: async (...args: Parameters<typeof w.sms.logStep>) => {
      if (fail && args[1].step === "subaccount_created") {
        fail = false;
        throw new Error("store down");
      }
      return w.sms.logStep(...args);
    } };
    expect((await ensureSmsAccount(SLUG, { ...w.deps, sms })).kind).toBe("refused");
    expect((await ensureSmsAccount(SLUG, { ...w.deps, sms })).kind).toBe("created");
    expect(w.accounts.calls).toEqual(["create:cr-kent-plumbing"]);
    expect(w.sms.accounts).toHaveLength(1);
  });

  it("two publishes at once create one", async () => {
    const w = world();
    const out = await Promise.all([ensureSmsAccount(SLUG, w.deps), ensureSmsAccount(SLUG, w.deps)]);
    expect(out.map((o) => o.kind).sort()).toEqual(["created", "refused"]);
    expect(w.accounts.calls).toEqual(["create:cr-kent-plumbing"]);
    expect((await ensureSmsAccount(SLUG, w.deps)).kind).toBe("exists");
  });

  it("an unknown outcome holds the claim for the lease; a refusal frees it at once", async () => {
    const w = world();
    const failing = (kind: "upstream" | "refused") => ({ ...w.accounts, createSubaccount: async () => { throw new TelephonyError(kind, "telephony.createSubaccount"); } });
    await ensureSmsAccount(SLUG, { ...w.deps, accounts: failing("upstream") });
    expect(await ensureSmsAccount(SLUG, w.deps)).toEqual({ kind: "refused", reason: "busy" });
    const later = () => new Date(AT.getTime() + CLAIM_LEASE_MS);
    await ensureSmsAccount(SLUG, { ...w.deps, now: later, accounts: failing("refused") });
    expect((await ensureSmsAccount(SLUG, { ...w.deps, now: later })).kind).toBe("created");
    expect(w.accounts.calls).toEqual(["create:cr-kent-plumbing"]);
  });
});
