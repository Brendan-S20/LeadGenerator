import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { anchorButtonLabel, openStatusLabel, PRICING_PAGE, WAITLIST_BUTTON_SALE } from "@/app/_lib/billing/copy";
import { TIERS } from "@/lib/providers/billing";
import { PricingCompare } from "./pricing-compare";
import { TIER_NOT_FOR_SALE, TierLadder } from "./tier-ladder";

/** Product review on PR #28, item 10: Foundation's pill matches the button beside it. */

const pill = (html: string) => html.match(/<span class="status-pill status-open">([^<]*)<\/span>/)?.[1];

describe("TierLadder: the Foundation pill", () => {
  it("names are pinned for the sibling PR", () => {
    expect(PRICING_PAGE.statusOpen).toBe("Waitlist open");
    expect(PRICING_PAGE.statusForSale).toBe("Open");
  });

  it("the landing's anchor reads Taking requests with the start form on (Waitlist open is the flag-off side, below)", () => {
    const html = renderToStaticMarkup(createElement(TierLadder, { anchorTo: "/start", compact: true }));
    expect(pill(html)).toBe("Taking requests");
    expect(html).not.toContain("Waitlist open");
    expect(html).not.toContain("Open now");
  });

  it("a real Choose button that posts to checkout (/account) reads Open", () => {
    const html = renderToStaticMarkup(createElement(TierLadder, { onAction: async () => undefined }));
    expect(pill(html)).toBe("Open");
    expect(html).toContain('type="submit"');
  });

  it("no button at all is never Open", () => {
    expect(pill(renderToStaticMarkup(createElement(TierLadder, {})))).toBe("Taking requests");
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

/**
 * Issue #131, Path A: the anonymous anchor's button reads the same two inputs
 * as its pill, so "For sale now" never sits beside "Join the waitlist". The
 * anchor still goes to #get-started while the start form is off.
 */
describe("issue #131: pill and anchor button pair on every billingLive x startFormLive", () => {
  afterEach(() => {
    vi.doUnmock("@/app/_lib/intake/flag");
    vi.resetModules();
  });

  async function ladderWith(startFormLive: boolean) {
    vi.resetModules();
    vi.doMock("@/app/_lib/intake/flag", async (orig) => {
      const real = await orig<typeof import("@/app/_lib/intake/flag")>();
      return { ...real, START_FORM_LIVE: startFormLive, WAITLIST_HREF: real.waitlistHref(startFormLive) };
    });
    return (await import("./tier-ladder")).TierLadder;
  }

  const anchors = (html: string) =>
    [...html.matchAll(/<a class="np-btn np-btn-primary np-btn-block" href="([^"]*)">([^<]*)<\/a>/g)].map((m) => ({ href: m[1], label: m[2] }));

  it("anchorButtonLabel covers the four states", () => {
    expect(anchorButtonLabel(true, false)).toBe(WAITLIST_BUTTON_SALE);
    expect(WAITLIST_BUTTON_SALE).toBe("Request your site");
    expect(anchorButtonLabel(false, false)).toBe("Join the waitlist");
    expect(anchorButtonLabel(true, true)).toBe("Get your site started");
    expect(anchorButtonLabel(false, true)).toBe("Get your site started");
  });

  it.each([
    [true, false, "For sale now", "Request your site", "#get-started"],
    [false, false, "Waitlist open", "Join the waitlist", "#get-started"],
    [true, true, "For sale now", "Get your site started", "/start"],
    [false, true, "Taking requests", "Get your site started", "/start"],
  ] as const)("billingLive %s, startFormLive %s: pill %s, button %s to %s", async (billingLive, startFormLive, pillText, label, href) => {
    const Ladder = await ladderWith(startFormLive);
    const gates = billingLive ? (["live"] as const) : (["unconfigured", "test", "live_disabled"] as const);
    for (const gate of gates) {
      const html = renderToStaticMarkup(createElement(Ladder, { anchorTo: href, compact: true, gate }));
      expect(pill(html), gate).toBe(pillText);
      const found = anchors(html);
      expect(found.length, gate).toBeGreaterThan(0);
      for (const a of found) expect(a, gate).toEqual({ href, label });
      // Issue #476: each button that opens /start says sending the form is free; no other state has that form.
      const notes = html.split("Sending the form is free. You pay only if you want the site.").length - 1;
      expect(notes, gate).toBe(startFormLive ? found.length : 0);
    }
  });

  it("For sale now never sits beside a waitlist button, in any state", async () => {
    for (const startFormLive of [false, true]) {
      const Ladder = await ladderWith(startFormLive);
      for (const gate of ["unconfigured", "test", "live_disabled", "live"] as const) {
        const html = renderToStaticMarkup(createElement(Ladder, { anchorTo: "#get-started", compact: true, gate }));
        if (pill(html) !== "For sale now") continue;
        for (const a of anchors(html)) expect(a.label, `${gate} ${startFormLive}`).not.toMatch(/waitlist/i);
      }
    }
  });
});

/** Issue #72: no card, button or column header calls a plan Coming soon. Issue #625: Growth and Command read the not-for-sale label instead. */
describe("issue #72: no plan reads Coming soon", () => {
  it("issue #625: Growth and Command are off sale, and the not-for-sale label never promises a date", () => {
    expect(TIERS.map((t) => [t.id, t.available])).toEqual([
      ["foundation", true],
      ["growth", false],
      ["command", false],
    ]);
    expect(TIER_NOT_FOR_SALE).toBe("Not for sale yet");
    expect(TIER_NOT_FOR_SALE).not.toMatch(/coming|soon|planned/i);
  });

  it("issue #625: the ladder and the compare table mark only Growth and Command not for sale, never Coming soon, with no way to buy them", () => {
    const html = [
      renderToStaticMarkup(createElement(TierLadder, {})),
      renderToStaticMarkup(createElement(TierLadder, { anchorTo: "#get-started", compact: true })),
      renderToStaticMarkup(createElement(TierLadder, { onAction: () => {} })),
      renderToStaticMarkup(createElement(PricingCompare, {})),
    ].join("");
    expect(html).not.toMatch(/coming soon/i);
    expect(html).not.toMatch(/name="tier" value="(growth|command)"/);
    expect(html).toContain(`<span class="pc-status">${TIER_NOT_FOR_SALE}</span>`);
    for (const tier of TIERS) {
      expect(html).toContain(`data-tier="${tier.id}"`);
      const card = html.slice(html.indexOf(`data-tier="${tier.id}"`), html.indexOf("</li>", html.indexOf(`data-tier="${tier.id}"`)));
      if (tier.available) expect(card).not.toContain(TIER_NOT_FOR_SALE);
      else {
        expect(card).toContain(`<span class="status-pill soon-pill">${TIER_NOT_FOR_SALE}</span>`);
        expect(card).toMatch(/class="[^"]*tier-unavailable" disabled/);
        expect(card).not.toMatch(/<a |<form/);
      }
    }
  });
});

/** The approved label, 2026-12-21: "Not for sale yet" on Growth and Command, and Foundation keeps its open label. */
describe("the not-for-sale label reads 'Not for sale yet'", () => {
  it("is on Growth and Command, in the card pill, the disabled button and the compare column, and never on Foundation", () => {
    const ladder = renderToStaticMarkup(createElement(TierLadder, { anchorTo: "#get-started", compact: true }));
    const card = (id: string) => ladder.slice(ladder.indexOf(`data-tier="${id}"`), ladder.indexOf("</li>", ladder.indexOf(`data-tier="${id}"`)));
    for (const id of ["growth", "command"]) {
      expect(card(id)).toContain('<span class="status-pill soon-pill">Not for sale yet</span>');
      expect(card(id).match(/Not for sale yet/g)).toHaveLength(2);
      expect(card(id)).not.toMatch(/Not for sale(?! yet)/);
    }
    expect(card("foundation")).not.toMatch(/Not for sale/);
    const compare = renderToStaticMarkup(createElement(PricingCompare, {}));
    expect(compare.match(/<span class="pc-status">Not for sale yet<\/span>/g)).toHaveLength(2);
    expect(compare).not.toMatch(/Not for sale(?! yet)/);
  });
});

/** Issue #447: on a 768px tablet the one-word plan name and the no-wrap pill overflowed the card; the heading row wraps instead. */
describe("issue #447: the plan heading row wraps", () => {
  it("lets the status pill drop under the plan name when they don't fit", () => {
    const html = renderToStaticMarkup(createElement(TierLadder, { anchorTo: "/start", compact: true }));
    const rule = html.match(/\.tier-heading\{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("flex-wrap:wrap");
    expect(html).toMatch(/\.status-pill\{[^}]*white-space:nowrap/);
  });
});
