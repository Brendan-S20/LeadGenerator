import { describe, expect, it, vi } from "vitest";
import { ConsentError, ConsentRecordError, withConsent, type ConsentGrant, type ConsentStore } from "./consent";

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

  it("records the caller's payload when one is given (issue #64)", async () => {
    const s = store(grant);
    await withConsent(s, { tenantId: "t1", class: "posts", action: "createPost", payload: (r: string) => ({ name: r }) }, async () => "posts/1");
    expect(s.recordAction).toHaveBeenCalledWith(expect.objectContaining({ payload: { name: "posts/1" } }));
  });

  it("raises ConsentRecordError when the act ran but its row was not written (INV-2)", async () => {
    const s = store(grant);
    (s.recordAction as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("insert failed"));
    const act = vi.fn(async () => "published");
    const err = await withConsent(s, { tenantId: "t1", class: "posts", action: "createPost" }, act).catch((e: unknown) => e);
    expect(act).toHaveBeenCalledOnce();
    expect(err).toBeInstanceOf(ConsentRecordError);
    expect(err).toMatchObject({ tenantId: "t1", actionClass: "posts", action: "createPost", consentGrantId: "grant-1" });
  });
});
