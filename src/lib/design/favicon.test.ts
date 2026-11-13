import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { gateRenderedSite } from "@/lib/pipeline/qa-rendered";
import { renderSite } from "@/lib/render/html";
import {
  FAVICON_SERVED,
  checkFavicon,
  faviconColors,
  faviconForPath,
  faviconInitials,
  faviconPath,
  faviconSvg,
} from "./favicon";
import { THEME_IDS } from "./themes";
import { ACCENTS, everyPresentation, presentationColor, resolvePresentation } from "./variation";

/**
 * BACKLOG 10c. The icon is derived, never chosen: theme, resolved accent and
 * the header's own initials. These hold the three things that make that safe
 * to ship with nobody reviewing it: AA on every pair it can draw, a path that
 * admits nothing but what the icon is made of, and a link the rendered gate
 * and the tenant CSP both accept.
 */

describe("favicon drawing", () => {
  it("passes AA on its glyph pair in every presentation the system can render", () => {
    const all = everyPresentation();
    expect(all.length).toBe(THEME_IDS.length * 27);
    for (const p of all) expect(checkFavicon(p)).toEqual([]);
  });

  it("draws only colours the presentation already owns", () => {
    for (const p of everyPresentation()) {
      const c = presentationColor(p);
      const own = new Set(Object.values(c).map((v) => v.toLowerCase()));
      const svg = faviconSvg(p, "VR");
      for (const hex of svg.match(/#[0-9A-Fa-f]{3,8}\b/g) ?? []) expect(own.has(hex.toLowerCase())).toBe(true);
      const { glyph, ground } = faviconColors(p);
      expect(svg).toContain(`fill="${glyph}">VR</text>`);
      expect(svg).toContain(ground);
    }
  });

  it("loads nothing and runs nothing", () => {
    for (const p of everyPresentation()) {
      const svg = faviconSvg(p, "AB");
      expect(svg).not.toMatch(/<script|<style|url\(|href|<image|<foreignObject|on[a-z]+=/i);
    }
  });

  it("differs by structure between themes, not only by colour", () => {
    const shapes = THEME_IDS.map((id) =>
      faviconSvg(resolvePresentation(id), "VR").replace(/#[0-9A-Fa-f]{3,8}\b/g, "#"),
    );
    expect(new Set(shapes).size).toBe(THEME_IDS.length);
  });

  it("draws the header's initials, restricted to what the path admits", () => {
    expect(faviconInitials("Vandenberg Roofing")).toBe("VR");
    expect(faviconInitials("Dobry Electric")).toBe("DE");
    expect(faviconInitials("A1")).toBe("A1");
    expect(faviconInitials("   ")).toBe("");
    // An empty mark is a plate with no glyph, never a broken image.
    expect(faviconSvg(resolvePresentation("harbor"), "")).not.toContain("<text");
  });
});

describe("favicon path", () => {
  it("round-trips every presentation through the path the route answers", () => {
    for (const p of everyPresentation()) {
      const path = faviconPath(p, "Vandenberg Roofing");
      expect(path).toMatch(/^\/_icon\/v1\/[a-z]+-[a-z]+-VR\.svg$/);
      expect(faviconForPath(path)).toBe(faviconSvg(p, "VR"));
    }
  });

  it("answers nothing but the exact shape", () => {
    for (const bad of [
      "/_icon/v1/nosuchtheme-safety-VR.svg",
      "/_icon/v1/Ironwood-safety-VR.svg",
      "/_icon/v1/ironwood-safety-vr.svg",
      "/_icon/v1/ironwood-safety-VRX.svg",
      "/_icon/v1/ironwood-safety-VR.png",
      "/_icon/v2/ironwood-safety-VR.svg",
      "/_icon/v1/ironwood-safety-VR.svg?x=1",
      "/_icon/v1/../ironwood-safety-VR.svg",
      "/_icon/v1/ironwood-safety-%3C.svg",
      "/_icon/v1/ironwood-safety-VR.svg/",
      "/_icon/ironwood-safety-VR.svg",
    ]) {
      expect(faviconForPath(bad)).toBeNull();
    }
  });

  it("resolves a retired accent id to the theme default, INV-20, rather than a 404", () => {
    const svg = faviconForPath("/_icon/v1/ironwood-retired-VR.svg");
    expect(svg).toBe(faviconSvg(resolvePresentation("ironwood"), "VR"));
    expect(svg).toContain(ACCENTS.ironwood.options.find((o) => o.id === ACCENTS.ironwood.defaultId)!.color.accent);
  });
});

describe("favicon in the rendered page", () => {
  const facts = BusinessFacts.parse({
    tenantId: "11111111-1111-4111-8111-111111111111",
    legalName: "Vandenberg Roofing LLC",
    displayName: "Vandenberg Roofing",
    phone: "(313) 884-0142",
    city: "Grosse Pointe Woods",
    region: "MI",
    services: [{ name: "Roof replacement" }],
  });
  const plan = SitePlan.parse({
    tone: "plainspoken",
    theme: "harbor",
    pack: "trades_replacement",
    pages: [{ path: "/", title: "Roofing", navLabel: "Home", purpose: "Home", sections: ["hero"] }],
  });
  const pages = [
    SitePage.parse({
      path: "/",
      title: "Roofing",
      metaDescription: "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a family run crew.",
      sections: [{ kind: "hero", heading: "Roofing on the east side" }],
    }),
  ];
  const SITE = "https://vandenberg-roofing.customerready.app";
  const render = (favicon?: boolean) =>
    renderSite({ facts, plan, pages, activePath: "/", siteUrl: SITE, presentation: { accent: "pine" }, ...(favicon === undefined ? {} : { favicon }) });

  it("links the tenant's own icon on its own origin when enabled", () => {
    const html = render(true);
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/_icon/v1/harbor-pine-VR.svg">');
    expect(faviconForPath("/_icon/v1/harbor-pine-VR.svg")).not.toBeNull();
  });

  it("is accepted by the rendered gate, S2 and B5 included", () => {
    const findings = gateRenderedSite([{ path: "/", html: render(true) }], { siteUrl: SITE });
    expect(findings.filter((f) => f.severity === "blocker")).toEqual([]);
  });

  it("follows FAVICON_SERVED when the caller does not say, and adds no bytes when off", () => {
    expect(render().includes('rel="icon"')).toBe(FAVICON_SERVED);
    expect(render(false)).not.toContain('rel="icon"');
    expect(render(false)).toContain(`<link rel="canonical" href="${SITE}">\n`);
  });

  it("would be refused inline: the gate blocks a data: icon, which is why the icon has a path", () => {
    const svg = faviconSvg(resolvePresentation("harbor"), "VR");
    const inline = render(false).replace(
      "</head>",
      `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(svg)}"></head>`,
    );
    const rules = gateRenderedSite([{ path: "/", html: inline }], { siteUrl: SITE }).map((f) => f.rule);
    expect(rules).toContain("INV-29 S2 third-party-image");
  });
});
