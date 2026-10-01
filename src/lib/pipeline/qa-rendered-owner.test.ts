import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { ownerMediaPath, type OwnerPhotoMap, type OwnerPhotoRender } from "@/lib/photos/owner";
import type { SlotKind } from "@/lib/photos/slots";
import type { StockImage } from "@/lib/photos/stock";
import { renderSite } from "@/lib/render/html";
import { gateRenderedSite, mediaIdsInText, type RenderedGateContext, type RenderedPage } from "./qa-rendered";

/**
 * The owner image rule inside the rendered gate. ADR-0019 decision 6 (the QA
 * gate fails any image not resolving to an approved, licensed media row of
 * the same tenant) and decision 7 (each photo at its own kind's position).
 *
 * Moved here from `src/app/_lib/photos/promote.ts` (`ownerImageFindings`),
 * which read only img and source src and srcset. The sprint gg review found
 * an unknown or withdrawn `/_media/<id>/` passed it in og:image,
 * twitter:image, JSON-LD (read raw, so `\/` escaped it), preload links and
 * imagesrcset, CSS url() in a style attribute or element, video poster, SVG
 * image and a bare relative `_media/...`, and that nothing checked position.
 * Each of those is a failing case below.
 *
 * Every image here is synthetic: invented ids and paths, no real photo (U6).
 */

const SITE = "https://vandenberg-roofing.customerready.app";
const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing/facts.json"), "utf8")) as unknown);

const plan = SitePlan.parse({
  tone: "plainspoken",
  theme: "ironwood",
  pack: "trades_replacement",
  pages: [
    { path: "/", title: "Home", navLabel: "Home", purpose: "Home", sections: ["hero", "gallery", "team", "cta"] },
    { path: "/about", title: "About", navLabel: "About", purpose: "About", sections: ["hero", "team", "cta"] },
    { path: "/contact", title: "Contact", navLabel: "Contact", purpose: "Contact", sections: ["hero", "contact"] },
  ],
});
const pages = [
  SitePage.parse({
    path: "/",
    title: "Home",
    metaDescription: "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a family run crew.",
    sections: [
      { kind: "hero", heading: "Roofing on the east side", imageSlot: "hero-house" },
      {
        kind: "gallery",
        heading: "Recent jobs",
        gallery: [
          { caption: "Full tear off, cedar to architectural", town: "Grosse Pointe Park", date: "June 2026" },
          { caption: "Storm damage, two slopes replaced", town: "St. Clair Shores", date: "May 2026" },
        ],
      },
      { kind: "team", heading: "Who shows up", people: [{ name: "Pete Vandenberg", role: "Owner" }] },
      { kind: "cta", heading: "Get a number" },
    ],
  }),
  SitePage.parse({
    path: "/about",
    title: "About",
    metaDescription: "A small roofing company in Grosse Pointe Woods, Michigan, working the east side since 1998.",
    sections: [
      { kind: "hero", heading: "A small company" },
      { kind: "team", heading: "Who shows up", people: [{ name: "Pete Vandenberg", role: "Owner" }] },
      { kind: "cta", heading: "Talk to the owner" },
    ],
  }),
  SitePage.parse({
    path: "/contact",
    title: "Contact",
    metaDescription: "Call Vandenberg Roofing in Grosse Pointe Woods, Michigan, or stop by the shop on Mack Avenue.",
    sections: [
      { kind: "hero", heading: "Call us" },
      { kind: "contact", heading: "Where we are" },
    ],
  }),
];

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const WITHDRAWN = "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a";

function photo(slot: SlotKind, n: number, widths: readonly (640 | 1280 | 1920)[] = [640, 1280, 1920], alt?: string): OwnerPhotoRender {
  return {
    mediaId: id(n),
    slot,
    variants: {
      avif: Object.fromEntries(widths.map((w) => [w, ownerMediaPath(id(n), w, "avif")])),
      webp: Object.fromEntries(widths.map((w) => [w, ownerMediaPath(id(n), w, "webp")])),
    },
    width: 2400,
    height: 1600,
    alt: alt ?? `Vandenberg Roofing ${slot.replace("_", " ")}`,
  };
}

