import { describe, expect, it, vi } from "vitest";
import { SMS_USAGE_BILLING_FROM, SMS_USAGE_BILLING_LIVE } from "./flag";
import { defaultOwnerNoticeDeps, noticeWords, ownerNotifier, sendOwnerNotice, type OwnerNoticeDeps } from "./owner-notices";

const world = (over: Partial<OwnerNoticeDeps> = {}) => {
  const mailer = vi.fn(async () => undefined);
  const ownerAddress = vi.fn(async (): Promise<string | null> => "owner@example.test");
  const deps: OwnerNoticeDeps = {
    approved: true,
    usageBilled: false,
    mailer,
    ownerAddress,
    businessName: async () => "Kent Plumbing",
    accountUrl: () => "https://customerready.app/account",
    log: () => undefined,
    ...over,
  };
  return { mailer, ownerAddress, notifier: ownerNotifier(() => deps) };
};
const usage = { slug: "kent-plumbing", resource: "texts" as const, used: 160, included: 200 };

describe("owner texting notices (#12)", () => {
  it("cannot send as built: words not approved and no mailer", () => {
    expect(defaultOwnerNoticeDeps()).toMatchObject({ approved: false, mailer: null });
  });

  it("sends nothing and reads no address while the words are not approved", async () => {
    const w = world({ approved: false });
    await w.notifier.ownerInbound({ slug: "kent-plumbing", at: new Date() });
    await w.notifier.ownerUsage(usage);
    expect(w.ownerAddress).not.toHaveBeenCalled();
    expect(w.mailer).not.toHaveBeenCalled();
  });

  it("once approved, mails the account address for both, never for a spike", async () => {
    const w = world();
    await w.notifier.ownerInbound({ slug: "kent-plumbing", at: new Date() });
    await w.notifier.ownerUsage(usage);
    await w.notifier.supportSpike({ slug: "kent-plumbing", resource: "texts", day: "2026-12-01", count: 90, average: 5 });
    expect(w.mailer).toHaveBeenCalledTimes(2);
    expect(w.mailer).toHaveBeenCalledWith(expect.objectContaining({ to: "owner@example.test" }));
  });

  it("a missing owner or a failed send throws nothing", async () => {
    await expect(world({ ownerAddress: async () => null }).notifier.ownerUsage(usage)).resolves.toBeUndefined();
    await expect(world({ mailer: async () => Promise.reject(new Error("down")) }).notifier.ownerUsage(usage)).resolves.toBeUndefined();
  });

  it("the new-text email is the words Brendan approved on Dec 15, 2026, exactly", async () => {
    const w = world();
    await w.notifier.ownerInbound({ slug: "kent-plumbing", at: new Date() });
    expect(w.mailer).toHaveBeenCalledTimes(1);
    expect(w.mailer).toHaveBeenCalledWith({
      to: "owner@example.test",
      subject: "New text for Kent Plumbing",
      text: "A customer sent a text to your business number. Read it and reply in your account: https://customerready.app/account",
    });
  });

  it("no business name on record: no email", async () => {
    const w = world({ businessName: async () => null });
    await w.notifier.ownerInbound({ slug: "kent-plumbing", at: new Date() });
    expect(w.mailer).not.toHaveBeenCalled();
  });

  it.each([
    ["texts" as const, 160, 200, "texts"],
    ["call_minutes" as const, 1200, 1500, "call minutes"],
  ])("the 80%% usage email for %s is the words Brendan approved on Dec 15, 2026, exactly", (resource, used, included, unit) => {
    const n = (v: number) => v.toLocaleString("en-US");
    expect(noticeWords({ kind: "owner_usage", slug: "kent-plumbing", resource, used, included }, { business: "Kent Plumbing", accountUrl: "https://customerready.app/account" })).toEqual({
      subject: `You have used 80% of this month's ${unit}`,
      text: `Kent Plumbing has used ${n(used)} of the ${n(included)} ${unit} included this billing period. Nothing stops when you pass ${n(included)}. Extra ${unit} are not charged. See your usage: https://customerready.app/account`,
    });
  });

  it("never sends the usage email while extra use is billed: it says extra use is not charged", async () => {
    const w = world();
    const deps = { ...defaultOwnerNoticeDeps(), approved: true, usageBilled: true, mailer: w.mailer, ownerAddress: w.ownerAddress };
    await expect(sendOwnerNotice({ kind: "owner_usage", ...usage }, deps)).resolves.toBe("usage_billed");
    expect(w.ownerAddress).not.toHaveBeenCalled();
    expect(w.mailer).not.toHaveBeenCalled();
  });

  it("takes the billing guard from the real billing switch", () => {
    expect(defaultOwnerNoticeDeps().usageBilled).toBe(SMS_USAGE_BILLING_LIVE || SMS_USAGE_BILLING_FROM !== null);
  });

  it.each([
    ["the switch", { SMS_USAGE_BILLING_LIVE: true, SMS_USAGE_BILLING_FROM: null }],
    ["a start date alone", { SMS_USAGE_BILLING_LIVE: false, SMS_USAGE_BILLING_FROM: "2027-01-01T00:00:00Z" }],
  ])("turning on billing by %s closes the usage email", async (_name, over) => {
    vi.resetModules();
    vi.doMock("./flag", async (original) => ({ ...(await original<typeof import("./flag")>()), ...over }));
    try {
      expect((await import("./owner-notices")).defaultOwnerNoticeDeps().usageBilled).toBe(true);
    } finally {
      vi.doUnmock("./flag");
      vi.resetModules();
    }
  });
});
