import { beforeAll, describe, expect, it } from "vitest";
import { join } from "node:path";
import { BusinessFacts, type SitePage, type SitePlan } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { stockSubject } from "@/lib/industry/stock-subjects";
import { jsonForScript, openingHoursSpecification, renderSite } from "@/lib/render/html";
import { breadcrumbJsonLd } from "@/lib/seo";
import type { StockImage } from "@/lib/photos/stock";
import type { StockPlacedMedia } from "@/lib/schemas/stock";
import { generateSite } from "./run";
import { loadFixtureProof } from "./fixture-proof";
import { runQaGate } from "./qa";
import { checkPlacedStock } from "./qa-stock";
import { cssLoads, cssUrls, gateRenderedSite, offOriginReason, srcsetUrls } from "./qa-rendered";
import { THEME_IDS } from "@/lib/design/themes";
import { placeStock } from "./stock";
import { libraryPhoto, memoryStockPort } from "./stock-testing";
import { localBusinessJsonLd } from "./dress";

/**
 * The rendered gate. INV-29 S2 (no third-party image host, proven with a
 * planted images.pexels.com URL in the fixture's own rendered page) and the
 * band integrity checks. S6, the visible credit line, was retired by the
 * INV-29 bound 6 amendment of 2026-09-26: these tests hold that the gate no
 * longer requires it, whether or not the renderer still draws one.
 */

const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SITE = "https://vandenberg-roofing.customerready.app";
const PLANTED = "https://images.pexels.com/photos/1000001/pexels-photo-1000001.jpeg";
const facts = () => BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
const proof = () => loadFixtureProof(ROOFING);
const CUMULUS = stockSubject("trades_replacement", "cumulus-sky")!;

let plan: SitePlan;
let pages: SitePage[];
let stock: StockImage[];
let media: StockPlacedMedia[];

