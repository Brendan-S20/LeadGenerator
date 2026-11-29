import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan, type Section } from "@/lib/schemas/site";
import { THEME_IDS } from "@/lib/design/themes";
import { resolvePresentation } from "@/lib/design/variation";
import { ownerMediaPath, type OwnerPhotoMap } from "@/lib/photos/owner";
import { renderSite, toneFor } from "./html";

/**
 * Sprint kk: tenant sites without photographs. docs/05 sections 4.1 to 4.3,
 * 5.4, 5.5, 7.0 and 7. Brendan: the sites "feel very bland and the images are
 * still not populating". Every rule below is one the renderer holds for a
 * business with no owner photos, which is every business on day one. Visual
 * proof is in out/kk-sites/; these pin the markup so a later change cannot
 * quietly put the empty frames back.
 */

const facts = BusinessFacts.parse({
  tenantId: "11111111-1111-4111-8111-111111111111",
  legalName: "Vandenberg Roofing LLC",
  displayName: "Vandenberg Roofing",
  phone: "(313) 884-0142",
  city: "Grosse Pointe Woods",
  region: "MI",
  serviceArea: ["Grosse Pointe", "St. Clair Shores", "Harper Woods"],
  services: [{ name: "Roof replacement" }, { name: "Seamless gutters" }],
  gallery: [
    { caption: "Full tear-off, 1938 colonial", town: "Grosse Pointe Park", date: "June 2026" },
    { caption: "Storm damage, two slopes replaced", town: "St. Clair Shores", date: "May 2026" },
    { caption: "Roof and gutters, brick ranch", town: "Harper Woods" },
  ],
});

type SectionInput = Partial<Section> & { kind: Section["kind"]; heading: string };

function site(theme: string, sections: SectionInput[], opts: { path?: string; preview?: boolean; f?: BusinessFacts; pages?: SectionInput[][] } = {}) {
  const path = opts.path ?? "/";
  const plan = SitePlan.parse({
    tone: "plainspoken",
    theme,
    pack: "trades_replacement",
    pages: [{ path, title: "Home", navLabel: "Home", purpose: "Home", sections: sections.map((s) => s.kind) }],
  });
  const page = SitePage.parse({
    path,
    title: "Roofing in Grosse Pointe Woods",
    metaDescription: "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a family run crew.",
    sections,
  });
  return renderSite({
    facts: opts.f ?? facts,
    plan,
    pages: [page],
    activePath: path,
    siteUrl: "https://vandenberg-roofing.customerready.app",
    previewBanner: opts.preview ?? true,
  });
}

const gallery: SectionInput = {
  kind: "gallery",
  heading: "Recent jobs, and where",
  gallery: [
    { caption: "Full tear-off, 1938 colonial", town: "Grosse Pointe Park", date: "June 2026" },
    { caption: "Storm damage, two slopes replaced", town: "St. Clair Shores", date: "May 2026" },
    { caption: "Roof and gutters, brick ranch", town: "Harper Woods" },
  ],
};
const count = (html: string, needle: string) => html.split(needle).length - 1;
/** The markup only, so a class name in the stylesheet never satisfies an assertion about the page. */
const body = (html: string) => html.slice(html.indexOf("<body"));

