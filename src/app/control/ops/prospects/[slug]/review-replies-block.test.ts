import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { opsReplyView } from "@/app/_lib/review-replies/ops";
import { connected, ACCOUNT_URL, NOW, SLUG } from "@/app/_lib/review-replies/testing";
import { draftNewReplies } from "@/app/_lib/review-replies/drafts";
import { ReviewRepliesBlock } from "./review-replies-block";

/** Issue #69: the operator's read-only view of a tenant's review replies. */

describe("ReviewRepliesBlock", () => {
  it("says the feature is off and reads nothing while the flag is false", async () => {
    const view = await opsReplyView(SLUG);
    expect(view).toEqual({ kind: "off" });
    expect(renderToStaticMarkup(createElement(ReviewRepliesBlock, { view }))).toContain("REVIEW_REPLIES_LIVE is false");
  });

  it("shows our rows read only, with no form, no button, and no review or reviewer name", async () => {
    const { gbpStore, replies, connection } = await connected();
    await draftNewReplies(
      { connection, tier: "command", pack: "trades_replacement", businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: ACCOUNT_URL },
      { enabled: true, gbpStore, replies, now: () => NOW },
    );
    const view = await opsReplyView(SLUG, { enabled: true, gbpStore, replies });
    expect(view).toMatchObject({ kind: "read", counts: { drafted: 2, approved: 0, published: 0, rejected: 0 } });
    const out = renderToStaticMarkup(createElement(ReviewRepliesBlock, { view }));
    expect(out).toContain("Review replies");
    // 15:00 UTC is 10:00 AM in Eastern (EST), the operator console's zone (#248).
    expect(out).toContain("on since Nov 10, 10:00 AM ET");
    expect(out).not.toContain("UTC");
    expect(out).not.toMatch(/<form|<button|<input|<textarea/);
    for (const content of ["Kowalski", "water heater", "Late by an hour", "A Google user"]) expect(out).not.toContain(content);
  });
});
