import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import NotFound, { metadata } from "./not-found";
import { HOME_DESCRIPTION } from "./_lib/page-meta";

/** The 404 page must not set its own robots tag: Next.js adds `noindex` on every 404. */
describe("not-found metadata", () => {
  it("keeps its own title but leaves the robots tag to Next.js", () => {
    expect(metadata.title).toBe("Page not found | CustomerReady");
    expect(metadata.robots).toBeUndefined();
  });
});

/** Issue #464: the 404's share text is its own, not the home page's $149 pitch. */
describe("not-found share text", () => {
  const og = metadata.openGraph as { description?: string };
  const tw = metadata.twitter as { card?: string; description?: string };

  it("uses the page's own first sentence for description, og and X", () => {
    expect(metadata.description).toBe("There is nothing at this address.");
    expect(og.description).toBe("There is nothing at this address.");
    expect(tw.description).toBe("There is nothing at this address.");
  });

  it("never carries the home description or a price", () => {
    for (const d of [metadata.description, og.description, tw.description]) {
      expect(d).not.toBe(HOME_DESCRIPTION);
      expect(String(d)).not.toContain("$");
    }
  });

  it("keeps the large X card and sets no canonical or og:url", () => {
    expect(tw.card).toBe("summary_large_image");
    expect(metadata.alternates).toBeUndefined();
    expect((metadata.openGraph as { url?: string }).url).toBeUndefined();
  });
});

/** Issue #400: the 404 wears the product surface and the shared header and footer, words unchanged. */
describe("not-found page", () => {
  const html = renderToStaticMarkup(createElement(NotFound));

  it("renders inside the product surface with the shared header and footer", () => {
    expect(html).toMatch(/^<div class="np">/);
    expect(html).toContain('class="np-header"');
    expect(html).toContain('class="np-footer"');
    expect(html).toContain('<h1 class="np-h1">Page not found</h1>');
  });

  it("has a skip link that lands on its main (#422)", () => {
    expect(html).toContain('<a href="#main" class="np-skip">Skip to content</a>');
    expect(html).toContain('<main id="main">');
  });

  it("drops the bare inline system-ui style", () => {
    expect(html).not.toContain("system-ui");
  });

  it("keeps its words and both links", () => {
    expect(html).toContain("There is nothing at this address.");
    expect(html).toContain('<a href="/">Back to CustomerReady</a>');
    expect(html).toContain('<a href="/account">/account</a>');
  });
});
