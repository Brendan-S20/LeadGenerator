import { describe, expect, it, vi } from "vitest";
import { defaultOwnerNoticeDeps, noticeWords, ownerNotifier, type OwnerNoticeDeps } from "./owner-notices";

const world = (over: Partial<OwnerNoticeDeps> = {}) => {
  const mailer = vi.fn(async () => undefined);
  const ownerAddress = vi.fn(async (): Promise<string | null> => "owner@example.test");
  const deps: OwnerNoticeDeps = {
    approved: true,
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

  it("the usage words are still a placeholder, and say so", () => {
    const words = noticeWords({ kind: "owner_usage", ...usage }, { business: "Kent Plumbing", accountUrl: "https://customerready.app/account" });
    expect(words.subject).toMatch(/^PLACEHOLDER/);
    expect(words.text).toMatch(/^PLACEHOLDER/);
  });
});
