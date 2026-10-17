import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * One waitlist, not two (Product review of #29, gate 3): the hero button and
 * the Foundation card point at the same place, `WAITLIST_HREF`, with
 * `START_FORM_LIVE` off and on.
 */

afterEach(() => {
  vi.doUnmock("@/app/_lib/intake/flag");
  vi.resetModules();
});

/** The landing as rendered with `START_FORM_LIVE` set to `live`. */
async function renderWith(live: boolean): Promise<string> {
  vi.resetModules();
  vi.doMock("@/app/_lib/intake/flag", async (orig) => {
    const real = await orig<typeof import("@/app/_lib/intake/flag")>();
    return { ...real, START_FORM_LIVE: live, WAITLIST_HREF: real.waitlistHref(live) };
  });
  const { Landing } = await import("./landing");
  const { landingStateFromEnv } = await import("./landing-conditions");
  return renderToStaticMarkup(createElement(Landing, { state: landingStateFromEnv({ sent: false }, {}) }));
}

function heroHref(html: string): string | undefined {
  return html.match(/<a class="np-btn np-btn-primary hero-cta" href="([^"]*)"/)?.[1];
}

function cardHrefs(html: string): string[] {
  return [...html.matchAll(/<a class="np-btn np-btn-primary np-btn-block" href="([^"]*)"/g)].map((m) => m[1] as string);
}

describe("the landing's waitlist buttons", () => {
  it.each([
    [false, "#get-started"],
    [true, "/start"],
  ])("with START_FORM_LIVE %s, the hero and the Foundation card both go to %s", async (live, href) => {
    const html = await renderWith(live);
    expect(heroHref(html)).toBe(href);
    const cards = cardHrefs(html);
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card).toBe(href);
  });
});