describe("no placeholder pile-up (docs/05 7)", () => {
  it("ships no CSS comments in the page HTML (#273)", () => {
    for (const theme of THEME_IDS) {
      const html = site(theme, [{ kind: "hero", heading: "Roofing" }, gallery]);
      expect(html, theme).not.toContain("/*");
    }
  });

  it("draws one plate at most in preview, never a row of empty frames, and every job as a text card", () => {
    for (const theme of THEME_IDS) {
      const html = site(theme, [{ kind: "hero", heading: "Roofing" }, gallery]);
      expect(count(html, 'class="shot before"'), theme).toBe(1);
      expect(count(html, 'class="shot after"'), theme).toBe(1);
      expect(count(html, '<li class="jobcard">'), theme).toBe(3);
      expect(html).toContain("This frame is waiting on your photos");
    }
  });

  it("draws no empty frame at all on a published page, only the jobs as text", () => {
    const html = site("foundry", [{ kind: "hero", heading: "Roofing" }, gallery], { preview: false });
    expect(html).not.toContain('class="shot');
    expect(html).not.toContain("waiting on your photos");
    expect(count(html, '<li class="jobcard">')).toBe(3);
  });

  it("prints only the record's scope, town and date, and drops a job the record does not carry (INV-9)", () => {
    const invented: SectionInput = {
      ...gallery,
      gallery: [...gallery.gallery!, { caption: "Slate roof on a mansion", town: "Bloomfield Hills", date: "May 2026" }],
    };
    const html = site("ironwood", [{ kind: "hero", heading: "Roofing" }, invented]);
    expect(html).not.toContain("Slate roof on a mansion");
    expect(html).not.toContain("Bloomfield Hills");
    const card = html.match(/<li class="jobcard">[\s\S]*?<\/li>/)![0];
    expect(card).toBe('<li class="jobcard"><span class="jc-town">Grosse Pointe Park</span><strong>Full tear-off, 1938 colonial</strong><span class="jc-date">June 2026</span></li>');
    /* A job with no date on the record prints no date. */
    expect(html).toContain('<strong>Roof and gutters, brick ranch</strong></li>');
  });

  it("renders nothing for a gallery none of whose jobs are on the record", () => {
    const html = site("harbor", [{ kind: "hero", heading: "Roofing" }, gallery], { f: BusinessFacts.parse({ ...facts, gallery: [] }) });
    expect(html).not.toContain('class="gallery');
  });
});

