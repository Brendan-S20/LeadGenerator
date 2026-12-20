import { describe, expect, it, vi } from "vitest";

/**
 * Issue #69: the production deps with `GBP_ENABLED` false (in code). The run
 * answers off before the real tenant lister is called or a Google adapter is
 * built. Both are mocked here only to count calls. The digest sender is built
 * lazily and only while drafting is on; neither switch is on.
 */

const calls = vi.hoisted(() => ({ tenants: 0, adapters: 0 }));
vi.mock("./tenants", async (orig) => ({
  ...(await orig<typeof import("./tenants")>()),
  listDraftTenants: async () => { calls.tenants += 1; return []; },
}));
vi.mock("@/app/_lib/gbp/wiring", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/gbp/wiring")>()),
  liveManagerAdapters: () => { calls.adapters += 1; throw new Error("no Google in tests"); },
}));

import { defaultReviewDraftBatchDeps, runReviewDraftBatch } from "./batch";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { REVIEW_REPLY_DIGEST_APPROVED } from "@/lib/providers/email/review-reply-drafts";

describe("review draft batch, production deps", () => {
  it("GBP_ENABLED false: answers off, the tenant lister is not called and no Google adapter is built", async () => {
    expect(GBP_ENABLED).toBe(false);
    expect(await runReviewDraftBatch(defaultReviewDraftBatchDeps())).toEqual({ status: "off" });
    expect(calls).toEqual({ tenants: 0, adapters: 0 });
  });

  it("the production deps pass no enabled, draftsEnabled or poster, and the digest sender is a lazy function, not a built provider", () => {
    const d = defaultReviewDraftBatchDeps() as unknown as Record<string, unknown>;
    expect(Object.keys(d).sort()).toEqual(["email", "gbp", "queueDigest", "replies", "store", "tenants"]);
    expect(typeof d.email).toBe("function");
  });

  it("with drafting off (REVIEW_REPLIES_LIVE false) the transactional provider is never built, even with GBP forced on", async () => {
    expect(REVIEW_REPLIES_LIVE).toBe(false);
    expect(REVIEW_REPLY_DIGEST_APPROVED).toBe(false);
    const email = vi.fn(() => null);
    const out = await runReviewDraftBatch({ ...defaultReviewDraftBatchDeps(), enabled: true, store: () => null, email });
    expect(out).toEqual({ status: "no_store" });
    expect(email).not.toHaveBeenCalled();
  });
});