/* The crew alt carries an ampersand, so the renderer writes it entity encoded. */
const full: OwnerPhotoMap = {
  hero: photo("hero", 1),
  job_before: photo("job_before", 2),
  job_after: photo("job_after", 3),
  crew: photo("crew", 4, [640, 1280, 1920], "Smith & Sons crew on a job"),
  interior: photo("interior", 5, [640, 1280]),
};
const CREW = id(4);
const INTERIOR = id(5);

function render(map: OwnerPhotoMap = full): RenderedPage[] {
  return plan.pages.map((p) => ({
    path: p.path,
    html: renderSite({ facts, plan, pages, activePath: p.path, siteUrl: SITE, previewBanner: true, ownerPhotos: map }),
  }));
}

// The record and pack the page was rendered from, as run.ts and
// served-gate.ts pass them, so the quote form (ADR-0028) is checked too.
const ctx: RenderedGateContext = { siteUrl: SITE, ownerPhotos: full, pack: "trades_replacement", facts };
const stockSet = (mediaId: string, format: "avif" | "webp"): StockImage["variants"]["webp"] => ({
  640: `/_media/${mediaId}/640.${format}`,
  1280: `/_media/${mediaId}/1280.${format}`,
  1920: `/_media/${mediaId}/1920.${format}`,
});
const blockerRules = (site: readonly RenderedPage[], c: RenderedGateContext = ctx) => [
  ...new Set(gateRenderedSite(site, c).filter((f) => f.severity === "blocker").map((f) => f.rule)),
].sort();

/** One page's html changed. */
function edit(path: string, change: (html: string) => string, site = render()): RenderedPage[] {
  return site.map((p) => (p.path === path ? { ...p, html: change(p.html) } : p));
}
const plantBody = (snippet: string, path = "/") => edit(path, (h) => h.replace("</body>", `${snippet}</body>`));
const plantHead = (snippet: string, path = "/") => edit(path, (h) => h.replace("</head>", `${snippet}</head>`));

const pictureOf = (html: string, open: string) => {
  const at = html.indexOf(open);
  expect(at).toBeGreaterThanOrEqual(0);
  const start = html.indexOf("<picture>", at);
  return html.slice(start, html.indexOf("</picture>", start) + "</picture>".length);
};

describe("the owner image rule in the rendered gate: what passes", () => {
  it("passes every page the renderer draws with the approved map: hero, pair, team, place", () => {
    const site = render();
    expect(site.find((p) => p.path === "/")!.html).toContain('<div class="visual photo">');
    expect(site.find((p) => p.path === "/")!.html).toContain('<div class="shot before photo">');
    expect(site.find((p) => p.path === "/about")!.html).toContain('<figure class="ownershot crewshot">');
    expect(site.find((p) => p.path === "/contact")!.html).toContain('<figure class="ownershot placeshot">');
    expect(blockerRules(site)).toEqual([]);
  });

  it("reads an entity-encoded alt as the browser does: \"Smith & Sons\" matches its row", () => {
    const about = render().find((p) => p.path === "/about")!.html;
    expect(about).toContain('alt="Smith &amp; Sons crew on a job"');
    expect(blockerRules(render())).toEqual([]);
    expect(blockerRules(edit("/about", (h) => h.replace('alt="Smith &amp; Sons crew on a job"', 'alt="Smith &#38; Sons crew on a job"')))).toEqual([]);
    expect(blockerRules(edit("/about", (h) => h.replace('alt="Smith &amp; Sons crew on a job"', 'alt="Smith &amp;amp; Sons crew on a job"')))).toEqual([
      "ADR-0019 owner-alt-mismatch",
    ]);
  });

  it("with no map given, any owner photo the page draws fails: the default is empty, never the stored map", () => {
    expect(blockerRules(render(), { siteUrl: SITE, pack: "trades_replacement", facts })).toEqual(["ADR-0019 image-unresolved"]);
    expect(blockerRules(render({}), { siteUrl: SITE, pack: "trades_replacement", facts })).toEqual([]);
  });

  it("an HTML comment never makes a tag, but a withdrawn id in one still fails", () => {
    expect(blockerRules(plantBody(`<!-- <img src="/_media/${WITHDRAWN}/640.webp" alt="x"> -->`))).toEqual(["ADR-0019 image-unresolved"]);
  });
});

