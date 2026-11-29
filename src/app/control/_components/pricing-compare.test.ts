import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PricingCompare } from "./pricing-compare";

/**
 * The marketing header stays on screen (product-surface: sticky, top 0, 65px,
 * z-index 5). The compare header has to stick below it, or a visitor scrolling
 * the price table sees three "For sale now" pills and no plan name.
 */
describe("the compare table header clears the site header", () => {
  it("sticks 65px down, under the site header, and the narrow rule does not put it back at the top", () => {
    const html = renderToStaticMarkup(createElement(PricingCompare));
    expect(html).toContain(".pc-table thead th{position:sticky;top:65px;");
    expect(html).not.toContain("position:sticky;top:0");
    const narrow = html.slice(html.indexOf("@media (max-width:640px)"));
    expect(narrow).toContain(".pc-table thead th{padding:14px 2px;vertical-align:top}");
    expect(narrow).not.toContain("top:0");
  });
});
