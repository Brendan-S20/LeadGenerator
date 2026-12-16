import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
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

/** Issue #809: only a listed pause can stand in for a lost pause; a cancel or held invoice keeps its own link. */
describe("a lost notice beside what needs attention lists", () => {
  const SLUG = "acme-roofing";
  const lostAct = (life: string) => ({ life, notice: "send_failed", slug: SLUG, audit: "failed", lost: "proof" });
  const item = (kind: "pause" | "cancel", slug = SLUG) => ({ slug, kind, notice: "send_failed", at: "2026-09-27T15:00:00.000Z" });

  it.each([
    ["paused", [item("pause")], true],
    ["paused", [item("cancel")], false],
    ["paused", [item("pause", "other-tenant")], false],
    ["paused", [], false],
    ["paused", null, false],
    ["canceled", [item("pause")], false],
    ["canceled", [item("cancel")], false],
    ["held", [item("pause")], false],
  ] as const)("%s beside %j: listed is %s", (life, attention, listed) => {
    const banner = lifecycleBanner(lostAct(life), attention);
    expect(banner?.retry === undefined).toBe(listed);
    expect(banner?.text.includes("NOT listed")).toBe(!listed);
  });

  describe("on the page", () => {
    afterEach(() => {
      vi.doUnmock("@/app/_lib/ops/require-operator");
      vi.doUnmock("@/app/_lib/ops/write-session");
      vi.doUnmock("@/app/_lib/ops/subscriptions");
      vi.doUnmock("@/app/_lib/ops/customer-write");
      vi.resetModules();
    });

    it.each([
      ["paused", false],
      ["canceled", true],
    ])("the page gives the banner its own list: %s beside a listed pause, retry link %s", async (life, link) => {
      vi.resetModules();
      vi.doMock("@/app/_lib/ops/require-operator", () => ({ requireOperator: async () => undefined }));
      vi.doMock("@/app/_lib/ops/write-session", () => ({ currentWriteSession: async () => null }));
      vi.doMock("@/app/_lib/ops/subscriptions", async (original) => ({ ...(await original<object>()), listSubscriptions: async () => [] }));
      vi.doMock("@/app/_lib/ops/customer-write", async (original) => ({ ...(await original<object>()), lifecycleNeedsAttention: async () => [item("pause")] }));
      const { default: Page } = await import("@/app/control/ops/businesses/subscriptions/page");
      const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve(lostAct(life)) }));
      expect(html.includes("lost=proof")).toBe(link);
    });
  });
});
