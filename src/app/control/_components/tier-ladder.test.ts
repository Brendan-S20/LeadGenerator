import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openStatusLabel, PRICING_PAGE } from "@/app/_lib/billing/copy";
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

/** Issue #75: once the start form is live and billing is not, the open pill reads Taking requests, never Waitlist open. */
describe("the open pill with START_FORM_LIVE on", () => {
  afterEach(() => {
    vi.doUnmock("@/app/_lib/intake/flag");
    vi.resetModules();
  });

  async function withStartFormLive() {
    vi.resetModules();
    vi.doMock("@/app/_lib/intake/flag", async (orig) => {
      const real = await orig<typeof import("@/app/_lib/intake/flag")>();
      return { ...real, START_FORM_LIVE: true, WAITLIST_HREF: real.waitlistHref(true) };
    });
    const { TierLadder: Ladder } = await import("./tier-ladder");
    const { PricingCompare } = await import("./pricing-compare");
    return { Ladder, PricingCompare };
  }

  it("openStatusLabel picks among the three states", () => {
    expect(openStatusLabel(true, false)).toBe("For sale now");
    expect(openStatusLabel(true, true)).toBe("For sale now");
    expect(openStatusLabel(false, true)).toBe("Taking requests");
    expect(openStatusLabel(false, false)).toBe("Waitlist open");
    expect(PRICING_PAGE.statusTakingRequests).toBe("Taking requests");
  });

  it.each(["test", "live_disabled", "unconfigured"] as const)("gate %s: card and table read Taking requests", async (gate) => {
    const { Ladder, PricingCompare } = await withStartFormLive();
    const card = renderToStaticMarkup(createElement(Ladder, { anchorTo: "/start", compact: true, gate }));
    expect(pill(card)).toBe("Taking requests");
    expect(card).not.toContain("Waitlist open");
    const table = renderToStaticMarkup(createElement(PricingCompare, { gate }));
    expect(table).toContain("Taking requests");
    expect(table).not.toContain("Waitlist open");
  });

  it("gate live: card and table still read For sale now", async () => {
    const { Ladder, PricingCompare } = await withStartFormLive();
    expect(pill(renderToStaticMarkup(createElement(Ladder, { anchorTo: "/start", compact: true, gate: "live" })))).toBe("For sale now");
    const table = renderToStaticMarkup(createElement(PricingCompare, { gate: "live" }));
    expect(table).toContain("For sale now");
    expect(table).not.toContain("Taking requests");
  });
});