describe("the ten gg bypasses, and their neighbours, each fail now", () => {
  const W = `/_media/${WITHDRAWN}`;
  const cases: [string, "head" | "body", string][] = [
    ["og:image (property)", "head", `<meta property="og:image" content="${SITE}${W}/1280.webp">`],
    ["og:image (name)", "head", `<meta name="og:image" content="${W}/1280.webp">`],
    ["og:image:secure_url", "head", `<meta property="og:image:secure_url" content="${SITE}${W}/1280.webp">`],
    ["twitter:image (name)", "head", `<meta name="twitter:image" content="${W}/1280.webp">`],
    ["twitter:image (property)", "head", `<meta property="twitter:image" content="${W}/1280.webp">`],
    ["twitter:image:src", "head", `<meta name="twitter:image:src" content="${W}/1280.webp">`],
    ["JSON-LD, escaped slashes", "head", `<script type="application/ld+json">{"image":"\\/_media\\/${WITHDRAWN}\\/1280.webp"}</script>`],
    ["JSON-LD, unicode escapes", "head", `<script type="application/ld+json">{"logo":{"url":"\\u002f_media\\u002f${WITHDRAWN}\\u002f640.webp"}}</script>`],
    ["JSON-LD, plain, any key", "head", `<script type="application/ld+json">{"@type":"Thing","subjectOf":"${W}/640.webp"}</script>`],
    ["preload link href", "head", `<link rel="preload" as="image" href="${W}/1280.webp">`],
    ["preload link imagesrcset", "head", `<link rel="preload" as="image" imagesrcset="${W}/640.webp 640w, ${W}/1280.webp 1280w" imagesizes="100vw">`],
    ["preload without as=image", "head", `<link rel="preload" href="${W}/1280.webp">`],
    ["CSS url() in a style attribute", "body", `<div style="background-image:url('${W}/1280.webp')"></div>`],
    ["CSS url() in a style element", "head", `<style>.x{background:url(${W}/1280.webp)}</style>`],
    ["CSS image-set() in a style element", "head", `<style>.x{background-image:image-set("${W}/640.webp" 1x)}</style>`],
    ["CSS escape in a style attribute", "body", `<div style="background:url(/\\5f media/${WITHDRAWN}/640.webp)"></div>`],
    ["video poster", "body", `<video poster="${W}/1280.webp"></video>`],
    ["SVG image href", "body", `<svg><image href="${W}/640.webp" width="10" height="10"/></svg>`],
    ["SVG image xlink:href", "body", `<svg><image xlink:href="${W}/640.webp" width="10" height="10"/></svg>`],
    ["bare relative img src", "body", `<img src="_media/${WITHDRAWN}/640.webp" alt="x">`],
    ["dot relative picture source", "body", `<picture><source srcset="./_media/${WITHDRAWN}/640.webp 640w"><img src="/x.webp" alt="x"></picture>`],
    ["percent-encoded underscore", "body", `<img src="/%5Fmedia/${WITHDRAWN}/640.webp" alt="x">`],
    ["upper case segment", "body", `<img src="/_MEDIA/${WITHDRAWN}/640.webp" alt="x">`],
    ["an anchor", "body", `<a href="${W}/1920.webp">Full size</a>`],
    ["a script string", "body", `<script>var i=new Image();i.src="\\/_media\\/${WITHDRAWN}\\/640.webp";</script>`],
    ["microdata itemprop image", "head", `<meta itemprop="image" content="${W}/640.webp">`],
  ];
  it.each(cases)("%s", (_name, where, snippet) => {
    const site = where === "head" ? plantHead(snippet) : plantBody(snippet);
    expect(blockerRules(site)).toContain("ADR-0019 image-unresolved");
  });
});