beforeAll(async () => {
  setProviders({
    models: fakeModelProvider(ROOFING),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  const result = await generateSite(facts(), { proof: proof() });
  plan = result.plan;
  pages = result.pages;
  const placed = await placeStock(
    { pack: plan.pack, pages, facts: facts(), slug: "vandenberg-roofing", seed: "vandenberg-roofing" },
    memoryStockPort([libraryPhoto(1, { pack: "trades_replacement", subjectId: CUMULUS.id, altText: CUMULUS.alt })]),
  );
  stock = placed.images;
  media = placed.media;
  expect(stock).toHaveLength(1);
});

function render(path: string, withStock: readonly StockImage[] = stock): string {
  return renderSite({ facts: facts(), plan, pages, activePath: path, siteUrl: SITE, proof: proof(), previewBanner: true, stock: withStock });
}

function site(withStock: readonly StockImage[] = stock) {
  return pages.map((p) => ({ path: p.path, html: render(p.path, withStock) }));
}

/**
 * The record and pack the page was rendered from, as production passes them
 * (run.ts, served-gate.ts). The gate needs both to check the quote form
 * (ADR-0028) and the free-offer terms (KK7-F1); without them a page drawing
 * either fails closed.
 */
const record = () => ({ pack: plan.pack, facts: facts() });

const blockers = (f: ReturnType<typeof gateRenderedSite>) => f.filter((x) => x.severity === "blocker");
const rules = (f: ReturnType<typeof gateRenderedSite>) => [...new Set(blockers(f).map((x) => x.rule))].sort();

/** The home page with one string planted before `</main>`. */
function plantHome(snippet: string, where: "main" | "head" = "main") {
  return site().map((p) =>
    p.path === "/" ? { ...p, html: where === "main" ? p.html.replace("</main>", `${snippet}</main>`) : p.html.replace("</head>", `${snippet}</head>`) } : p,
  );
}

describe("S2: no third-party image URL reaches a page", () => {
  it("passes every rendered fixture page, with and without its stock band", () => {
    expect(blockers(gateRenderedSite(site([]), { ...record(), siteUrl: SITE }))).toEqual([]);
    expect(blockers(gateRenderedSite(site(), { ...record(), siteUrl: SITE, stock, media }))).toEqual([]);
  });

  it("does not read navigation as a load: canonical, the claim link, an anchor to Pexels", () => {
    const home = render("/");
    expect(home).toContain('rel="canonical"');
    // An anchor is a link, not a load, wherever it points.
    const linked = home
      .replace("</head>", '<link rel="alternate" hreflang="es" href="https://elsewhere.example/es"></head>')
      .replace("</main>", `<p><a href="${stock[0]!.credit.pageUrl}">a link</a></p></main>`);
    expect(blockers(gateRenderedSite([{ path: "/", html: linked }], { ...record(), siteUrl: SITE, stock, media }))).toEqual([]);
  });

  it.each([
    ["an img src", `<img src="${PLANTED}" alt="">`],
    ["an img srcset entry", `<img src="/a.webp" srcset="/a-640.webp 640w, ${PLANTED}?w=1280 1280w" alt="">`],
    ["a picture source", `<picture><source type="image/webp" srcset="${PLANTED} 1x"><img src="/a.webp" alt=""></picture>`],
    ["a CSS url() in a style element", `<style>.x{background-image:url("${PLANTED}")}</style>`],
    ["a CSS url() in a style attribute", `<div style="background:url(${PLANTED}) center"></div>`],
    ["a CSS image-set()", `<div style='background-image:image-set("${PLANTED}" 1x)'></div>`],
    ["a protocol-relative src", `<img src="//images.pexels.com/photos/1.jpeg" alt="">`],
    ["a backslash src a browser reads as protocol-relative", `<img src="/\\images.pexels.com/photos/1.jpeg" alt="">`],
    ["an entity-encoded src", `<img src="https:&#x2F;&#x2F;images.pexels.com/photos/1.jpeg" alt="">`],
    ["an uppercase host", `<img src="HTTPS://IMAGES.PEXELS.COM/photos/1.jpeg" alt="">`],
    ["a data: URL", `<img src="data:image/png;base64,AAAA" alt="">`],
    ["a lazy-loading preload link", `<link rel="preload" as="image" href="${PLANTED}">`],
    ["an SVG image href", `<svg><image href="${PLANTED}"/></svg>`],
  ])("fails a planted images.pexels.com URL in %s", (_label, snippet) => {
    const findings = gateRenderedSite(plantHome(snippet), { ...record(), siteUrl: SITE, stock, media });
    expect(rules(findings)).toContain("INV-29 S2 third-party-image");
  });

  it("fails a planted Pexels og:image in the head", () => {
    const findings = gateRenderedSite(plantHome(`<meta property="og:image" content="${PLANTED}">`, "head"), { ...record(), siteUrl: SITE, stock, media });
    expect(rules(findings)).toContain("INV-29 S2 third-party-image");
  });

  it("allows root-relative and relative paths, and an absolute URL on the site's own canonical origin", () => {
    for (const ok of ["/_media/x/640.webp", "img/a.webp", `${SITE}/_media/x/640.webp`]) {
      expect(offOriginReason(ok, new URL(SITE).origin), ok).toBeNull();
    }
    expect(offOriginReason(`${SITE}/a.webp`, null)).not.toBeNull();
    expect(offOriginReason("https://vandenberg-roofing.customerready.app.evil.test/a.webp", new URL(SITE).origin)).not.toBeNull();
  });

  it("parses srcset and CSS the way a browser does", () => {
    expect(srcsetUrls("/a.webp 640w, /b.webp 1280w,/c.webp")).toEqual(["/a.webp", "/b.webp", "/c.webp"]);
    expect(srcsetUrls("/a,b.webp 1x, /c.webp 2x")).toEqual(["/a,b.webp", "/c.webp"]);
    expect(cssUrls(`a{b:url( 'x.png' )} c{d:u\\72l(${PLANTED})}`)).toEqual(["x.png", PLANTED]);
  });

  it("runs on every generation and passes the real fixture site", async () => {
    // The failing direction is proven in qa-rendered-wiring.test.ts, which
    // plants a Pexels URL into the rendered fixture page inside generateSite.
    const result = await generateSite(facts(), { proof: proof(), siteUrl: SITE });
    expect(result.qa.findings.filter((f) => f.rule.startsWith("INV-29"))).toEqual([]);
    expect(result.qa.passed).toBe(true);
  });
});

describe("band integrity (S6 retired 2026-09-26; placement, row match and count stand)", () => {
  const home = () => site().find((p) => p.path === "/")!;
  const swapHome = (fn: (html: string) => string) => site().map((p) => (p.path === "/" ? { ...p, html: fn(p.html) } : p));

  it("passes a band matching its placement and media row", () => {
    expect(home().html).toContain('class="atmos"');
    expect(blockers(gateRenderedSite(site(), { ...record(), siteUrl: SITE, stock, media }))).toEqual([]);
  });

  it("passes a band with no credit line at all: S6 is retired", () => {
    // A no-op once the renderer stops drawing the figcaption; until then it
    // strips it, so the gate is proven not to require it either way.
    const bare = swapHome((h) => h.replace(/<figcaption class="atmos-credit">[\s\S]*?<\/figcaption>/, ""));
    expect(bare.find((p) => p.path === "/")!.html).not.toMatch(/Photo by [^<]* on Pexels/);
    const findings = gateRenderedSite(bare, { ...record(), siteUrl: SITE, stock, media });
    expect(blockers(findings)).toEqual([]);
    expect(findings.map((f) => f.rule)).not.toContain("INV-29 S6 stock-credit-missing");
  });

  it("holds the band to its media row on id and alt, and no longer on the credit fields", () => {
    expect(rules(gateRenderedSite(site(), { ...record(), siteUrl: SITE, stock, media: [] }))).toContain("INV-29 stock-credit-unmatched");
    const otherId = [{ ...media[0]!, id: "00000000-0000-4000-8000-000000000000" }];
    expect(rules(gateRenderedSite(site(), { ...record(), siteUrl: SITE, stock, media: otherId }))).toContain("INV-29 stock-credit-unmatched");
    const wrongAlt = [{ ...media[0]!, altText: "A different sky" }];
    expect(rules(gateRenderedSite(site(), { ...record(), siteUrl: SITE, stock, media: wrongAlt }))).toContain("INV-29 stock-credit-unmatched");
    // The name and link are no longer on the page, so they are not compared.
    const otherCredit = [{ ...media[0]!, photographerName: "Someone Else", providerPageUrl: "https://www.pexels.com/photo/another-9/" }];
    expect(blockers(gateRenderedSite(site(), { ...record(), siteUrl: SITE, stock, media: otherCredit }))).toEqual([]);
  });

  it("fails a band with no placement record, a second band on a page, and a band loading another photo", () => {
    expect(rules(gateRenderedSite(site(), { ...record(), siteUrl: SITE, stock: [], media }))).toContain("INV-29 stock-unrecorded");
    const band = home().html.match(/<figure class="atmos"[\s\S]*?<\/figure>/)![0];
    const twice = swapHome((h) => h.replace("</main>", `${band}</main>`));
    expect(rules(gateRenderedSite(twice, { ...record(), siteUrl: SITE, stock, media }))).toContain("INV-29 stock-count");
    const other = swapHome((h) => h.replace(stock[0]!.variants.webp[1280], "/_media/other/1280.webp"));
    expect(rules(gateRenderedSite(other, { ...record(), siteUrl: SITE, stock, media }))).toContain("INV-29 stock-mismatch");
  });

  it("fails the same photo on two pages", () => {
    const band = home().html.match(/<figure class="atmos"[\s\S]*?<\/figure>/)![0];
    const cta = site().map((p) => (p.path === "/about" ? { ...p, html: p.html.replace("</main>", `${band}</main>`) } : p));
    expect(rules(gateRenderedSite(cta, { ...record(), siteUrl: SITE, stock, media }))).toContain("INV-29 stock-count");
  });

  it("keeps the band out of the word budget and reading grade", async () => {
    const port = memoryStockPort([libraryPhoto(1, { pack: "trades_replacement", subjectId: CUMULUS.id, altText: CUMULUS.alt })]);
    const withStock = await generateSite(facts(), { proof: proof(), siteUrl: SITE, stock: { port, slug: "vandenberg-roofing" } });
    const without = await generateSite(facts(), { proof: proof(), siteUrl: SITE });
    expect(withStock.stock).toHaveLength(1);
    expect(withStock.qa.passed).toBe(true);
    // The band renders, and not one counted word or grade point moves.
    expect(render("/", withStock.stock)).toContain('class="atmos"');
    expect(withStock.qa.metrics).toEqual(without.qa.metrics);
    expect(runQaGate(withStock.pages, facts(), plan.pack, proof()).metrics).toEqual(without.qa.metrics);
    expect(JSON.stringify(withStock.pages)).not.toContain("Pexels");
  });

  it("fails generated copy that writes a credit into counted copy", () => {
    const written = pages.map((p) =>
      p.path === "/" ? { ...p, sections: p.sections.map((s) => (s.kind === "faq" ? { ...s, body: "Photo by Jane Doe on Pexels." } : s)) } : p,
    );
    const findings = checkPlacedStock(stock, written, facts(), plan.pack);
    expect(findings.map((f) => f.rule)).toContain("INV-29 stock-credit-in-copy");
  });
});

describe("INV-30 B5: no third-party load of any kind reaches a page", () => {
  const B5 = "INV-30 B5 third-party-load";

  it("passes the rendered fixture in all five themes: self-hosted faces and one same-origin preload", () => {
    for (const theme of THEME_IDS) {
      const themed = { ...plan, theme };
      const html = pages.map((p) => ({
        path: p.path,
        html: renderSite({ facts: facts(), plan: themed, pages, activePath: p.path, siteUrl: SITE, proof: proof(), previewBanner: true, stock }),
      }));
      const home = html.find((p) => p.path === "/")!.html;
      expect(home, theme).toMatch(/<link rel="preload"[^>]*href="\/_fonts\/[^"]+\.woff2"/);
      expect(home, theme).toContain("@font-face");
      expect(home, theme).not.toMatch(/googleapis|gstatic/);
      expect(blockers(gateRenderedSite(html, { ...record(), siteUrl: SITE, stock, media })), theme).toEqual([]);
    }
  });

  it.each([
    ["the old Google Fonts stylesheet link", '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap">'],
    ["a gstatic @font-face", "<style>@font-face{font-family:X;src:url(https://fonts.gstatic.com/s/inter/v13/x.woff2) format('woff2')}</style>"],
    ["an @import by string", '<style>@import "https://fonts.googleapis.com/css2?family=Inter";</style>'],
    ["an @import by url()", "<style>@import url(//cdn.example.com/site.css);</style>"],
    ["a third-party preconnect", '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'],
    ["a dns-prefetch", '<link rel="dns-prefetch" href="//fonts.googleapis.com">'],
    ["a font preload off origin", '<link rel="preload" as="font" type="font/woff2" crossorigin href="https://fonts.gstatic.com/x.woff2">'],
    ["a prefetch", '<link rel="prefetch" href="https://cdn.example.com/next.html">'],
    ["a modulepreload", '<link rel="modulepreload" href="https://cdn.example.com/m.js">'],
    ["an alternate stylesheet", '<link rel="alternate stylesheet" href="https://cdn.example.com/alt.css">'],
    ["an uppercase rel", '<link REL="StyleSheet" HREF="HTTPS://CDN.EXAMPLE.COM/a.css">'],
    ["a base href", '<base href="https://cdn.example.com/">'],
    ["a script src", '<script type="application/ld+json" src="https://cdn.example.com/x.json"></script>'],
  ])("fails %s in the head", (_label, snippet) => {
    const findings = gateRenderedSite(plantHome(snippet, "head"), { ...record(), siteUrl: SITE, stock, media });
    expect(rules(findings)).toContain(B5);
    expect(rules(findings)).not.toContain("INV-29 S2 third-party-image");
  });

  it.each([
    ["an iframe src", '<iframe src="https://www.google.com/maps/embed?pb=x" title="map"></iframe>'],
    ["an iframe srcdoc", '<iframe srcdoc="&lt;p&gt;x" title="x"></iframe>'],
    ["a video src", '<video src="https://cdn.example.com/v.mp4"></video>'],
    ["an @import in a style attribute", "<div style=\"@import url('https://cdn.example.com/a.css')\"></div>"],
  ])("fails %s in the body", (_label, snippet) => {
    expect(rules(gateRenderedSite(plantHome(snippet), { ...record(), siteUrl: SITE, stock, media }))).toContain(B5);
  });

  it("allows a root-relative face, preload and stylesheet on the page's own origin", () => {
    const own =
      '<link rel="preload" as="font" type="font/woff2" crossorigin href="/_fonts/abc.woff2">' +
      `<link rel="stylesheet" href="${SITE}/site.css"><style>@font-face{font-family:Y;src:url(/_fonts/def.woff2) format("woff2")}</style>`;
    expect(blockers(gateRenderedSite(plantHome(own, "head"), { ...record(), siteUrl: SITE, stock, media }))).toEqual([]);
  });

  it("classifies CSS loads: @import and @font-face apart from image url()", () => {
    expect(
      cssLoads("@import url(a.css); @font-face{src:url(/f.woff2)} .x{background:url(/i.webp)} @imp\\6f rt 'b.css';").map((l) => `${l.kind}:${l.url}`),
    ).toEqual(["import:a.css", "font-face:/f.woff2", "url:/i.webp", "import:b.css"]);
  });
});

describe("M1: the gate reads scripts, comments and tags the way a browser does", () => {
  const RENDERED_JSONLD = /<script type="application\/ld\+json">[\s\S]*?<\/script>/;

  /** The home page with its own JSON-LD text replaced by `body`, planted raw. */
  function jsonld(body: string) {
    return site().map((p) => (p.path === "/" ? { ...p, html: p.html.replace(RENDERED_JSONLD, `<script type="application/ld+json">${body}</script>`) } : p));
  }

  it("passes the renderer's own JSON-LD, which escapes the probe strings", () => {
    const probe = "Acme</script x><svg onload=alert(document.domain)>";
    const f = { ...facts(), displayName: probe, legalName: probe };
    const html = renderSite({ facts: BusinessFacts.parse(f), plan, pages, activePath: "/", siteUrl: SITE, proof: proof(), previewBanner: true, stock });
    expect(html.match(RENDERED_JSONLD)![0]).toContain("Acme\\u003c/script x\\u003e");
    const findings = gateRenderedSite([{ path: "/", html }], { ...record(), siteUrl: SITE, stock, media });
    expect(findings.filter((x) => x.rule.startsWith("M1"))).toEqual([]);
  });

  it.each([
    ["a close with an attribute", '{"name":"Acme</script x><svg onload=alert(document.domain)>"}'],
    ["a close and a second script", '{"name":"</script><script>alert(1)</script>"}'],
    ["a close with a slash", '{"name":"Acme</script/><img src=x onerror=alert(1)>"}'],
    ["an uppercase close with a tab", '{"name":"Acme</SCRIPT\t><svg onload=alert(1)>"}'],
    ["a comment opener", '{"name":"<!--","x":"<script>"}'],
  ])("fails a probe planted raw in JSON-LD: %s", (_label, body) => {
    const findings = gateRenderedSite(jsonld(body), { ...record(), siteUrl: SITE, stock, media });
    expect(findings.some((x) => x.rule.startsWith("M1") || x.rule === "jsonld unparseable"), JSON.stringify(rules(findings))).toBe(true);
  });

  it("closes a script where a browser does, so the injected markup after `</script x>` is read as markup", () => {
    const findings = gateRenderedSite(jsonld('{"name":"Acme</script x><svg onload=alert(document.domain)>"}'), { ...record(), siteUrl: SITE, stock, media });
    expect(rules(findings)).toEqual(expect.arrayContaining(["M1 inline-handler", "jsonld unparseable"]));
    const second = gateRenderedSite(jsonld('{"name":"</script><script>alert(1)</script>"}'), { ...record(), siteUrl: SITE, stock, media });
    expect(rules(second)).toContain("M1 script-not-jsonld");
  });

  it("does not let a comment inside a script body hide the markup after the script's real close", () => {
    const findings = gateRenderedSite(jsonld('{"a":"<!--"}</script><img src="https://images.pexels.com/p.jpeg" alt=""><script type="application/ld+json">{"b":"-->"}'), {
      ...record(),
      siteUrl: SITE,
      stock,
      media,
    });
    expect(rules(findings)).toEqual(expect.arrayContaining(["M1 jsonld-markup", "INV-29 S2 third-party-image"]));
  });

  it("does not let a quoted attribute value open a script that hides markup", () => {
    const planted = `<div title="<script>"></div><img src="https://images.pexels.com/p.jpeg" alt=""><div title="</script>"></div>`;
    expect(rules(gateRenderedSite(plantHome(planted), { ...record(), siteUrl: SITE, stock, media }))).toContain("INV-29 S2 third-party-image");
  });

  it("ends a comment at `--!>` as a browser does", () => {
    const planted = `<!-- x --!><img src="https://images.pexels.com/p.jpeg" alt=""><!-- y -->`;
    expect(rules(gateRenderedSite(plantHome(planted), { ...record(), siteUrl: SITE, stock, media }))).toContain("INV-29 S2 third-party-image");
  });

  it("does not let RCDATA hide markup: a title closes at `</title`", () => {
    const planted = `<title><script></title><img src="https://images.pexels.com/p.jpeg" alt=""><title></script></title>`;
    expect(rules(gateRenderedSite(plantHome(planted, "head"), { ...record(), siteUrl: SITE, stock, media }))).toContain("INV-29 S2 third-party-image");
  });

  it.each([
    ["a classic script", "<script>alert(1)</script>"],
    ["a module script", '<script type="module">import "/x.js"</script>'],
    ["an inline handler", '<img src="/a.webp" alt="" onerror="alert(1)">'],
    ["a javascript: URL", '<a href=" java\tscript:alert(1)">x</a>'],
    ["an unclosed script", '<script type="application/ld+json">{}'],
    ["a style inside inline SVG", '<svg width="1" height="1"><style>.x{}</style></svg>'],
    ["a style inside MathML", "<math><style>.x{}</style></math>"],
    ["a style inside nested SVG left open by one close", '<svg><svg></svg><style>.x{}</style></svg>'],
    ["a noscript", '<noscript><img src="/a.webp" alt=""></noscript>'],
  ])("fails %s", (_label, snippet) => {
    const findings = gateRenderedSite(plantHome(snippet), { ...record(), siteUrl: SITE, stock, media });
    expect(rules(findings).some((r) => r.startsWith("M1")), JSON.stringify(rules(findings))).toBe(true);
  });

  /*
   * Foreign content ends at its matching close tag, as a browser's tree
   * builder leaves it, so markup after inline icons is read as HTML again
   * (ll4: the quote form's textarea follows the trade icons).
   */
  it.each([
    ["a textarea after a closed svg", '<svg width="1" height="1"><path d="M0 0"/></svg><textarea name="message"></textarea>'],
    ["a style after a closed svg", '<svg width="1" height="1"></svg><style>.x{}</style>'],
    ["a textarea after nested svgs both closed", "<svg><svg></svg></svg><textarea></textarea>"],
    ["a textarea after a self-closing svg", '<svg width="1" height="1"/><textarea></textarea>'],
    ["a textarea after closed MathML", "<math><mi>x</mi></math><textarea></textarea>"],
  ])("reads %s as HTML", (_label, snippet) => {
    const findings = gateRenderedSite(plantHome(snippet), { ...record(), siteUrl: SITE, stock, media });
    expect(rules(findings).filter((r) => r.startsWith("M1"))).toEqual([]);
  });
});

describe("JSON-LD as published: the subtype plus a second BreadcrumbList script (docs/08 section 3)", () => {
  const LD = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  /* The whole JSON-LD head the renderer emits: the business script and, off the home page, the crumbs. */
  const RENDERED_JSONLD = /<script type="application\/ld\+json">[\s\S]*?<\/script>(?:\n<script type="application\/ld\+json">[\s\S]*?<\/script>)?/;

  /** The head html.ts is asked to emit: the typed LocalBusiness, then, off the home page, the crumbs. */
  function publishedHead(path: string, f: BusinessFacts, labelOf: (p: string) => string | undefined, crumbJson = jsonForScript): string {
    // Issue #478 (J5): the owner's hours, when stored in a shape that reads unambiguously.
    const hours = openingHoursSpecification(f.hours);
    const json = hours.length > 0 ? { ...localBusinessJsonLd(f, SITE, plan.pack), openingHoursSpecification: hours } : localBusinessJsonLd(f, SITE, plan.pack);
    const business = `<script type="application/ld+json">${jsonForScript(json)}</script>`;
    if (path === "/") return business;
    return `${business}\n<script type="application/ld+json">${crumbJson(breadcrumbJsonLd({ path }, SITE, f.displayName, labelOf))}</script>`;
  }

  function published(f: BusinessFacts = facts(), labelOf = (p: string) => plan.pages.find((x) => x.path === p)?.navLabel, crumbJson = jsonForScript) {
    return site().map((p) => ({ ...p, html: p.html.replace(RENDERED_JSONLD, () => publishedHead(p.path, f, labelOf, crumbJson)) }));
  }

  it("is what html.ts renders, byte for byte, on every fixture page", () => {
    const labelOf = (p: string) => plan.pages.find((x) => x.path === p)?.navLabel;
    for (const p of site()) {
      expect(p.html.match(RENDERED_JSONLD)?.[0], p.path).toBe(publishedHead(p.path, facts(), labelOf));
      expect([...p.html.matchAll(LD)].length, p.path).toBe(p.path === "/" ? 1 : 2);
    }
  });

  it("passes every fixture page, and a service page carries both scripts", () => {
    const out = published();
    expect(blockers(gateRenderedSite(out, { ...record(), siteUrl: SITE, stock, media }))).toEqual([]);
    const inner = out.find((p) => p.path !== "/")!;
    const types = [...inner.html.matchAll(LD)].map((m) => (JSON.parse(m[1]!) as { "@type": string })["@type"]);
    expect(types).toEqual(["RoofingContractor", "BreadcrumbList"]);
  });

  it("M1 holds in the second script: a probe in a nav label and the name is escaped and round-trips", () => {
    const probe = "Acme</script x><svg onload=alert(document.domain)><!--";
    const f = BusinessFacts.parse({ ...facts(), displayName: probe, legalName: probe });
    const out = published(f, () => probe);
    const findings = gateRenderedSite(out, { ...record(), siteUrl: SITE, stock, media });
    expect(findings.filter((x) => x.rule.startsWith("M1") || x.rule === "jsonld unparseable")).toEqual([]);
    const inner = out.find((p) => p.path !== "/")!;
    const crumbs = [...inner.html.matchAll(LD)].map((m) => JSON.parse(m[1]!) as { itemListElement?: { name: string }[] })[1]!;
    expect(crumbs.itemListElement!.map((i) => i.name)).toEqual([probe, probe]);
  });

  it("reads the second script too: the same probe written with bare JSON.stringify fails", () => {
    const probe = "Acme</script x><svg onload=alert(document.domain)>";
    const findings = gateRenderedSite(published(facts(), () => probe, (v) => JSON.stringify(v)), { ...record(), siteUrl: SITE, stock, media });
    expect(rules(findings)).toEqual(expect.arrayContaining(["M1 inline-handler", "jsonld unparseable"]));
    // A raw `<` that closes nothing is still refused in the second script.
    const opener = gateRenderedSite(published(facts(), () => "<!-- x", (v) => JSON.stringify(v)), { ...record(), siteUrl: SITE, stock, media });
    expect(rules(opener)).toContain("M1 jsonld-markup");
  });

  it("S5 holds in the second script: a stock image there fails", () => {
    const withImage = (v: unknown) => jsonForScript({ ...(v as object), image: `${SITE}${stock[0]!.variants.webp[1280]}` });
    expect(rules(gateRenderedSite(published(facts(), undefined, withImage), { ...record(), siteUrl: SITE, stock, media }))).toContain("INV-29 S5 stock-in-jsonld");
  });
});
