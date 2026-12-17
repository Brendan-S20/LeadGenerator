import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { DISCLOSURE_GBP } from "@/lib/render/html";
import {
  FOOTER_DBA_LINE,
  FOOTER_ENTITY_LINE,
  FOOTER_NOT_GOOGLE,
  FOOTER_SERVICE_LINE,
  OPERATOR_ADDRESS_LINE_1,
  OPERATOR_ADDRESS_LINE_2,
  OPERATOR_EMAIL,
  OPERATOR_PHONE,
  OPERATOR_PHONE_HREF,
} from "./landing-copy";
import { ASSUMED_NAME_FILING_RECORDED, CONTACT_INBOX, CONTACT_INBOX_LIVE, contactInbox } from "./launch-flags";
import { footerEntityLines, footerLinks, headerNavItems, MAIN_ID, SITE_CHROME_CSS, SiteFooter, SiteHeader } from "./site-chrome";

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
    // The approved gallery is linked in both responsive menus.
    expect(html).toContain('href="/samples"');
    expect(html.match(/href="\/#pricing"/g)).toHaveLength(2);
  });

  // Issue #422: a page that asks for it gets "Skip to content" as the header's first link.
  it("renders a skip link first only when a page passes skipTo", () => {
    expect(renderToStaticMarkup(createElement(SiteHeader))).not.toContain("np-skip");
    const html = renderToStaticMarkup(SiteHeader({ skipTo: MAIN_ID }));
    expect(html).toMatch(/^<header class="np-header"><a href="#main" class="np-skip">Skip to content<\/a><div class="np-header-row">/);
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

  it("renders KK10-E1, the links, the operator contact and K3-G1, with no DISCLOSURE_GBP", () => {
    expect(ASSUMED_NAME_FILING_RECORDED).toBe(false);
    // KK10-C1: the inbox is proven live since #134, so the default footer carries the inbox block too.
    expect(CONTACT_INBOX_LIVE).toBe(true);
    const html = text(renderToStaticMarkup(createElement(SiteFooter)));
    expect(html).toContain(`<p class="np-footer-line">${FOOTER_ENTITY_LINE}</p>`);
    expect(html).not.toContain("a product of The North");
    expect(html).not.toContain("doing business as");
    expect(html).not.toContain(FOOTER_SERVICE_LINE);
    expect(OPERATOR_EMAIL).toBe(CONTACT_INBOX);
    // #318: the live inbox equals the operator email, so the address renders once, on the operator contact.
    expect(html).not.toContain('class="np-footer-inbox"');
    expect(html.split(`<a href="mailto:${CONTACT_INBOX}">`).length - 1).toBe(1);
    expect(html.split(CONTACT_INBOX).length - 1).toBe(2);
    expect(html).toContain(OPERATOR_ADDRESS_LINE_1);
    expect(html).toContain(OPERATOR_ADDRESS_LINE_2);
    expect(html).toContain(`<a href="${OPERATOR_PHONE_HREF}">${OPERATOR_PHONE}</a>`);
    expect(html).toContain(`<a href="mailto:${OPERATOR_EMAIL}">${OPERATOR_EMAIL}</a>`);
    expect(html).not.toContain(DISCLOSURE_GBP);
    expect(html).not.toContain("np-footer-disclosure");
    expect(html).not.toMatch(/\[[A-Z][A-Z ,]+\]/);
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/samples"');
    // K3-G1 (docs/03, ruling kk3): "It may render now, with the first line and the links."
    expect(html).toContain(`<p class="np-footer-google">${FOOTER_NOT_GOOGLE}</p>`);
    expect(html.indexOf(FOOTER_NOT_GOOGLE)).toBeGreaterThan(html.indexOf("np-footer-links"));
  });

  it("exactly one line carries the suffix, in both states; the brand line never renders without E2", () => {
    const suffixed = (lines: readonly string[]) => lines.filter((l) => l.includes("The North Consulting LLC"));
    expect(footerEntityLines(false)).toEqual([FOOTER_ENTITY_LINE]);
    expect(footerEntityLines(true)).toEqual([FOOTER_SERVICE_LINE, FOOTER_DBA_LINE]);
    expect(suffixed(footerEntityLines(false))).toHaveLength(1);
    expect(suffixed(footerEntityLines(true))).toHaveLength(1);
    const filed = text(renderToStaticMarkup(SiteFooter({ dbaFiled: true })));
    expect(filed).toContain(`<p class="np-footer-line">${FOOTER_SERVICE_LINE}</p>`);
    expect(filed).toContain(`<p class="np-footer-entity">${FOOTER_DBA_LINE}</p>`);
    expect(filed).not.toContain(FOOTER_ENTITY_LINE);
  });

  it("KK10-C1: the inbox renders only with the flag on and a different address, as the one constant, and there is no fallback", () => {
    expect(contactInbox(false)).toBeNull();
    // Committed on since #134; the off state is still proven by injection below.
    expect(contactInbox()).toBe(CONTACT_INBOX);
    expect(contactInbox(true)).toBe(CONTACT_INBOX);
    const on = renderToStaticMarkup(SiteFooter({ inbox: contactInbox(true) }));
    // #318: on, but equal to the operator email, so it is not printed a second time.
    expect(on).not.toContain('class="np-footer-inbox"');
    expect(on.split(CONTACT_INBOX).length - 1).toBe(2);
    // If the inbox ever differs from the operator email, its own line still renders.
    const other = "inbox@example.test";
    const differs = renderToStaticMarkup(SiteFooter({ inbox: other }));
    expect(differs).toContain(`<p class="np-footer-inbox"><a href="mailto:${other}">${other}</a></p>`);
    expect(differs).toContain(`<a href="mailto:${OPERATOR_EMAIL}">${OPERATOR_EMAIL}</a>`);
    const off = renderToStaticMarkup(SiteFooter({ inbox: contactInbox(false) }));
    // Issue #26: the same address is the operator contact, so it shows once there; the inbox block does not.
    expect(OPERATOR_EMAIL).toBe(CONTACT_INBOX);
    expect(off).not.toContain('class="np-footer-inbox"');
    expect(off.split(CONTACT_INBOX).length - 1).toBe(2);
    expect(off).toContain(`<a href="mailto:${OPERATOR_EMAIL}">${OPERATOR_EMAIL}</a>`);
    expect(off).toContain("np-footer-contact");
  });
});

