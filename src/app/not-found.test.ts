import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import NotFound, { metadata } from "./not-found";

/** The 404 page must not set its own robots tag: Next.js adds `noindex` on every 404. */
describe("not-found metadata", () => {
  it("keeps its own title but leaves the robots tag to Next.js", () => {
    expect(metadata.title).toBe("Page not found | CustomerReady");
    expect(metadata.robots).toBeUndefined();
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
