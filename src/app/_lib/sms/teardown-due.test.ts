import { describe, expect, it } from "vitest";
import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { memorySms } from "@/lib/providers/db/sms";
import { fakeSmsAccounts } from "@/lib/providers/telephony";
import { ensureSmsAccount } from "./account";
import { runSmsTeardowns, SMS_TEARDOWN_GRACE_DAYS, smsTeardownDue, type TeardownRunDeps } from "./teardown-due";

const NOW = new Date("2026-12-13T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const canceled = (days: number) => ({ state: "canceled" as const, canceledAt: ago(days) });

describe("when a canceled client's texting account is due (#12)", () => {
  it("is due from the grace period's last day on, not before", () => {
    expect(smsTeardownDue(canceled(30), NOW, 30)).toEqual({ due: true });
    expect(smsTeardownDue(canceled(29), NOW, 30)).toEqual({ due: false, reason: "in_grace" });
  });

  it.each(["active", "past_due", "none"] as const)("is never due on a %s plan", (state) => {
    expect(smsTeardownDue({ state, canceledAt: ago(400) }, NOW, 30)).toEqual({ due: false, reason: "not_canceled" });
  });

  it("closes nothing on a missing or unreadable date, or a grace period that is not whole days", () => {
    for (const canceledAt of [null, "soon"]) expect(smsTeardownDue({ state: "canceled", canceledAt }, NOW, 30)).toEqual({ due: false, reason: "no_cancel_date" });
    for (const grace of [0, -1, 1.5, NaN]) expect(smsTeardownDue(canceled(400), NOW, grace)).toEqual({ due: false, reason: "bad_grace" });
  });
});

async function world(slugs: string[], over: Partial<TeardownRunDeps> = {}) {
  const sms = memorySms();
  const accounts = fakeSmsAccounts();
  const deps: TeardownRunDeps = {
    sms,
    calls: memoryCallTracking(),
    accounts,
    live: true,
    now: () => NOW,
    graceDays: 30,
    subscription: async () => canceled(31),
    campaignOf: async () => null,
    ...over,
  };
  for (const slug of slugs) await ensureSmsAccount(slug, deps);
  return { sms, accounts, deps };
}

describe("runSmsTeardowns (#12)", () => {
  it("closes only the accounts past the grace period", async () => {
    const plans: Record<string, { state: "canceled" | "active"; canceledAt: string | null }> = { gone: canceled(31), recent: canceled(2), back: { state: "active", canceledAt: null } };
    const w = await world(Object.keys(plans), { subscription: async (slug) => plans[slug]! });
    expect(await runSmsTeardowns(["gone", "recent", "back", "never-had-one"], w.deps)).toEqual({ closed: ["gone"], held: [], failed: [] });
    expect((await w.sms.account("recent"))?.closedAt).toBeNull();
    expect(w.accounts.calls.filter((c) => c.startsWith("close:"))).toHaveLength(1);
    expect(await runSmsTeardowns(["gone"], w.deps)).toEqual({ closed: [], held: [], failed: [] });
  });

  it("holds an account whose campaign is at the carrier but has no known SID, and closes it once the SID is known", async () => {
    const w = await world(["gone"]);
    await w.sms.setRegistration("gone", { status: "approved", at: NOW });
    expect(await runSmsTeardowns(["gone"], w.deps)).toEqual({ closed: [], held: ["gone"], failed: [] });
    expect(w.accounts.calls.filter((c) => !c.startsWith("create:"))).toEqual([]);
    expect(await runSmsTeardowns(["gone"], { ...w.deps, campaignOf: async () => "CM0123" })).toEqual({ closed: ["gone"], held: [], failed: [] });
    expect(w.accounts.calls.some((c) => c.endsWith(":CM0123"))).toBe(true);
  });

  it("carries on past a tenant that cannot be read", async () => {
    const w = await world(["broken", "gone"], {
      subscription: async (slug) => {
        if (slug === "broken") throw new Error("down");
        return canceled(31);
      },
    });
    expect(await runSmsTeardowns(["broken", "gone"], w.deps)).toEqual({ closed: ["gone"], held: [], failed: ["broken"] });
  });

  it("does nothing while the flag is off", async () => {
    const w = await world(["gone"]);
    expect(await runSmsTeardowns(["gone"], { ...w.deps, live: false })).toEqual({ closed: [], held: [], failed: [] });
    expect((await w.sms.account("gone"))?.closedAt).toBeNull();
  });
});

describe("the decided grace period (Brendan, Dec 13 2026)", () => {
  it("is 30 days: open through day 29, due from day 30", () => {
    expect(SMS_TEARDOWN_GRACE_DAYS).toBe(30);
    expect(smsTeardownDue(canceled(29.99), NOW, SMS_TEARDOWN_GRACE_DAYS)).toEqual({ due: false, reason: "in_grace" });
    expect(smsTeardownDue(canceled(30), NOW, SMS_TEARDOWN_GRACE_DAYS)).toEqual({ due: true });
  });
});
