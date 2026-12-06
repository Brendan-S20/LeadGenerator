import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import GlobalError, { ERROR_DESCRIPTION, ERROR_HEADING, ERROR_TITLE } from "./global-error";
import { HOME_DESCRIPTION, HOME_TITLE } from "./_lib/page-meta";

/**
 * Issue #466: without its own error page a server error on a control page
 * showed Next's fallback: empty tab title, no `lang`, no heading, and the raw
 * "Application error … see the server logs" line.
 */
describe("global error page", () => {
  const html = renderToStaticMarkup(
    createElement(GlobalError, { error: Object.assign(new Error("x"), { digest: "1" }), reset: () => {} }),
  );

  it("declares the page language", () => {
    expect(html).toMatch(/^<html lang="en">/);
  });

  it("has its own title and description, not the home page's", () => {
    expect(html).toContain(`<title>${ERROR_TITLE}</title>`);
    expect(html).toContain(`<meta name="description" content="${ERROR_DESCRIPTION}"/>`);
    expect(ERROR_TITLE).not.toBe(HOME_TITLE);
    expect(ERROR_DESCRIPTION).not.toBe(HOME_DESCRIPTION);
  });

  it("has one h1 inside main, a way home and a retry", () => {
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toMatch(new RegExp(`<main id="main">.*<h1 class="np-h1">${ERROR_HEADING}</h1>.*</main>`, "s"));
    expect(html).toContain('<a href="/">Back to CustomerReady</a>');
    expect(html).toContain('<button type="button" class="ge-retry">Try again</button>');
  });

  it("states no price and shows no server detail", () => {
    for (const s of [ERROR_TITLE, ERROR_DESCRIPTION, html]) expect(s).not.toContain("$");
    expect(html).not.toContain("Application error");
    expect(html).not.toContain("Digest");
  });
});