describe("the type plate (docs/05 7.0)", () => {
  it("fills a hero with no photo slot with the trade and the town, from the record", () => {
    for (const theme of THEME_IDS) {
      const html = site(theme, [{ kind: "hero", heading: "Roofing on the east side" }]);
      expect(html, theme).toMatch(/<section class="hero [a-z]+ lean">/);
      const plate = html.match(/<div class="visual tplate"[\s\S]*?<\/div>/)![0];
      expect(plate).toContain('<span class="tp-word">Roofing</span>');
      expect(plate).toContain('aria-label="Roofing, Grosse Pointe Woods, MI"');
      /* No ask on a hero with no photo slot: no owner photo could land there. */
      expect(plate).not.toContain("visual-note");
    }
  });

  it("adds no phone number, no image and no load of any kind", () => {
    const html = site("dispatch", [{ kind: "hero", heading: "Roofing on the east side", imageSlot: "hero-house" }]);
    const plate = html.match(/<div class="visual tplate"[\s\S]*?<\/div>/)![0];
    expect(plate).not.toMatch(/\d{3}\D{0,2}\d{3}\D\d{4}/);
    expect(plate).not.toContain("tel:");
    expect(plate).not.toMatch(/<img|url\(|href=/);
  });

  it("still names the photo it waits for in a preview hero with a photo slot, and only in preview", () => {
    const hero: SectionInput = { kind: "hero", heading: "Roofing on the east side", imageSlot: "hero-house" };
    expect(body(site("foundry", [hero]))).toContain('<span class="visual-note">');
    expect(body(site("foundry", [hero], { preview: false }))).not.toContain("visual-note");
    expect(site("foundry", [hero])).not.toMatch(/class="hero [a-z]+ lean"/);
  });

  it("drops the town from the plate where the hero's eyebrow already carries it", () => {
    const hero: SectionInput = { kind: "hero", heading: "Roofing", eyebrow: "Grosse Pointe Woods, MI" };
    /* ironwood sets eyebrows; foundry does not, so there the plate keeps it. */
    expect(site("ironwood", [hero])).not.toContain('<span class="tp-town">');
    expect(site("foundry", [hero])).toContain('<span class="tp-town">Grosse Pointe Woods, MI</span>');
  });

  it("names a service page's own service", () => {
    const html = site("harbor", [{ kind: "hero", heading: "Gutters that do not leak" }], { path: "/seamless-gutters" });
    expect(html).toContain('<span class="tp-word long">Seamless gutters</span>');
  });

  it("sets a confirmed service name when no trade word matches, and the town alone when the name is too long for a sign", () => {
    const odd = BusinessFacts.parse({ ...facts, services: [{ name: "Chimney caps" }] });
    expect(site("foundry", [{ kind: "hero", heading: "Hi" }], { f: odd })).toContain('<span class="tp-word mid">Chimney caps</span>');
    const long = BusinessFacts.parse({ ...facts, services: [{ name: "Historic cedar shake restoration work" }] });
    const html = site("foundry", [{ kind: "hero", heading: "Hi" }], { f: long });
    expect(body(html)).not.toContain("tp-word");
    expect(html).toContain('<span class="tp-town">Grosse Pointe Woods, MI</span>');
  });
});

describe("the service area route (docs/05 4.3)", () => {
  const area: SectionInput = { kind: "service_area", heading: "Where we work", bullets: ["Grosse Pointe", "St. Clair Shores", "Harper Woods", "Call for anywhere else"] };

  it("draws the confirmed towns as stops on one line, as text, with no map, pin or image", () => {
    const html = site("heritage", [{ kind: "hero", heading: "Roofing" }, area]);
    const route = html.match(/<ol class="route">[\s\S]*?<\/ol>/)![0];
    expect(count(route, '<span class="stop" aria-hidden="true"></span>')).toBe(3);
    for (const town of facts.serviceArea) expect(route).toContain(`<span class="town">${town}</span>`);
    expect(route).not.toMatch(/<img|<svg|url\(|map/i);
  });

  it("drops bullets that repeat a town on the route and keeps any other bullet", () => {
    const html = site("foundry", [{ kind: "hero", heading: "Roofing" }, area]);
    const band = html.slice(html.indexOf('id="service_area"'), html.indexOf("</section>", html.indexOf('id="service_area"')));
    expect(count(band, "Harper Woods")).toBe(1);
    expect(band).toContain("<li>Call for anywhere else</li>");
  });

  it("draws no route for fewer than two towns", () => {
    const one = BusinessFacts.parse({ ...facts, serviceArea: ["St. Clair Shores"] });
    expect(site("foundry", [{ kind: "hero", heading: "Roofing" }, area], { f: one })).not.toContain('class="route"');
  });
});

describe("trade icons, the timeline and the side head", () => {
  const services: SectionInput = {
    kind: "services",
    heading: "Four things, one crew",
    items: [{ title: "Roof repair", honest: false }, { title: "Seamless gutters", honest: false }],
  };

  it("marks each service with a lookup icon that is decoration beside its title", () => {
    const html = site("foundry", [{ kind: "hero", heading: "Roofing" }, services]);
    const items = html.match(/<ul class="items cards with-ico">[\s\S]*?<\/ul>/)![0];
    expect(count(items, '<svg class="ico svc-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"')).toBe(2);
    /* The title text is still the heading's text. */
    expect(items).toMatch(/<\/svg>Roof repair<\/h3>/);
  });

  it("gives a services band with no items the service's icon as its mark", () => {
    const html = site("dispatch", [{ kind: "hero", heading: "Roofing" }, { kind: "services", heading: "Roof replacement" }]);
    expect(html).toContain('<svg class="ico band-mark"');
  });

  it("draws process steps as an ordered timeline", () => {
    const html = site("ironwood", [
      { kind: "hero", heading: "Roofing" },
      { kind: "process", heading: "How a job goes", items: [{ title: "We come look", honest: false }, { title: "You see the photos", honest: false }] },
    ]);
    expect(html).toContain('<ol class="items numbered timeline">');
  });

  it("sets the heading beside the content from 1040px only on a band that has content", () => {
    expect(site("harbor", [{ kind: "hero", heading: "Roofing" }, services])).toContain('class="band k-services side"');
    expect(site("harbor", [{ kind: "hero", heading: "Roofing" }, { kind: "services", heading: "Roofing" }])).toContain('class="band k-services"');
  });
});

describe("light and dark bands (docs/05 4.1)", () => {
  const kinds = ["hero", "trust_bar", "services", "gallery", "reviews", "pricing", "financing", "process", "service_area", "team", "faq", "cta"] as const;
  const sections = kinds.map((kind) => ({ kind }) as Section);

  it("flips every third band from the anchor, never two adjacent, never the close", () => {
    for (const id of ["reviews-led", "open-anchor", "close-anchor"]) {
      const dark = toneFor(sections, resolvePresentation("foundry", { rhythm: id }).rhythm);
      const bands = kinds.filter((k) => k !== "hero" && k !== "trust_bar");
      const flags = bands.map((k) => dark(k));
      expect(flags.filter(Boolean).length, id).toBeGreaterThanOrEqual(3);
      expect(dark("cta"), id).toBe(false);
      flags.forEach((f, i) => {
        if (f) expect(flags[i + 1] ?? false, `${id} ${bands[i]}`).toBe(false);
      });
    }
    const led = toneFor(sections, resolvePresentation("foundry", { rhythm: "reviews-led" }).rhythm);
    expect(["reviews", "process", "faq"].every(led)).toBe(true);
  });

  it("keeps a page of fewer than four bands flat", () => {
    const thin = ["hero", "services", "contact", "cta"].map((kind) => ({ kind }) as Section);
    const dark = toneFor(thin, resolvePresentation("foundry").rhythm);
    expect(["services", "contact", "cta"].some(dark)).toBe(false);
  });
});

describe("grain and reveals, with no script and no load (docs/05 5.5)", () => {
  const html = site("heritage", [{ kind: "hero", heading: "Roofing" }, { kind: "cta", heading: "Call us" }]);

  it("draws grain as inline SVG turbulence, with unique filter ids and no url but its own fragment", () => {
    const layers = html.match(/<svg class="grain"[\s\S]*?<\/svg>/g) ?? [];
    expect(layers.length).toBe(2);
    const ids = layers.map((l) => /<filter id="([^"]+)"/.exec(l)![1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const l of layers) {
      expect(l).toContain("<feTurbulence");
      expect(l).toContain('aria-hidden="true" focusable="false"');
      expect(l.match(/url\([^)]*\)/g)).toEqual([`url(#${/<filter id="([^"]+)"/.exec(l)![1]})`]);
    }
  });

  it("moves nothing for a reader who asked for less motion, and moves by transform only", () => {
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    const reveals = css.slice(css.indexOf("@media screen and (prefers-reduced-motion:no-preference)"));
    expect(reveals).toContain("animation-timeline:view()");
    /* Every animation rule sits under the no-preference query. */
    const before = css.slice(0, css.indexOf("@media screen and (prefers-reduced-motion:no-preference)"));
    expect(before).not.toMatch(/animation:kk-/);
    expect(css).not.toMatch(/@keyframes kk-[a-z-]+\{[^}]*opacity/);
  });

  it("carries no script but structured data", () => {
    const scripts = html.match(/<script[^>]*>/g) ?? [];
    expect(scripts.every((s) => s === '<script type="application/ld+json">')).toBe(true);
  });
});