describe("an approved owner photo anywhere but its own picture fails", () => {
  const C = `/_media/${CREW}`;
  it("as the share image, whether property or name, og or twitter", () => {
    expect(blockerRules(plantHead(`<meta property="og:image" content="${SITE}${C}/1280.webp">`))).toEqual(["INV-14 owner-photo-share-image"]);
    expect(blockerRules(plantHead(`<meta name="twitter:image" content="${C}/1280.webp">`))).toEqual(["INV-14 owner-photo-share-image"]);
    expect(blockerRules(plantHead(`<meta property="og:image:secure_url" content="${SITE}${C}/1280.webp">`))).toEqual(["INV-14 owner-photo-share-image"]);
  });

  it("in escaped JSON-LD, which a raw string match never saw", () => {
    const escaped = `<script type="application/ld+json">{"@context":"https://schema.org","image":"${SITE.replace(/\//g, "\\/")}\\/_media\\/${CREW}\\/1280.webp"}</script>`;
    expect(escaped).not.toContain(`/_media/${CREW}/`);
    expect(blockerRules(plantHead(escaped))).toEqual(["INV-14 owner-photo-in-jsonld"]);
  });

  it("in a preload, a CSS url(), a poster, an SVG image or an anchor", () => {
    for (const [where, snippet] of [
      ["head", `<link rel="preload" as="image" href="${C}/1280.webp">`],
      ["head", `<link rel="preload" as="image" imagesrcset="${C}/640.webp 640w">`],
      ["body", `<div style="background:url(${C}/1280.webp)"></div>`],
      ["head", `<style>.x{background:url(${C}/1280.webp)}</style>`],
      ["body", `<video poster="${C}/1280.webp"></video>`],
      ["body", `<svg><image href="${C}/640.webp"/></svg>`],
      ["body", `<a href="${C}/1920.webp">Full size</a>`],
    ] as const) {
      expect(blockerRules(where === "head" ? plantHead(snippet) : plantBody(snippet)), snippet).toEqual(["ADR-0019 owner-photo-position"]);
    }
  });

  it("as a picture outside every owner position", () => {
    const home = render().find((p) => p.path === "/")!.html;
    const crew = pictureOf(home, '<figure class="ownershot crewshot">');
    expect(blockerRules(plantBody(`<div class="band">${crew}</div>`, "/contact"))).toEqual(["ADR-0019 owner-photo-position"]);
  });
});

describe("decision 7's positions", () => {
  it("fails a crew photo drawn in the before slot", () => {
    const site = edit("/", (h) => {
      const crewFigure = h.slice(h.indexOf('<figure class="ownershot crewshot">'), h.indexOf("</figure>", h.indexOf('<figure class="ownershot crewshot">')) + "</figure>".length);
      const crew = pictureOf(h, '<figure class="ownershot crewshot">');
      const before = pictureOf(h, '<div class="shot before photo">');
      return h.replace(crewFigure, "").replace(before, crew);
    });
    expect(blockerRules(site)).toEqual(["ADR-0019 owner-photo-wrong-position"]);
  });

  it("fails an interior photo in the hero panel of a pack whose hero takes hero or crew", () => {
    const site = edit("/", (h) => {
      const contact = render().find((p) => p.path === "/contact")!.html;
      return h.replace(pictureOf(h, '<div class="visual photo">'), pictureOf(contact, '<figure class="ownershot placeshot">'));
    });
    expect(blockerRules(site)).toEqual(["ADR-0019 owner-photo-wrong-position"]);
  });

  it("fails the before and after swapped", () => {
    const site = edit("/", (h) => {
      const before = pictureOf(h, '<div class="shot before photo">');
      const after = pictureOf(h, '<div class="shot after photo">');
      return h.replace(before, "\u0000").replace(after, before).replace("\u0000", after);
    });
    expect(blockerRules(site)).toEqual(["ADR-0019 owner-photo-wrong-position"]);
  });

  it("fails the team photo figure moved into a band decision 7 draws none in", () => {
    const site = edit("/about", (h) => h.replace('class="band k-team', 'class="band k-services'));
    expect(blockerRules(site)).toEqual(["ADR-0019 owner-photo-wrong-position"]);
  });

  it("fails half a pair, and one photo drawn twice on a page", () => {
    const half = edit("/", (h) => {
      const start = h.indexOf('<div class="shot after photo">');
      const end = h.indexOf("</div>", h.indexOf("</picture>", start)) + "</div>".length;
      return h.slice(0, start) + h.slice(end);
    });
    expect(blockerRules(half)).toEqual(["ADR-0019 owner-half-pair"]);
    const twice = edit("/about", (h) => {
      const fig = h.slice(h.indexOf('<figure class="ownershot crewshot">'), h.indexOf("</figure>", h.indexOf('<figure class="ownershot crewshot">')) + "</figure>".length);
      return h.replace(fig, fig + fig);
    });
    expect(blockerRules(twice)).toEqual(["ADR-0019 owner-photo-twice"]);
  });

  it("fails an owner map with no pack, since no position can be checked", () => {
    // With no pack the quote form cannot be checked either, so it fails closed too (ADR-0028).
    expect(blockerRules(render(), { siteUrl: SITE, ownerPhotos: full })).toEqual(["ADR-0019 owner-photo-position", "ADR-0028 form-not-allowed"]);
  });
});