describe("issue #449: the header logo stays readable under forced colours", () => {
  it("puts a light plate behind .np-logo only when forced colours are active", () => {
    const css = SITE_CHROME_CSS.replace(/\s+/g, "");
    const block = css.match(/@media\(forced-colors:active\)\{\.np-logo\{([^}]*)\}\}/);
    expect(block, "forced-colors rule for .np-logo").not.toBeNull();
    const rule = block?.[1] ?? "";
    expect(rule).toContain("forced-color-adjust:none");
    expect(rule).toContain("background:#fff");
    // No padding: under border-box it would shrink the 26px logo.
    expect(rule).not.toContain("padding");
    // The resting logo rule carries no plate.
    expect(css).toMatch(/\.np-logo\{height:26px;width:auto;max-width:52vw;display:block;object-fit:contain;object-position:leftcenter\}/);
  });
});

describe("issue #595: the header logo keeps its shape on a narrow phone", () => {
  it("scales the lockup inside its box instead of squeezing it when the row is short of room", () => {
    const css = SITE_CHROME_CSS.replace(/\s+/g, "");
    const rule = css.match(/\.np-logo\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("object-fit:contain");
    expect(rule).toContain("object-position:leftcenter");
    // The box keeps its height, so the header does not move.
    expect(rule).toContain("height:26px");
  });
});

describe("print", () => {
  it("printed after scrolling, the control header stays at the top instead of landing over the page's text", async () => {
    const { PRODUCT_SURFACE_CSS } = await import("./product-surface");
    const sticky = ".np-header{position:sticky;top:0;";
    const rule = "@media print{.np-header{position:static}}";
    expect(PRODUCT_SURFACE_CSS).toContain(sticky);
    expect(PRODUCT_SURFACE_CSS).toContain(rule);
    expect(PRODUCT_SURFACE_CSS.indexOf(rule)).toBeGreaterThan(PRODUCT_SURFACE_CSS.indexOf(sticky));
  });

  it("issue #825: printed, light text keeps the dark band behind it instead of going pale grey on white", async () => {
    const { PRODUCT_SURFACE_CSS } = await import("./product-surface");
    expect(PRODUCT_SURFACE_CSS).toContain("@media print{.np *{-webkit-print-color-adjust:exact;print-color-adjust:exact}}");
  });
});
