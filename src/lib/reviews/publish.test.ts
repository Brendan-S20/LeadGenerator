import { describe, expect, expectTypeOf, it } from "vitest";
import { fakeGbpProvider } from "@/lib/providers/gbp";
import type { ConsentStore } from "@/lib/consent";
import type { GbpProvider } from "@/lib/providers/types";
import { approveDraft, createDraft } from "./reply-state";
import { publishApprovedReply, type ReviewReplyPoster } from "./publish";

/**
 * Issue #69 after #147: the publish step's provider type is the adapter's own
 * `Pick<GbpProvider, "replyToReview">`, and the fake adapter posts through it
 * with no cast. Nothing here reaches Google.
 */

const REF = { accountId: "1234567890", locationId: "9876543210" };
const GRANT = "11111111-2222-4333-8444-555555555555";
const NOW = new Date("2026-11-10T12:00:00Z");

function consent(): ConsentStore & { rows: unknown[] } {
  const rows: unknown[] = [];
  return {
    rows,
    liveGrant: async (tenantId, cls) => ({ id: GRANT, tenantId, class: cls, grantedAt: NOW, revokedAt: null }),
    recordAction: async (row) => {
      rows.push(row);
      return { actionLogId: "log-1" };
    },
  };
}

describe("publishApprovedReply over the GbpProvider adapter type", () => {
  it("is exactly the adapter's replyToReview, not a local copy of it", () => {
    expectTypeOf<ReviewReplyPoster>().toEqualTypeOf<Pick<GbpProvider, "replyToReview">>();
  });

  it("the real adapter interface and the fake both fit the poster type", () => {
    const fromInterface: ReviewReplyPoster = {} as GbpProvider;
    const fake: ReviewReplyPoster = fakeGbpProvider();
    expect(fromInterface).toBeDefined();
    expect(fake).toBeDefined();
  });

  it("posts the approved text with the grant id, through the fake adapter", async () => {
    const gbp = fakeGbpProvider({ locations: [{ ref: REF, title: "Woodward Plumbing" }] });
    const draft = createDraft({ reviewId: "r2", tenantId: "woodward-plumbing", reviewerDisplayName: "Dana K." }, "Thank you, Dana.", "command").reply;
    const store = consent();
    const out = await publishApprovedReply({ reply: approveDraft(draft, { kind: "owner", userId: "acct-1" }, NOW), ref: REF, gbp, consent: store, now: NOW });
    expect(out.status).toBe("published");
    expect(out.actionLogId).toBe("log-1");
    expect(gbp.writes).toEqual([{ kind: "replyToReview", ref: REF, reviewId: "r2", body: "Thank you, Dana.", consentGrantId: GRANT }]);
    expect(store.rows).toHaveLength(1);
  });

  it("an unapproved draft never reaches the adapter", async () => {
    const gbp = fakeGbpProvider({ locations: [{ ref: REF, title: "Woodward Plumbing" }] });
    const draft = createDraft({ reviewId: "r2", tenantId: "woodward-plumbing", reviewerDisplayName: null }, "Thank you.", "command").reply;
    await expect(publishApprovedReply({ reply: draft, ref: REF, gbp, consent: consent(), now: NOW })).rejects.toThrow(/approve/);
    expect(gbp.writes).toEqual([]);
  });
});
