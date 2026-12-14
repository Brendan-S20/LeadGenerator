import { describe, expect, it, vi } from "vitest";
import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { memorySms } from "@/lib/providers/db/sms";
import { fakeSmsAccounts } from "@/lib/providers/telephony";
import type { AccountDeps } from "./account";
import { textingOnPublish } from "./on-publish";

const SLUG = "kent-plumbing";
const plan = (tier: "foundation" | "growth" | "command") => ({ state: "active" as const, tier });

function world(over: Partial<AccountDeps> = {}) {
  const sms = memorySms();
  const accounts = fakeSmsAccounts();
  const create = vi.spyOn(accounts, "createSubaccount");
  const report = vi.fn(async () => null);
  const account = (): AccountDeps => ({ sms, calls: memoryCallTracking(), accounts, live: true, ...over });
  return { sms, accounts, create, report, deps: { live: true, account, report } };
}

describe("texting on publish (#12)", () => {
  it.each(["growth", "command"] as const)("creates one account for %s, and publishing again adds none", async (tier) => {
    const w = world();
    expect(await textingOnPublish(SLUG, plan(tier), w.deps)).toBe("created");
    expect(await textingOnPublish(SLUG, plan(tier), w.deps)).toBe("exists");
    expect(w.create).toHaveBeenCalledTimes(1);
    expect((await w.sms.account(SLUG))?.subaccountSid).toBeTruthy();
    expect(w.report).toHaveBeenCalledTimes(2);
  });

  it("does nothing on Foundation or with texting off", async () => {
    const w = world();
    expect(await textingOnPublish(SLUG, plan("foundation"), w.deps)).toBe("skipped");
    expect(await textingOnPublish(SLUG, plan("command"), { ...w.deps, live: false })).toBe("skipped");
    expect(await textingOnPublish(SLUG, plan("command"), { account: w.deps.account, report: w.report })).toBe("skipped");
    expect(w.create).not.toHaveBeenCalled();
    expect(w.report).not.toHaveBeenCalled();
  });

  it("never throws: a provider that fails or hangs leaves no account", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const w = world();
    w.create.mockRejectedValueOnce(new Error("refused"));
    expect(await textingOnPublish(SLUG, plan("command"), w.deps)).toBe("refused");
    w.create.mockImplementationOnce(() => new Promise(() => undefined));
    expect(await textingOnPublish(SLUG, plan("command"), { ...w.deps, budgetMs: 5 })).toBe("refused");
    expect(await w.sms.account(SLUG)).toBeNull();
    warn.mockRestore();
  });
});
