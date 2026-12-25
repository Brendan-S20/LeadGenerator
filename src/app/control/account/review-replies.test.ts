import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OwnerReplyItem, OwnerReplyView } from "@/app/_lib/review-replies/owner";
import { REPLY_CONSENT_WORDING, REPLY_MESSAGES, replyMessage } from "@/app/_lib/review-replies/copy";
import { checkDraft } from "@/lib/reviews/draft-rules";
import { ReviewRepliesSection } from "./review-replies";

/**
 * Issue #69: the /account section, rendered with made-up values. With the
 * flag off the page passes `hidden` and nothing renders.
 */

const noop = async () => {};
const actions = { saveAction: noop, approveAction: noop, skipAction: noop, turnOnAction: noop, turnOffAction: noop };
const html = (view: OwnerReplyView | null, message?: { tone: "ok" | "error"; line: string }) =>
  renderToStaticMarkup(createElement(ReviewRepliesSection, { view, ...actions, message, timeZone: "America/Detroit" }));

const ITEM: OwnerReplyItem = {
  reviewId: "r1",
  reviewer: "Dana Kowalski",
  rating: 5,
  comment: "Fixed our water heater the same day.",
  seen: "seen-version",
  reviewedAt: "2026-11-08T15:00:00.000Z",
  text: "Thank you for your review, Dana.",
  status: "drafted",
  source: "template",
  ownerEdited: false,
  violations: [],
  approvedAt: null,
  publishedAt: null,
};

