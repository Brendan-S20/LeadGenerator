import { describe, expect, it } from "vitest";
import { renderPostPublishedEmail } from "./post-published-email";

const INPUT = { businessName: "Woodward Plumbing", publishedAt: new Date("2026-11-12T15:00:00Z"), siteOrigin: "https://customerready.test" };

const body = (approval: string) =>
  `Hi,

On Thursday, November 12, we published a post on the Google Business Profile for Woodward Plumbing. ${approval}

You can read it under "Post history", and turn posting off at any time, here: https://customerready.test/account/social/posts

Turning posting off stops new posts to every account you connected. Posts already up stay up until you delete them.
`;

describe("the published post email (wording only)", () => {
  it.each([
    ["owner", "You approved this post."],
    ["auto_post", "Your auto-post setting approved this post."],
  ] as const)("reads exactly as approved for %s", (approvedBy, sentence) => {
    expect(renderPostPublishedEmail({ ...INPUT, approvedBy })).toEqual({
      subject: "We published a post on Google for Woodward Plumbing",
      text: body(sentence),
    });
  });

  it("adds the year only when the email is written in a later one", () => {
    const { text } = renderPostPublishedEmail({ ...INPUT, approvedBy: "owner", now: new Date("2027-01-05T15:00:00Z") });
    expect(text).toContain("On Thursday, November 12, 2026, we published");
  });

  it("refuses a name with a line break, an unknown approver and a plain http link", () => {
    expect(() => renderPostPublishedEmail({ ...INPUT, businessName: "Woodward\nBcc: x", approvedBy: "owner" })).toThrow("one plain line");
    expect(() => renderPostPublishedEmail({ ...INPUT, approvedBy: "toString" as "owner" })).toThrow("approvedBy");
    expect(() => renderPostPublishedEmail({ ...INPUT, approvedBy: "owner", siteOrigin: "http://customerready.test" })).toThrow("https");
  });
});
