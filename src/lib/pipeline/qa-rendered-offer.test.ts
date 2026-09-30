import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan, type Action } from "@/lib/schemas/site";
import { THEME_IDS } from "@/lib/design/themes";
import { renderSite } from "@/lib/render/html";
import { gateRenderedSite, type RenderedGateContext } from "./qa-rendered";

/**
 * KK7-F1 on the served bytes. 16 CFR 251.1(c) puts a free offer's conditions
 * "at the outset of the offer". The renderer draws the record's terms in a
 * `<p class="offer-terms">` directly after every action carrying the free
 * label; this gate proves it on the HTML, so a render that drops, rewords or
 * misplaces the terms fails, and so does a section that names the offer with
 * no terms drawn in it.
 */

const TERMS = "For homes within 20 miles of Dearborn.";
const FREE = "Get My Free Estimate";

const facts = (extra: Record<string, unknown> = {}) =>
  BusinessFacts.parse({
    tenantId: "11111111-1111-4111-8111-111111111111",
    legalName: "Vandenberg Roofing LLC",
    displayName: "Vandenberg Roofing",
    phone: "(313) 884-0142",
    city: "Grosse Pointe Woods",
    region: "MI",
    services: [{ name: "Roof replacement" }],
    ...extra,
  });
const withTerms = facts({ freeOffers: [{ kind: "estimate", terms: TERMS }] });

const plan = (theme: (typeof THEME_IDS)[number] = "ironwood") =>
  SitePlan.parse({
    tone: "plainspoken",
    theme,
    pack: "trades_replacement",
    pages: [{ path: "/", title: "Roofing", navLabel: "Home", purpose: "Home", sections: ["hero", "services", "cta"] }],
  });

const call: Action = { label: "Call (313) 884-0142", href: "tel:+13138840142", kind: "call" };
const free: Action = { label: FREE, href: "/contact", kind: "form" };

const page = (opts: { heroActions?: Action[]; servicesHeading?: string } = {}) =>
  SitePage.parse({
    path: "/",
    title: "Roofing in Grosse Pointe Woods",
    metaDescription: "Roof replacement and repair in Grosse Pointe Woods, Michigan, with a written price before work starts.",
    sections: [
      { kind: "hero", heading: "Roofing on the east side", actions: opts.heroActions ?? [free, call] },
      { kind: "services", heading: opts.servicesHeading ?? "Roof replacement", body: "Tear off, deck check and a new roof." },
      { kind: "cta", heading: "Roof leaking, or just old?", actions: [call, free] },
    ],
  });

const render = (f: BusinessFacts, p: SitePage = page(), theme?: (typeof THEME_IDS)[number]) =>
  renderSite({ facts: f, plan: plan(theme), pages: [p], activePath: "/", siteUrl: "https://example.test" });

const ctxFor = (f: BusinessFacts): RenderedGateContext => ({ siteUrl: "https://example.test", pack: "trades_replacement", facts: f });
const kk7 = (html: string, ctx: RenderedGateContext) =>
  gateRenderedSite([{ path: "/", html }], ctx).filter((x) => x.rule.startsWith("KK7-F1"));

const PLATE = `<p class="offer-terms">${TERMS}</p>`;

describe("rendered gate: free-offer terms beside the free action (KK7-F1)", () => {
  it("passes the renderer's own output in every theme", () => {
    for (const theme of THEME_IDS) {
      const html = render(withTerms, page(), theme);
      expect(html.split(PLATE), theme).toHaveLength(3);
      expect(kk7(html, ctxFor(withTerms)), theme).toEqual([]);
    }
  });

  it("planted: a render without the terms element fails at every free action", () => {
    const html = render(withTerms).split(PLATE).join("");
    const found = kk7(html, ctxFor(withTerms));
    expect(found.filter((x) => x.rule === "KK7-F1 offer-terms-missing")).toHaveLength(2);
  });

  it("planted: reworded, cut or padded terms fail", () => {
    for (const planted of ["For homes within 25 miles of Dearborn.", "For homes within 20 miles", `${TERMS} Some limits apply.`]) {
      const html = render(withTerms).split(PLATE).join(`<p class="offer-terms">${planted}</p>`);
      expect(kk7(html, ctxFor(withTerms)).map((x) => x.rule), planted).toContain("KK7-F1 offer-terms-missing");
    }
  });

  it("planted: terms that do not directly follow the free action fail", () => {
    const base = render(withTerms);
    // Something drawn between the button and its terms.
    const apart = base.split(`</a>${PLATE}`).join(`</a><span>Call today</span>${PLATE}`);
    const found = kk7(apart, ctxFor(withTerms)).map((x) => x.rule);
    expect(found).toContain("KK7-F1 offer-terms-missing");
    expect(found).toContain("KK7-F1 offer-terms-unplaced");
  });

  it("planted: a terms element beside any other action, or on a record with no terms, fails", () => {
    const html = render(withTerms).replace("<span>Call (313) 884-0142</span></a>", `<span>Call (313) 884-0142</span></a>${PLATE}`);
    expect(kk7(html, ctxFor(withTerms)).map((x) => x.rule)).toContain("KK7-F1 offer-terms-unplaced");
    expect(kk7(render(withTerms), ctxFor(facts())).map((x) => x.rule)).toContain("KK7-F1 offer-terms-unplaced");
  });

  it("fails closed: a page drawing terms, gated with no record, fails", () => {
    const found = kk7(render(withTerms), { siteUrl: "https://example.test" });
    expect(found.map((x) => x.rule)).toContain("KK7-F1 offer-terms-unplaced");
    expect(found[0]!.detail).toContain("no record");
  });

  it("a section that names the offer with no terms drawn in it fails", () => {
    // The services band says "free estimates" and carries no action, so the
    // renderer draws no terms there.
    const html = render(withTerms, page({ servicesHeading: "Free estimates on every roof" }));
    const found = kk7(html, ctxFor(withTerms));
    expect(found.map((x) => [x.rule, x.where])).toEqual([["KK7-F1 offer-without-terms", "/ section services"]]);
  });

  it("asks nothing of a page with no offer on record, and every fixture-shaped page stays clean", () => {
    const plain = facts();
    const html = render(plain, page({ heroActions: [call] }));
    expect(html).not.toContain("offer-terms");
    expect(kk7(html, ctxFor(plain))).toEqual([]);
    expect(kk7(html, { siteUrl: "https://example.test" })).toEqual([]);
  });
});
