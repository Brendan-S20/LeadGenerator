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

/** The landing as rendered with `START_FORM_LIVE` set to `live`, and the billing gate at `live` when `billingLive`. */
async function renderWith(live: boolean, billingLive = false, sent = false): Promise<string> {
  vi.resetModules();
  vi.doMock("@/app/_lib/intake/flag", async (orig) => {
    const real = await orig<typeof import("@/app/_lib/intake/flag")>();
    return { ...real, START_FORM_LIVE: live, WAITLIST_HREF: real.waitlistHref(live) };
  });
  const { Landing } = await import("./landing");
  const { landingStateFromEnv } = await import("./landing-conditions");
  const base = landingStateFromEnv({ sent }, {});
  const state = billingLive ? { ...base, gate: "live" as const } : base;
  return renderToStaticMarkup(createElement(Landing, { state }));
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

/** One band of the page by id, so a check on #pricing cannot pass on words elsewhere. */
function band(html: string, id: string): string {
  const at = html.indexOf(`id="${id}"`);
  expect(at, id).toBeGreaterThanOrEqual(0);
  const open = html.lastIndexOf("<section", at);
  return html.slice(open, html.indexOf("</section>", open));
}

function heroLabel(html: string): string | undefined {
  return html.match(/<a class="np-btn np-btn-primary hero-cta" href="[^"]*">([^<]*)<\/a>/)?.[1];
}

function cardLabels(html: string): string[] {
  return [...html.matchAll(/<a class="np-btn np-btn-primary np-btn-block" href="[^"]*">([^<]*)<\/a>/g)].map((m) => m[1] as string);
}

const pillOf = (html: string) => html.match(/<span class="status-pill status-open">([^<]*)<\/span>/)?.[1];

/**
 * Issue #131, Path A: live billing puts "For sale now" on the pricing pill, so
 * the hero, the cards and the #get-started band stop saying waitlist and stop
 * saying we are not building sites. START_FORM_LIVE stays off, so every button
 * still lands on #get-started.
 */
describe("issue #131: the home page with live billing and the start form off", () => {
  it("#pricing pairs For sale now with Request your site, anchored to #get-started", async () => {
    const html = await renderWith(false, true);
    const pricing = band(html, "pricing");
    expect(pillOf(pricing)).toBe("For sale now");
    const labels = cardLabels(pricing);
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(label).toBe("Request your site");
    for (const href of cardHrefs(pricing)) expect(href).toBe("#get-started");
    expect(pricing).not.toMatch(/waitlist/i);
  });

  it("the hero button matches the cards", async () => {
    const html = await renderWith(false, true);
    expect(heroHref(html)).toBe("#get-started");
    expect(heroLabel(html)).toBe("Request your site");
  });

  it.each([false, true])("#get-started (sent %s) asks for a request and never says waitlist or not building", async (sent) => {
    const html = await renderWith(false, true, sent);
    const ask = band(html, "get-started");
    expect(ask).not.toMatch(/waitlist|not building sites|when we can build/i);
    if (sent) {
      expect(ask).toContain("We&#x27;ll email you once about starting your site.");
    } else {
      expect(ask).toContain('<h2 class="np-h1">Request your site</h2>');
      expect(ask).toContain(">Request your site</button>");
      expect(ask).toContain('action="/api/interest"');
    }
  });

  it("with billing not live, the shipped waitlist pairing is unchanged", async () => {
    const html = await renderWith(false, false);
    const pricing = band(html, "pricing");
    expect(pillOf(pricing)).toBe("Waitlist open");
    for (const label of cardLabels(pricing)) expect(label).toBe("Join the waitlist");
    expect(heroLabel(html)).toBe("Join the waitlist");
    expect(band(html, "get-started")).toContain("We&#x27;re not building sites from this form yet.");
  });

  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])("startFormLive %s, billingLive %s: For sale now never sits beside a waitlist button", async (live, billingLive) => {
    const html = await renderWith(live, billingLive);
    const pricing = band(html, "pricing");
    if (pillOf(pricing) === "For sale now") {
      for (const label of cardLabels(pricing)) expect(label).not.toMatch(/waitlist/i);
      expect(heroLabel(html)).not.toMatch(/waitlist/i);
      expect(band(html, "get-started")).not.toMatch(/waitlist/i);
    }
  });
});