describe("variants and alt, as the app copy held them", () => {
  it("fails an unlisted srcset width: the interior master made 640 and 1280, not 1920", () => {
    const site = edit("/contact", (h) =>
      h.replace(`/_media/${INTERIOR}/1280.webp 1280w`, `/_media/${INTERIOR}/1280.webp 1280w, /_media/${INTERIOR}/1920.webp 1920w`),
    );
    expect(blockerRules(site)).toEqual(["ADR-0019 owner-variant-unlisted"]);
  });

  it("resolves a bare relative owner path against its page: listed at the root, not below it", () => {
    const bareRoot = edit("/", (h) => h.replace(`src="/_media/${id(1)}/1280.webp"`, `src="_media/${id(1)}/1280.webp"`));
    expect(blockerRules(bareRoot)).toEqual([]);
    const deeper = bareRoot.map((p) => (p.path === "/" ? { ...p, path: "/services/roofing" } : p));
    // Moving the home page also moves its closing quote form off the home
    // page, which the form's placement rule refuses (ADR-0028).
    expect(blockerRules(deeper)).toEqual(["ADR-0019 owner-variant-unlisted", "ADR-0028 form-placement"]);
  });

  it("fails an owner image whose alt is not its media row's", () => {
    const site = edit("/about", (h) => h.replace('alt="Smith &amp; Sons crew on a job"', 'alt="A proud roofer delivering excellence"'));
    expect(blockerRules(site)).toEqual(["ADR-0019 owner-alt-mismatch"]);
  });

  it("fails an owner id that is also placed stock, so stock rules never hide owner rules", () => {
    const collide = gateRenderedSite(render(), {
      ...ctx,
      stock: [
        {
          source: "stock",
          kind: "atmosphere",
          mediaId: CREW,
          positionId: "none",
          width: 1920,
          height: 1280,
          alt: "Clouds over a field.",
          variants: { avif: stockSet(CREW, "avif"), webp: stockSet(CREW, "webp") },
          credit: { photographerName: "Test Photographer", pageUrl: "https://www.pexels.com/photo/1/" },
        },
      ],
    });
    expect(collide.map((f) => f.rule)).toContain("ADR-0019 owner-stock-collision");
  });
});

describe("mediaIdsInText", () => {
  it("reads every spelling of a media segment and nothing that only looks like one", () => {
    expect(mediaIdsInText("/_media/a1/640.webp")).toEqual(["a1"]);
    expect(mediaIdsInText("_media/a1/640.webp")).toEqual(["a1"]);
    expect(mediaIdsInText("\\/_media\\/a1\\/640.webp")).toEqual(["a1"]);
    expect(mediaIdsInText("\\u002f_media\\u002fa1\\u002f640.webp")).toEqual(["a1"]);
    expect(mediaIdsInText("/%5Fmedia%2Fa1/640.webp")).toEqual(["a1"]);
    expect(mediaIdsInText("/social_media/a1/640.webp")).toEqual([]);
    expect(mediaIdsInText("/_media/")).toEqual([""]);
  });
});
