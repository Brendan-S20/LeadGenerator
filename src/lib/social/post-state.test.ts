import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { checkPost } from "./post-rules";
import {
  approvePost,
  assertPublishable,
  autoApprovePost,
  claimPost,
  editPost,
  hashPost,
  markPostFailed,
  markPostPublished,
  newDraft,
  PostStateError,
  retryPost,
  skipPost,
  type SocialPost,
} from "./post-state";
import { DEFAULT_POSTING_MODE, DEFAULT_POSTING_MODE_STATE } from "./posting-mode";

/** Issue #180: the post state machine and the checks every post passes, owner-approved or auto. */

const NOW = new Date("2026-11-11T15:00:00Z");
const LATER = new Date("2026-11-11T16:00:00Z");
const OWNER = { kind: "owner", userId: "acct_1" } as const;
const SYSTEM = { kind: "system" } as const;
const FACTS = BusinessFacts.parse({ tenantId: "00000000-0000-4000-8000-0000000000aa", legalName: "Test Heating LLC", displayName: "Test Heating", phone: "(313) 555-0100", city: "Dearborn", region: "MI", services: [{ name: "Furnace tune-up" }] });
const CTX = { facts: FACTS, now: NOW };
const PHOTO = "5b0c3f0e-8f3e-4c55-9a51-0d3c1c1f7a01";

function draft(over: Partial<Parameters<typeof newDraft>[0]> = {}): SocialPost {
  return newDraft(
    { id: "11111111-1111-4111-8111-111111111111", tenantSlug: "t", channel: "facebook", source: "product", sourceId: "p1", sourceVersion: "1", text: "New in our shop: Furnace filter.", photoMediaId: null, linkUrl: "https://t.example/shop", ...over },
    NOW,
  );
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof PostStateError ? e.code : "other";
  }
  return "none";
};

describe("nothing posts without an approval", () => {
  it("a fresh draft, an edited one and a skipped one all refuse to publish", () => {
    const d = draft();
    expect(code(() => assertPublishable(d, CTX))).toBe("not_approved");
    expect(code(() => claimPost(d, CTX))).toBe("not_approved");
    const approved = approvePost(d, OWNER, CTX);
    const edited = editPost(approved, { text: "Changed.", photoMediaId: null }, OWNER, LATER);
    expect(edited.status).toBe("drafted");
    expect(edited.approvedHash).toBeNull();
    expect(code(() => claimPost(edited, CTX))).toBe("not_approved");
    expect(code(() => claimPost(skipPost(d, OWNER, NOW), CTX))).toBe("not_approved");
  });

  it("only an owner approves; there is no system actor that may", () => {
    expect(code(() => approvePost(draft(), SYSTEM, CTX))).toBe("not_owner");
    expect(code(() => editPost(draft(), { text: "x", photoMediaId: null }, SYSTEM, NOW))).toBe("not_owner");
  });

  it("a text changed behind the approval is refused at publish", () => {
    const approved = approvePost(draft(), OWNER, CTX);
    const tampered = { ...approved, text: "Something else entirely." };
    expect(code(() => assertPublishable(tampered, CTX))).toBe("approval_stale");
    const photoSwapped = { ...approved, photoMediaId: PHOTO };
    expect(code(() => assertPublishable(photoSwapped, CTX))).toBe("approval_stale");
  });

  it("approval records who, when and the hash of exactly what posts", () => {
    const approved = approvePost(draft(), OWNER, { ...CTX, scheduledFor: LATER });
    expect(approved).toMatchObject({ status: "approved", approvalKind: "owner", approvedBy: "acct_1", approvedAt: NOW, scheduledFor: LATER, approvedHash: hashPost(approved) });
    expect(code(() => approvePost(draft(), OWNER, { ...CTX, scheduledFor: NOW }))).toBe("schedule");
  });
});

describe("approve-first is the default, and auto-post only runs under a recorded switch", () => {
  it("a business that never switched cannot auto-approve", () => {
    expect(DEFAULT_POSTING_MODE).toBe("approve");
    expect(code(() => autoApprovePost(draft(), DEFAULT_POSTING_MODE_STATE, CTX))).toBe("not_auto");
    expect(code(() => autoApprovePost(draft(), { mode: "auto", changeId: null, changedAt: null }, CTX))).toBe("not_auto");
  });

  it("auto names the audit row that turned it on, and still runs every check", () => {
    const mode = { mode: "auto", changeId: "change-1", changedAt: NOW } as const;
    const approved = autoApprovePost(draft(), mode, CTX);
    expect(approved).toMatchObject({ status: "approved", approvalKind: "auto", approvedBy: "change-1" });
    expect(code(() => autoApprovePost(draft({ text: "Second to none service." }), mode, CTX))).toBe("checks");
    expect(code(() => autoApprovePost(draft({ channel: "instagram" }), mode, CTX))).toBe("checks");
  });
});

