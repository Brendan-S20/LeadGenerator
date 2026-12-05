import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SKIP_TO_CONTENT } from "./copy";
import { portalFixtureBody } from "./portal-fixture";
import { PORTAL_TABS } from "./tabs";
import { PORTAL_CONTENT_ID, PORTAL_CSS } from "./portal-view";

describe("the portal skip link (issue #428)", () => {
  it("is the header's first child on every tab and lands on the tab body", () => {
    for (const t of PORTAL_TABS) {
      const html = renderToStaticMarkup(portalFixtureBody("clear", t.id));
      const header = html.slice(html.indexOf('<header class="portal-top">'));
      expect(header.startsWith(`<header class="portal-top"><a href="#${PORTAL_CONTENT_ID}" class="portal-skip">${SKIP_TO_CONTENT}</a>`)).toBe(true);
      expect(html.match(new RegExp(`id="${PORTAL_CONTENT_ID}"`, "g"))?.length).toBe(1);
      expect(html.indexOf(`id="${PORTAL_CONTENT_ID}"`)).toBeGreaterThan(html.indexOf("</nav>"));
    }
  });

  it("uses the same words as the marketing and sample-site skip links", () => {
    expect(SKIP_TO_CONTENT).toBe("Skip to content");
  });

  it("stays off screen until it has focus", () => {
    expect(PORTAL_CSS).toMatch(/\.portal-top \.portal-skip\{position:absolute;left:-9999px/);
    expect(PORTAL_CSS).toMatch(/\.portal-top \.portal-skip:focus\{left:12px\}/);
  });
});
