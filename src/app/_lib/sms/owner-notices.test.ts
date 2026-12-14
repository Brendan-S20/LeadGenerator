import { describe, expect, it, vi } from "vitest";
import { defaultOwnerNoticeDeps, noticeWords, ownerNotifier, type OwnerNoticeDeps } from "./owner-notices";

const world = (over: Partial<OwnerNoticeDeps> = {}) => {
  const mailer = vi.fn(async () => undefined);
  const ownerAddress = vi.fn(async (): Promise<string | null> => "owner@example.test");
  const deps: OwnerNoticeDeps = { approved: true, mailer, ownerAddress, log: () => undefined, ...over };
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

  it("every placeholder says it is one", () => {
    for (const n of [{ kind: "owner_inbound" as const, slug: "a", at: "" }, { kind: "owner_usage" as const, ...usage }]) {
      expect(noticeWords(n).subject).toMatch(/^PLACEHOLDER/);
      expect(noticeWords(n).text).toMatch(/^PLACEHOLDER/);
    }
  });
});