/* The promise direction's badge repeats the type plate's trade word and town.
   Rotated over the plate it covered both on a contact page at 1280 ("umbing",
   "OMA, AZ"), so it is drawn on a photograph only, never on a plate. */
describe("promise hero badge", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const heroPhoto: OwnerPhotoMap = {
    hero: {
      mediaId: id,
      slot: "hero",
      variants: {
        avif: { 640: ownerMediaPath(id, 640, "avif"), 1280: ownerMediaPath(id, 1280, "avif") },
        webp: { 640: ownerMediaPath(id, 640, "webp"), 1280: ownerMediaPath(id, 1280, "webp") },
      },
      width: 2400,
      height: 1600,
      alt: "Vandenberg Roofing hero",
    },
  };
  const render = (sections: SectionInput[], path: string, ownerPhotos?: OwnerPhotoMap) => {
    const plan = SitePlan.parse({
      tone: "plainspoken",
      theme: "marquee",
      pack: "trades_replacement",
      pages: [{ path, title: "Page", navLabel: "Page", purpose: "Page", sections: sections.map((s) => s.kind) }],
    });
    const page = SitePage.parse({ path, title: "Roofing in Grosse Pointe Woods", metaDescription: "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a family run crew.", sections });
    return renderSite({ facts, plan, pages: [page], activePath: path, siteUrl: "https://vandenberg-roofing.customerready.app", previewBanner: false, ...(ownerPhotos ? { ownerPhotos } : {}) });
  };
  const hero = (html: string) => html.match(/<section class="hero promise[\s\S]*?<\/section>/)![0];

  it("draws no badge on a type plate hero, with or without a photo slot", () => {
    for (const [sections, path] of [
      [[{ kind: "hero", heading: "Call us" }, { kind: "contact", heading: "Where we are" }], "/contact"],
      [[{ kind: "hero", heading: "Roofing on the east side", imageSlot: "hero-house" }], "/"],
    ] as [SectionInput[], string][]) {
      const h = hero(render(sections, path));
      expect(h).toContain('class="visual tplate"');
      expect(h).not.toContain('class="stamp"');
    }
  });

  it("keeps the badge on a photo hero", () => {
    const h = hero(render([{ kind: "hero", heading: "Roofing on the east side", imageSlot: "hero-house" }], "/", heroPhoto));
    expect(h).toContain('class="visual photo"');
    expect(h).toContain('class="stamp"');
  });
});
