import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { THEME_IDS } from "@/lib/design/themes";
import { renderSite } from "./html";

/**
 * KK7-F1: a free offer's conditions sit at the outset of the offer.
 * 16 CFR 251.1(c). When the confirmed record carries the pack's offer kind
 * with terms, the renderer draws those terms, verbatim and escaped, in their
 * own visible element directly after every action that draws the free label.
 * With no terms on the record nothing changes, byte for byte.
 */

const TERMS = "For homes within 20 miles of Dearborn.";

const base = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  legalName: "Vandenberg Roofing LLC",
  displayName: "Vandenberg Roofing",
  phone: "(313) 884-0142",
  city: "Grosse Pointe Woods",
  region: "MI",
  services: [{ name: "Roof replacement" }],
};

/* trades_replacement: the neutral primary is "Get My Estimate", the offer
   label "Get My Free Estimate", kind "estimate". */
const plan = (theme: (typeof THEME_IDS)[number] = "ironwood") =>
  SitePlan.parse({
    tone: "plainspoken",
    theme,
    pack: "trades_replacement",
    pages: [{ path: "/", title: "Roofing", navLabel: "Home", purpose: "Home", sections: ["hero", "cta"] }],
  });

const page = (free: string) =>
  SitePage.parse({
    path: "/",
    title: "Roofing in Grosse Pointe Woods",
    metaDescription: "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a crew working since 1998.",
    sections: [
      {
        kind: "hero",
        heading: "Roofing on the east side",
        actions: [
          { label: free, href: "/contact", kind: "form" },
          { label: "Call (313) 884-0142", href: "tel:+13138840142", kind: "call" },
        ],
      },
      {
        kind: "cta",
        heading: "Roof leaking, or just old?",
        actions: [
          { label: "Call (313) 884-0142", href: "tel:+13138840142", kind: "call" },
          { label: free, href: "/contact", kind: "form" },
        ],
      },
    ],
  });

const render = (facts: Record<string, unknown>, free = "Get My Free Estimate", theme?: (typeof THEME_IDS)[number]) =>
  renderSite({
    facts: BusinessFacts.parse({ ...base, ...facts }),
    plan: plan(theme),
    pages: [page(free)],
    activePath: "/",
    siteUrl: "https://example.test",
  });

const withTerms = (terms: string) => ({ freeOffers: [{ kind: "estimate", terms }] });

describe("free offer terms beside the primary action (KK7-F1)", () => {
  it("draws the terms immediately after the free action, inside its action group, in every band", () => {
    const html = render(withTerms(TERMS));
    const plate = `<span>Get My Free Estimate</span></a><p class="offer-terms">${TERMS}</p></div>`;
    expect(html.split(plate)).toHaveLength(3);
    const free = (v: string) =>
      `<div class="offer"><a class="btn ${v} act-form" href="/contact"><span>Get My Free Estimate</span></a><p class="offer-terms">${TERMS}</p></div>`;
    const call = (v: string) => `<a class="btn ${v} act-call" href="tel:+13138840142"><span>Call (313) 884-0142</span></a>`;
    /* The hero leads with the offer; the closing band leads with the call. */
    expect(html).toContain(`<div class="actions">${free("solid")}${call("ghost")}</div>`);
    expect(html).toContain(`<div class="actions">${call("solid")}${free("ghost")}</div>`);
    /* Visible text: not a tooltip, not collapsed, not hidden from anyone. */
    expect(html).not.toMatch(/title="[^"]*Dearborn/);
    expect(html).not.toMatch(/aria-label="[^"]*Dearborn/);
    expect(html).not.toContain("<details");
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    expect(css).toContain(".offer-terms{");
    expect(css).not.toMatch(/\.offer-terms\{[^}]*(display:none|visibility:hidden|font-size:(?:[0-9]|1[0-3])px)/);
  });

  it("never attaches the terms to an action that does not carry the free label", () => {
    const html = render(withTerms(TERMS));
    expect(html).not.toMatch(/Call \(313\) 884-0142<\/span><\/a><p class="offer-terms">/);
  });

  it("matches the free label without regard to case or spacing", () => {
    const html = render(withTerms(TERMS), "  get my FREE   estimate ");
    expect(html.split(`<p class="offer-terms">${TERMS}</p>`)).toHaveLength(3);
  });

  it("escapes the recorded terms", () => {
    const html = render(withTerms(`Homes <b>only</b> & "one" per <script>x</script>`));
    expect(html).toContain(
      '<p class="offer-terms">Homes &lt;b&gt;only&lt;/b&gt; &amp; &quot;one&quot; per &lt;script&gt;x&lt;/script&gt;</p>',
    );
    expect(html).not.toContain("<script>x</script>");
  });

  it("draws nothing when the record has no terms, no offer, or another kind of offer", () => {
    const plain = render({});
    for (const facts of [{ freeOffers: [{ kind: "estimate" }] }, { freeOffers: [{ kind: "estimate", terms: "   " }] }, { freeOffers: [{ kind: "inspection", terms: TERMS }] }]) {
      const html = render(facts);
      expect(html).not.toContain("offer-terms");
      expect(html).not.toContain('class="offer"');
      /* Byte for byte the page without an offer. */
      expect(html).toBe(plain);
    }
  });

  it("draws nothing when no action carries the free label", () => {
    const html = render(withTerms(TERMS), "Get My Estimate");
    expect(html).not.toContain("offer-terms");
    expect(html).not.toContain(TERMS);
  });

  it("draws the plate in every theme", () => {
    for (const theme of THEME_IDS) {
      const html = render(withTerms(TERMS), "Get My Free Estimate", theme);
      expect(html.split(`<p class="offer-terms">${TERMS}</p>`), theme).toHaveLength(3);
    }
  });
});
