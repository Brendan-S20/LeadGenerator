import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { FORM_BUTTON, FORM_FINE_PRINT, FORM_HEADING } from "./landing-copy";
import { START_HEADING } from "../start/copy";

/**
 * Issue #39: once START_FORM_LIVE is on, the landing's waitlist form (band
 * 18) is replaced by a link to /start, built only from lines already
 * approved. The flag is flipped here with vi.mock only; the committed
 * constant stays false, and page.test.ts covers the form as it renders today.
 */

vi.mock("@/app/_lib/intake/flag", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/intake/flag")>()),
  START_FORM_LIVE: true,
  WAITLIST_HREF: "/start",
}));

async function render(sent: boolean): Promise<string> {
  const { Landing } = await import("./landing");
  const { landingStateFromEnv } = await import("./landing-conditions");
  return renderToStaticMarkup(createElement(Landing, { state: landingStateFromEnv({ sent }, {}) }));
}

function band(html: string): string {
  const start = html.indexOf('id="get-started"');
  return html.slice(start, html.indexOf("</section>", start));
}

describe("the landing with the start form live", () => {
  it("has no waitlist form and no post to /api/interest anywhere", async () => {
    for (const sent of [false, true]) {
      const html = await render(sent);
      expect(html).not.toContain("/api/interest");
      expect(html).not.toContain('class="interest-form"');
      expect(html).not.toContain('class="interest-sent"');
    }
  });

  it("band 18 links to /start with the approved heading, button and fine print", async () => {
    const section = band(await render(false));
    // Issue #53: the heading is /start's own heading now, so the band does not repeat it as a lead.
    expect(FORM_HEADING).toBe(START_HEADING);
    expect(section).toContain(`<h2 class="np-h1">${FORM_HEADING}</h2>`);
    expect(section).not.toContain('<p class="np-lead">');
    expect(section).toContain(`<a class="np-btn np-btn-on-ink" href="/start">${FORM_BUTTON}</a>`);
    expect(section).toContain(FORM_FINE_PRINT);
  });

  it("the hero button points at /start too", async () => {
    expect(await render(false)).toContain('class="np-btn np-btn-primary hero-cta" href="/start"');
  });

  it("issue #53: no button, heading or pill on the page says waitlist", async () => {
    const html = await render(false);
    expect(html).toContain('href="/start">Get your site started</a>');
    expect(html).not.toMatch(/Join the waitlist/);
  });
});
