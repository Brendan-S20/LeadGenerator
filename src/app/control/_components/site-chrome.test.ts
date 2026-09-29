import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { DISCLOSURE_GBP } from "@/lib/render/html";
import { FOOTER_NOT_GOOGLE } from "./landing-copy";
import { COMPANY_CONTACT, footerLinks, headerNavItems, SiteFooter, SiteHeader } from "./site-chrome";

/**
 * The control host's header and footer, `docs/copy-funnel-spec.md` 12.2 and
 * 12.12. Pinned: the labels, that no link points at a surface whose flag is
 * off, that no bracket ever renders, and the disclosure constant.
 */

function text(html: string): string {
  return html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

describe("header", () => {
  it("12.2's labels in order, Samples only when the gallery serves", () => {
    expect(headerNavItems({ samples: false })).toEqual([
      { label: "Pricing", href: "/#pricing" },
      { label: "Questions", href: "/#questions" },
    ]);
    expect(headerNavItems({ samples: true }).map((i) => i.label)).toEqual(["Samples", "Pricing", "Questions"]);
    expect(headerNavItems({ samples: true })[0]?.href).toBe("/samples");
  });

  it("renders the logo home link, one list per breakpoint, a native Menu and Sign in, with no script and no button", () => {
    const html = renderToStaticMarkup(createElement(SiteHeader));
    expect(html).toContain('href="/" class="np-wordmark" aria-label="CustomerReady, home"');
    expect(html).toContain("<summary>Menu</summary>");
    expect(html).toContain('<a href="/account" class="np-signin">Sign in</a>');
    expect(html).not.toMatch(/<script|<button|onClick/i);
    // Flags off today: no link to the gallery.
    expect(html).not.toContain('href="/samples"');
    expect(html.match(/href="\/#pricing"/g)).toHaveLength(2);
  });
});

describe("footer", () => {
  it("links only what serves: Sign in today, the rest as their flags turn on", () => {
    expect(footerLinks({ samples: false, terms: false, privacy: false })).toEqual([{ label: "Sign in", href: "/account" }]);
    expect(footerLinks({ samples: true, terms: true, privacy: true }).map((l) => l.label)).toEqual([
      "Sample sites",
      "Terms",
      "Privacy",
      "Sign in",
    ]);
  });

  it("renders the first line, the links, K3-G1 and DISCLOSURE_GBP, and no bracket or empty contact while Brendan's facts are unset", () => {
    expect(Object.values(COMPANY_CONTACT).every((v) => v === null)).toBe(true);
    const html = text(renderToStaticMarkup(createElement(SiteFooter)));
    expect(html).toContain('<p class="np-footer-line">CustomerReady, a product of The North.</p>');
    expect(html).toContain(`<p class="np-footer-disclosure">${DISCLOSURE_GBP}</p>`);
    expect(html).not.toContain("np-footer-contact");
    expect(html).not.toMatch(/\[[A-Z][A-Z ,]+\]/);
    expect(html).not.toContain('href="/privacy"');
    expect(html).not.toContain('href="/terms"');
    expect(html).not.toContain('href="/samples"');
    // K3-G1 (docs/03, ruling kk3): "It may render now, with the first line and the links."
    expect(html).toContain(`<p class="np-footer-google">${FOOTER_NOT_GOOGLE}</p>`);
    expect(html.indexOf(FOOTER_NOT_GOOGLE)).toBeGreaterThan(html.indexOf("np-footer-links"));
  });
});