describe("Instagram drafts without a photo cannot be approved", () => {
  it("refuses until a photo is set", () => {
    const ig = draft({ channel: "instagram" });
    try {
      approvePost(ig, OWNER, CTX);
      throw new Error("approved");
    } catch (e) {
      expect(e).toBeInstanceOf(PostStateError);
      expect((e as PostStateError).violations).toContain("photo_required");
    }
    const withPhoto = editPost(ig, { text: ig.text, photoMediaId: PHOTO }, OWNER, NOW);
    expect(approvePost(withPhoto, OWNER, CTX).status).toBe("approved");
  });
});

describe("publishing outcomes", () => {
  it("published keeps the channel's id, link and the action_log row", () => {
    const claimed = claimPost(approvePost(draft(), OWNER, CTX), CTX);
    expect(claimed).toMatchObject({ status: "publishing", attempts: 1 });
    const done = markPostPublished(claimed, { externalId: "1_2", externalUrl: "https://www.facebook.com/1_2", actionLogId: "log-1" }, LATER);
    expect(done).toMatchObject({ status: "published", externalId: "1_2", actionLogId: "log-1", publishedAt: LATER });
  });

  it("a failure with a retry time goes back to approved; without one it shows failed with its reason, and the owner may retry", () => {
    const claimed = claimPost(approvePost(draft(), OWNER, CTX), CTX);
    const later = markPostFailed(claimed, "unavailable", NOW, LATER);
    expect(later).toMatchObject({ status: "approved", scheduledFor: LATER, failure: "unavailable" });
    const failed = markPostFailed(claimed, "reconnect_needed", NOW, null);
    expect(failed).toMatchObject({ status: "failed", failure: "reconnect_needed" });
    const retried = retryPost(failed, OWNER, LATER);
    expect(retried).toMatchObject({ status: "approved", scheduledFor: null, attempts: 0 });
    expect(() => assertPublishable(retried, CTX)).not.toThrow();
    expect(code(() => retryPost({ ...failed, text: "edited behind" }, OWNER, LATER))).toBe("approval_stale");
  });
});

describe("checkPost: content and platform rules", () => {
  const base = { channel: "facebook" as const, text: "We now offer Furnace tune-up.", photoMediaId: null, linkUrl: null };
  it("passes plain owner copy", () => {
    expect(checkPost(base, { facts: FACTS })).toEqual([]);
  });
  it("blocks banned phrases, the long dash, a rating, and an offer the record does not carry", () => {
    expect(checkPost({ ...base, text: "The best tune-up in Dearborn." }, { facts: FACTS })).toContain("phrase");
    expect(checkPost({ ...base, text: "Tune-ups \u2014 book now." }, { facts: FACTS })).toContain("dash");
    expect(checkPost({ ...base, text: "Rated 4.9 stars by 200 neighbors." }, { facts: FACTS })).toContain("rating");
    expect(checkPost({ ...base, text: "Free inspection with every visit." }, { facts: FACTS })).toContain("record");
  });
  it("platform limits: Google length and phone numbers, Instagram photo and hashtags, https links", () => {
    expect(checkPost({ ...base, channel: "google", text: "x ".repeat(800) }, { facts: null })).toContain("too_long");
    expect(checkPost({ ...base, channel: "google", text: "Call (313) 555-0100 today." }, { facts: null })).toContain("phone");
    expect(checkPost({ ...base, channel: "facebook", text: "Call (313) 555-0100 today." }, { facts: null })).not.toContain("phone");
    expect(checkPost({ ...base, channel: "instagram" }, { facts: null })).toContain("photo_required");
    const tags = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(" ");
    expect(checkPost({ ...base, channel: "instagram", photoMediaId: PHOTO, text: `Hi ${tags}` }, { facts: null })).toContain("hashtags");
    expect(checkPost({ ...base, linkUrl: "http://t.example" }, { facts: null })).toContain("link");
    expect(checkPost({ ...base, text: "   " }, { facts: null })).toContain("empty");
  });
});