describe("ReviewRepliesSection", () => {
  const OLD = "Approved. Not posted to Google yet. Change it to approve it again.";
  const UNCONFIRMED = "We may have posted your reply to a Google review, but we couldn't confirm it. Please check your Google Business Profile.";
  const LAPSED = "Drafted replies were turned off after you approved this, so it wasn't posted. Read it again, then approve it if you still want it posted.";
  const AGAIN = "Drafted replies are on. If you approved a reply before turning them off and it wasn't posted, you'll need to approve it again.";
  const escaped = (line: string) => line.replace(/'/g, "&#x27;");
  const one = (item: Partial<OwnerReplyItem>) => html({ kind: "ready", pending: [{ ...ITEM, ...item }], done: [] });

  it("shows the can't-be-confirmed line instead of the approved line", () => {
    const out = one({ status: "approved", held: "unconfirmed" });
    expect(out).toContain(escaped(UNCONFIRMED));
    expect(out).not.toContain(OLD);
  });

  it("shows the lapsed line on a lapsed reply only", () => {
    expect(one({ held: "lapsed" })).toContain(escaped(LAPSED));
    expect(one({})).not.toContain('class="rp-status"');
    expect(one({ status: "approved" })).toContain(OLD);
  });

  it("draws no status line on a reply being posted or already accepted", () => {
    const out = one({ status: "approved", held: "silent" });
    expect(out).not.toContain('class="rp-status"');
    expect(out).not.toContain(OLD);
  });

  it("has the longer turn-on message beside the first-time one", () => {
    expect(replyMessage("consent_on")?.line).toBe("Drafted replies are on.");
    expect(replyMessage("consent_on_again")).toEqual({ tone: "ok", line: AGAIN });
  });

  it("renders nothing when hidden or unread", () => {
    expect(html({ kind: "hidden" })).toBe("");
    expect(html(null)).toBe("");
  });

  it("tells Growth and Foundation it is a Command feature, with no form", () => {
    const out = html({ kind: "unavailable", consentOn: false });
    expect(out).toContain("Command plan");
    expect(out).not.toContain("<form");
  });

  it("keeps the off switch for a downgraded owner whose grant is live, and says why a health practice is left out", () => {
    expect(html({ kind: "unavailable", consentOn: true })).toContain("Turn off drafted replies");
    const health = html({ kind: "health", consentOn: false });
    expect(health).toContain("health practices");
    expect(health).not.toContain("<form");
  });

  it("asks for consent with an unticked, required box and the exact wording", () => {
    const out = html({ kind: "off", wording: REPLY_CONSENT_WORDING });
    expect(out).toContain(REPLY_CONSENT_WORDING.replace(/'/g, "&#x27;"));
    const box = /<input type="checkbox"[^>]*\/>/.exec(out)?.[0] ?? "";
    expect(box).toContain('name="consent"');
    expect(box).toContain('required=""');
    expect(out).not.toMatch(/checked=""/);
  });

  it("shows each draft with the review, an editable reply, Approve, Save and Skip", () => {
    const out = html({ kind: "ready", pending: [ITEM], done: [] });
    expect(out).toContain("Dana Kowalski");
    expect(out).toContain("5 of 5 stars");
    expect(out).toContain("Fixed our water heater the same day.");
    expect(out).toMatch(/<textarea[^>]*name="text"[^>]*>Thank you for your review, Dana\.<\/textarea>/);
    expect(out).toContain(">Approve<");
    expect(out).toContain(">Save changes<");
    expect(out).toContain("Skip, post nothing");
    expect(out).toContain('name="review" value="r1"');
  });

  it("names the broken rules and offers no Approve on an approved reply", () => {
    const broken = { ...ITEM, text: "We'll refund you.", violations: checkDraft("We'll refund you.") };
    expect(html({ kind: "ready", pending: [broken], done: [] })).toContain("Take out the promise or refund.");
    const approved = { ...ITEM, status: "approved" as const, approvedAt: "2026-11-09T15:00:00.000Z" };
    const out = html({ kind: "ready", pending: [approved], done: [] });
    expect(out).toContain("Approved. Not posted to Google yet.");
    expect(out).not.toContain(">Approve<");
  });

  it("lists posted and skipped replies", () => {
    const out = html({
      kind: "ready",
      pending: [],
      done: [
        { ...ITEM, status: "published", publishedAt: "2026-11-09T15:00:00.000Z" },
        { ...ITEM, reviewId: "r2", reviewer: "A Google user", status: "rejected" },
      ],
    });
    expect(out).toContain("Dana Kowalski: posted Nov 9, 2026.");
    expect(out).toContain("A Google user: skipped. Nothing was posted.");
    expect(out).toContain("No reviews are waiting for a reply.");
  });

  it("promises no post, no retry and no connection it cannot confirm", () => {
    const lines = [REPLY_CONSENT_WORDING, ...Object.values(REPLY_MESSAGES).map((m) => m.line)].join("\n");
    expect(lines).not.toMatch(/post it to Google next|We try again|Profile I connected/);
    expect(REPLY_MESSAGES.approved.line).toBe("Approved. Nothing has been posted to Google yet.");
    // Approved by Brendan 2026-12-23. A lost answer from Google can hide a post that landed, so the line never says nothing was posted.
    expect(REPLY_MESSAGES.post_failed.line).toBe(
      "Approved, but we couldn't confirm it posted to Google. Your words are saved, and we'll check and try again. Skip it if you don't want it posted.",
    );
    expect(REPLY_CONSENT_WORDING).toBe(
      "Let CustomerReady draft a reply to each new review on the Google Business Profile I give CustomerReady manager access to. CustomerReady will post a reply on Google, in my business's name, only after I approve its exact words, and will never post a reply I have not approved or replace a reply already on Google. CustomerReady will email me within 48 hours of every reply it posts. I can turn this off at any time from my account.",
    );
    expect(REPLY_CONSENT_WORDING).toContain("Google Business Profile I give CustomerReady manager access to");
  });

  it("shows only fixed message lines, and ignores unknown codes", () => {
    expect(replyMessage("approved")).toEqual(REPLY_MESSAGES.approved);
    expect(replyMessage("<script>")).toBeUndefined();
    expect(replyMessage("toString")).toBeUndefined();
    expect(html({ kind: "ready", pending: [], done: [] }, replyMessage("rules"))).toContain('role="alert"');
  });

  it("carries no dash and no AI tell in any line it can show", () => {
    const all = [
      html({ kind: "unavailable", consentOn: true }),
      html({ kind: "health", consentOn: true }),
      html({ kind: "not_connected" }),
      html({ kind: "error" }),
      html({ kind: "off", wording: REPLY_CONSENT_WORDING }),
      html({ kind: "ready", pending: [ITEM], done: [] }),
      html({ kind: "ready", pending: [{ ...ITEM, held: "unconfirmed" }, { ...ITEM, reviewId: "r2", held: "lapsed" }], done: [] }),
      ...Object.values(REPLY_MESSAGES).map((m) => m.line),
    ].join("\n");
    expect(all).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
    expect(checkDraft(all).filter((v) => v.rule === "ai_tell")).toEqual([]);
  });
});
