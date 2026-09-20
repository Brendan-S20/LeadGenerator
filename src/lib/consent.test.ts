import { describe, expect, it, vi } from "vitest";
import { ConsentError, withConsent, type ConsentGrant, type ConsentStore } from "./consent";

const grant: ConsentGrant = {
  id: "grant-1",
  tenantId: "t1",
  class: "posts",
  grantedAt: new Date(),
  revokedAt: null,
};

function store(live: ConsentGrant | null): ConsentStore {
  return {
    liveGrant: vi.fn(async () => live),
    recordAction: vi.fn(async () => ({ actionLogId: "log-1" })),
  };
}

describe("withConsent", () => {
  it("runs the action and records it against the grant", async () => {
    const s = store(grant);
    const act = vi.fn(async () => "published");
    const out = await withConsent(s, { tenantId: "t1", class: "posts", action: "createPost" }, act);
    expect(out).toBe("published");
    expect(act).toHaveBeenCalledOnce();
    expect(s.recordAction).toHaveBeenCalledWith(
      expect.objectContaining({ consentGrantId: "grant-1", class: "posts" }),
    );
  });

  it("refuses to act when no live grant exists, and does not record anything", async () => {
    const s = store(null);
    const act = vi.fn(async () => "published");
    await expect(
      withConsent(s, { tenantId: "t1", class: "reviews", action: "replyToReview" }, act),
    ).rejects.toBeInstanceOf(ConsentError);
    expect(act).not.toHaveBeenCalled();
    expect(s.recordAction).not.toHaveBeenCalled();
  });
});
