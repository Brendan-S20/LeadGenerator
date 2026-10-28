import { describe, expect, it } from "vitest";
import { lifecycleBanner, REFUSAL_TEXT, refusalText } from "./banners";

/** Issue #103: the ops sign-in link refusal says when to try again and never that there is no override. */

describe("rate_limited banner", () => {
  it("with a retry in the redirect, says about N minutes and the limits", () => {
    expect(lifecycleBanner({ life: "refused", code: "rate_limited", slug: "acme-roofing", retry: "7" })).toEqual({
      tone: "bad",
      text: "Refused for acme-roofing (rate_limited). Sign-in link limit reached for this account. Try again in about 7 minutes (1 per 2 minutes, 10 per 24 hours, 30 attempts per 24 hours). Nothing was changed.",
    });
    expect(refusalText("rate_limited", 1)).toContain("Try again in about 1 minute (1 per 2 minutes");
  });

  it("without a valid retry, the fixed line; a retry is never echoed raw", () => {
    for (const retry of [undefined, "", "0", "abc", "99999", "5<script>"]) {
      const banner = lifecycleBanner({ life: "refused", code: "rate_limited", slug: "acme-roofing", ...(retry !== undefined ? { retry } : {}) });
      expect(banner?.text).toContain(REFUSAL_TEXT.rate_limited);
      expect(banner?.text).not.toContain("<script>");
    }
  });

  it("never says there is no override", () => {
    expect(REFUSAL_TEXT.rate_limited).not.toMatch(/override/i);
    expect(refusalText("rate_limited", 30)).not.toMatch(/override/i);
  });

  it("other refusals ignore a retry", () => {
    expect(refusalText("no_recipient", 5)).toBe(REFUSAL_TEXT.no_recipient);
  });

  it("a failed sign-in send says it does not count against the limit", () => {
    expect(lifecycleBanner({ life: "signin_sent", notice: "send_failed", slug: "acme-roofing" })?.text).toBe(
      "The sign-in link to acme-roofing did not send. A failed send does not count against the 10 a day, only toward the 30 attempts a day.",
    );
  });
});
