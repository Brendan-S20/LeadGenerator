import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ClaimNotFound, { metadata } from "./not-found";
import { OPERATOR_EMAIL } from "../../_components/landing-copy";
import { HOME_DESCRIPTION, HOME_TITLE } from "@/app/_lib/page-meta";

/** Issue #502: a bad or old claim link is not a dead end wearing the home page's title and price. */
describe("claim not-found", () => {
  const html = renderToStaticMarkup(createElement(ClaimNotFound));

  it("has its own title and share text, never the home page's or a price", () => {
    const og = metadata.openGraph as { title?: string; description?: string };
    const tw = metadata.twitter as { title?: string; description?: string };
    for (const t of [metadata.title, og.title, tw.title]) {
      expect(t).toBe("Not found here | CustomerReady");
      expect(t).not.toBe(HOME_TITLE);
    }
    for (const d of [metadata.description, og.description, tw.description]) {
      expect(d).toBe("There is no site to claim at this link.");
      expect(d).not.toBe(HOME_DESCRIPTION);
    }
    expect(metadata.referrer).toBe("no-referrer");
  });

  it("keeps its words, with the shared header, skip link and footer", () => {
    expect(html).toContain("There is no site to claim at this link. Check the link, or ask us to resend it.");
    expect(html).toContain('<a href="#main" class="np-skip">Skip to content</a>');
    expect(html).toContain('<main id="main"');
    expect(html).toContain('class="np-footer"');
  });

  it("gives the owner an address to ask for a resend", () => {
    expect(html).toContain(`href="mailto:${OPERATOR_EMAIL}"`);
  });
});
