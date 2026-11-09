import { describe, expect, it, vi } from "vitest";
import type { ConsentGrant, ConsentStore } from "@/lib/consent";
import { ConsentError } from "@/lib/consent";
import {
  approveDraft,
  assertPublishable,
  createDraft,
  editDraft,
  hashReplyText,
  markPublished,
  ReplyStateError,
  skipDraft,
  tierGetsReplyDrafts,
  type ReplyActor,
  type ReviewForReply,
  type ReviewReply,
} from "./reply-state";
import { publishApprovedReply } from "./publish";

const OWNER: ReplyActor = { kind: "owner", userId: "user-1" };
const SYSTEM: ReplyActor = { kind: "system" };
const NOW = new Date("2026-11-09T12:00:00Z");
const REVIEW: ReviewForReply = { reviewId: "rev-1", tenantId: "t1", reviewerDisplayName: "Dana Kowalski" };
const GOOD = "Thanks, Dana. We're glad the new water heater is working well.";

function drafted(text = GOOD): ReviewReply {
  return createDraft(REVIEW, text, "command").reply;
}

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof ReplyStateError) return e.code;
    throw e;
  }
  return undefined;
}

describe("tier gate", () => {
  it("only Command gets drafts", () => {
    expect(tierGetsReplyDrafts("command")).toBe(true);
    expect(tierGetsReplyDrafts("growth")).toBe(false);
    expect(tierGetsReplyDrafts("foundation")).toBe(false);
    expect(tierGetsReplyDrafts(null)).toBe(false);
  });

  it("refuses to draft for Growth, Foundation or no plan", () => {
    for (const tier of ["growth", "foundation", null] as const) {
      expect(code(() => createDraft(REVIEW, GOOD, tier))).toBe("tier_not_eligible");
    }
  });
});

describe("createDraft", () => {
  it("starts drafted with no approval", () => {
    const { reply, violations } = createDraft(REVIEW, `  ${GOOD}  `, "command");
    expect(violations).toEqual([]);
    expect(reply).toMatchObject({
      status: "drafted",
      text: GOOD,
      ownerEdited: false,
      approvedBy: null,
      approvedAt: null,
      approvedTextHash: null,
      publishedAt: null,
      actionLogId: null,
    });
  });

  it("stores a rule-breaking draft but reports why", () => {
    const { reply, violations } = createDraft(REVIEW, "Sorry, Dana. We'll refund you in full.", "command");
    expect(reply.status).toBe("drafted");
    expect(violations.map((v) => v.rule)).toContain("promise");
  });
});

describe("approveDraft", () => {
  it("owner approval moves drafted to approved and pins the text", () => {
    const approved = approveDraft(drafted(), OWNER, NOW);
    expect(approved.status).toBe("approved");
    expect(approved.approvedBy).toBe("user-1");
    expect(approved.approvedAt).toBe(NOW.toISOString());
    expect(approved.approvedTextHash).toBe(hashReplyText(GOOD));
  });

  it("the system can never approve", () => {
    expect(code(() => approveDraft(drafted(), SYSTEM, NOW))).toBe("not_owner");
  });

  it("refuses a draft that breaks a rule and returns the violations", () => {
    try {
      approveDraft(drafted("Dana, take 20% off your next visit."), OWNER, NOW);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ReplyStateError);
      const err = e as ReplyStateError;
      expect(err.code).toBe("draft_rules");
      expect(err.violations.map((v) => v.rule)).toContain("discount");
    }
  });

  it("cannot approve twice, or approve a skipped or published reply", () => {
    const approved = approveDraft(drafted(), OWNER, NOW);
    expect(code(() => approveDraft(approved, OWNER, NOW))).toBe("invalid_transition");
    expect(code(() => approveDraft(skipDraft(drafted(), OWNER), OWNER, NOW))).toBe("invalid_transition");
    const published = markPublished(approved, "log-1", NOW);
    expect(code(() => approveDraft(published, OWNER, NOW))).toBe("invalid_transition");
  });
});

describe("editDraft", () => {
  it("owner edit rechecks the text and marks it edited", () => {
    const { reply, violations } = editDraft(drafted(), "Thank you, Dana. Glad it is running well.", OWNER);
    expect(reply.status).toBe("drafted");
    expect(reply.ownerEdited).toBe(true);
    expect(violations).toEqual([]);
  });

  it("an edit after approval clears the approval, so it must be approved again", () => {
    const approved = approveDraft(drafted(), OWNER, NOW);
    const { reply } = editDraft(approved, "Thank you, Dana.", OWNER);
    expect(reply.status).toBe("drafted");
    expect(reply.approvedTextHash).toBeNull();
    expect(code(() => assertPublishable(reply))).toBe("not_approved");
    expect(approveDraft(reply, OWNER, NOW).status).toBe("approved");
  });

  it("the system cannot edit, and nobody edits a published or skipped reply", () => {
    expect(code(() => editDraft(drafted(), "x y", SYSTEM))).toBe("not_owner");
    expect(code(() => editDraft(skipDraft(drafted(), OWNER), "Thanks.", OWNER))).toBe("invalid_transition");
    const published = markPublished(approveDraft(drafted(), OWNER, NOW), "log-1", NOW);
    expect(code(() => editDraft(published, "Thanks.", OWNER))).toBe("invalid_transition");
  });
});

