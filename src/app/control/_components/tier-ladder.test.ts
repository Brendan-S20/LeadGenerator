import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PRICING_PAGE } from "@/app/_lib/billing/copy";
import { TierLadder } from "./tier-ladder";

/** Product review on PR #28, item 10: Foundation's pill matches the button beside it. */

const pill = (html: string) => html.match(/<span class="status-pill status-open">([^<]*)<\/span>/)?.[1];

describe("TierLadder: the Foundation pill", () => {
  it("names are pinned for the sibling PR", () => {
    expect(PRICING_PAGE.statusOpen).toBe("Waitlist open");
    expect(PRICING_PAGE.statusForSale).toBe("Open");
  });

  it("the landing's waitlist anchor reads Waitlist open", () => {
    const html = renderToStaticMarkup(createElement(TierLadder, { anchorTo: "#get-started", compact: true }));
    expect(pill(html)).toBe("Waitlist open");
    expect(html).not.toContain("Open now");
  });

  it("a real Choose button that posts to checkout (/account) reads Open", () => {
    const html = renderToStaticMarkup(createElement(TierLadder, { onAction: async () => undefined }));
    expect(pill(html)).toBe("Open");
    expect(html).toContain('type="submit"');
  });

  it("no button at all is never Open", () => {
    expect(pill(renderToStaticMarkup(createElement(TierLadder, {})))).toBe("Waitlist open");
  });
});