describe("skipDraft", () => {
  it("drafted or approved can be skipped, and a skipped reply never posts", () => {
    const fromDrafted = skipDraft(drafted(), OWNER);
    const fromApproved = skipDraft(approveDraft(drafted(), OWNER, NOW), OWNER);
    for (const r of [fromDrafted, fromApproved]) {
      expect(r.status).toBe("rejected");
      expect(r.approvedTextHash).toBeNull();
      expect(code(() => assertPublishable(r))).toBe("not_approved");
    }
  });

  it("only the owner skips, and a published reply cannot be skipped", () => {
    expect(code(() => skipDraft(drafted(), SYSTEM))).toBe("not_owner");
    const published = markPublished(approveDraft(drafted(), OWNER, NOW), "log-1", NOW);
    expect(code(() => skipDraft(published, OWNER))).toBe("invalid_transition");
  });
});

describe("assertPublishable and markPublished", () => {
  it("refuses a drafted reply", () => {
    expect(code(() => assertPublishable(drafted()))).toBe("not_approved");
    expect(code(() => markPublished(drafted(), "log-1", NOW))).toBe("not_approved");
  });

  it("refuses a reply whose text changed after approval without going through editDraft", () => {
    const tampered: ReviewReply = { ...approveDraft(drafted(), OWNER, NOW), text: "Thanks, Dana. Different words." };
    expect(code(() => assertPublishable(tampered))).toBe("approval_stale");
  });

  it("refuses a hand-built approved row with no approver", () => {
    const forged: ReviewReply = { ...drafted(), status: "approved", approvedTextHash: hashReplyText(GOOD) };
    expect(code(() => assertPublishable(forged))).toBe("not_approved");
  });

  it("marks an approved reply published with its action log id", () => {
    const published = markPublished(approveDraft(drafted(), OWNER, NOW), "log-9", NOW);
    expect(published).toMatchObject({ status: "published", actionLogId: "log-9", publishedAt: NOW.toISOString() });
  });
});

describe("publishApprovedReply (fake provider, no Google calls)", () => {
  const grant: ConsentGrant = { id: "grant-r", tenantId: "t1", class: "reviews", grantedAt: NOW, revokedAt: null };

  function setup(live: ConsentGrant | null) {
    const gbp = { replyToReview: vi.fn(async () => undefined) };
    const consent: ConsentStore = {
      liveGrant: vi.fn(async () => live),
      recordAction: vi.fn(async () => ({ actionLogId: "log-r" })),
    };
    return { gbp, consent };
  }

  it("posts the approved text under the reviews grant and records the action", async () => {
    const { gbp, consent } = setup(grant);
    const reply = approveDraft(drafted(), OWNER, NOW);
    const out = await publishApprovedReply({ reply, locationId: "loc-1", gbp, consent, now: NOW });
    expect(gbp.replyToReview).toHaveBeenCalledOnce();
    expect(gbp.replyToReview).toHaveBeenCalledWith({ locationId: "loc-1", reviewId: "rev-1", body: GOOD, consentGrantId: "grant-r" });
    expect(consent.liveGrant).toHaveBeenCalledWith("t1", "reviews");
    expect(consent.recordAction).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: "t1", consentGrantId: "grant-r", class: "reviews", action: "replyToReview", target: "rev-1" }),
    );
    expect(out).toMatchObject({ status: "published", actionLogId: "log-r" });
  });

  it("never calls Google or the consent store for an unapproved reply", async () => {
    const { gbp, consent } = setup(grant);
    for (const reply of [drafted(), skipDraft(drafted(), OWNER)]) {
      await expect(publishApprovedReply({ reply, locationId: "loc-1", gbp, consent, now: NOW })).rejects.toBeInstanceOf(ReplyStateError);
    }
    expect(gbp.replyToReview).not.toHaveBeenCalled();
    expect(consent.liveGrant).not.toHaveBeenCalled();
    expect(consent.recordAction).not.toHaveBeenCalled();
  });

  it("refuses without a live reviews grant, even when approved", async () => {
    const { gbp, consent } = setup(null);
    const reply = approveDraft(drafted(), OWNER, NOW);
    await expect(publishApprovedReply({ reply, locationId: "loc-1", gbp, consent, now: NOW })).rejects.toBeInstanceOf(ConsentError);
    expect(gbp.replyToReview).not.toHaveBeenCalled();
  });

  it("stays approved, not published, when the Google write fails", async () => {
    const { gbp, consent } = setup(grant);
    gbp.replyToReview.mockRejectedValueOnce(new Error("503"));
    const reply = approveDraft(drafted(), OWNER, NOW);
    await expect(publishApprovedReply({ reply, locationId: "loc-1", gbp, consent, now: NOW })).rejects.toThrow("503");
    expect(consent.recordAction).not.toHaveBeenCalled();
    expect(reply.status).toBe("approved");
  });
});
