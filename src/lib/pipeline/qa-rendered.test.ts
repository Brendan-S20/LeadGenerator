import { beforeAll, describe, expect, it } from "vitest";
import { join } from "node:path";
import { BusinessFacts, type SitePage, type SitePlan } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { stockSubject } from "@/lib/industry/stock-subjects";
import { renderSite } from "@/lib/render/html";
import type { StockImage } from "@/lib/photos/stock";
import type { StockPlacedMedia } from "@/lib/schemas/stock";
import { generateSite } from "./run";
import { loadFixtureProof } from "./fixture-proof";
import { runQaGate } from "./qa";
import { checkPlacedStock } from "./qa-stock";
import { cssUrls, gateRenderedSite, offOriginReason, srcsetUrls } from "./qa-rendered";
import { placeStock } from "./stock";
import { libraryPhoto, memoryStockPort } from "./stock-testing";

/**
 * The rendered gate. INV-29 S2 (no third-party image host, proven with a
 * planted images.pexels.com URL in the fixture's own rendered page) and the
 * ADR-0020 credit integrity check (S6).
 */

const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SITE = "https://vandenberg-roofing.northlight.site";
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
    expect(blockers(gateRenderedSite(site([]), { siteUrl: SITE }))).toEqual([]);
    expect(blockers(gateRenderedSite(site(), { siteUrl: SITE, stock, media }))).toEqual([]);
  });

  it("does not read head metadata or links as image sources: canonical, fonts, the claim link, the credit anchor", () => {
    const home = render("/");
    expect(home).toContain('rel="canonical"');
    expect(home).toContain("fonts.googleapis.com");
    expect(home).toContain('href="https://www.pexels.com/photo/');
    expect(blockers(gateRenderedSite([{ path: "/", html: home }], { siteUrl: SITE, stock, media }))).toEqual([]);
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
    const findings = gateRenderedSite(plantHome(snippet), { siteUrl: SITE, stock, media });
    expect(rules(findings)).toContain("INV-29 S2 third-party-image");
  });

  it("fails a planted Pexels og:image in the head", () => {
    const findings = gateRenderedSite(plantHome(`<meta property="og:image" content="${PLANTED}">`, "head"), { siteUrl: SITE, stock, media });
    expect(rules(findings)).toContain("INV-29 S2 third-party-image");
  });

  it("allows root-relative and relative paths, and an absolute URL on the site's own canonical origin", () => {
    for (const ok of ["/_media/x/640.webp", "img/a.webp", `${SITE}/_media/x/640.webp`]) {
      expect(offOriginReason(ok, new URL(SITE).origin), ok).toBeNull();
    }
    expect(offOriginReason(`${SITE}/a.webp`, null)).not.toBeNull();
    expect(offOriginReason("https://vandenberg-roofing.northlight.site.evil.test/a.webp", new URL(SITE).origin)).not.toBeNull();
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

describe("credit integrity (ADR-0020 decision 5, S6)", () => {
  const home = () => site().find((p) => p.path === "/")!;
  const swapHome = (fn: (html: string) => string) => site().map((p) => (p.path === "/" ? { ...p, html: fn(p.html) } : p));

  it("passes a band carrying its credit line, matching the media row", () => {
    expect(home().html).toContain('class="atmos"');
    expect(blockers(gateRenderedSite(site(), { siteUrl: SITE, stock, media }))).toEqual([]);
  });

  it("fails a band whose credit line is missing", () => {
    expect(home().html).toMatch(/<figcaption class="atmos-credit">/);
    const pages2 = swapHome((h) => h.replace(/<figcaption class="atmos-credit">[\s\S]*?<\/figcaption>/, ""));
    expect(rules(gateRenderedSite(pages2, { siteUrl: SITE, stock, media }))).toContain("INV-29 S6 stock-credit-missing");
  });

  it("fails a credit that links elsewhere or reads differently", () => {
    const moved = swapHome((h) => h.replace(stock[0]!.credit.pageUrl, "https://www.pexels.com/photo/another-9/"));
    expect(rules(gateRenderedSite(moved, { siteUrl: SITE, stock, media }))).toContain("INV-29 S6 stock-credit-missing");
    const renamed = swapHome((h) => h.replace(`Photo by ${stock[0]!.credit.photographerName} on Pexels`, "Photo on Pexels"));
    expect(rules(gateRenderedSite(renamed, { siteUrl: SITE, stock, media }))).toContain("INV-29 S6 stock-credit-missing");
  });

  it("fails a credit that does not match the tenant media row", () => {
    const wrongRow = [{ ...media[0]!, photographerName: "Someone Else" }];
    expect(rules(gateRenderedSite(site(), { siteUrl: SITE, stock, media: wrongRow }))).toContain("INV-29 stock-credit-unmatched");
    expect(rules(gateRenderedSite(site(), { siteUrl: SITE, stock, media: [] }))).toContain("INV-29 stock-credit-unmatched");
  });

  it("fails a band with no placement record, a second band on a page, and a band loading another photo", () => {
    expect(rules(gateRenderedSite(site(), { siteUrl: SITE, stock: [], media }))).toContain("INV-29 stock-unrecorded");
    const band = home().html.match(/<figure class="atmos"[\s\S]*?<\/figure>/)![0];
    const twice = swapHome((h) => h.replace("</main>", `${band}</main>`));
    expect(rules(gateRenderedSite(twice, { siteUrl: SITE, stock, media }))).toContain("INV-29 stock-count");
    const other = swapHome((h) => h.replace(stock[0]!.variants.webp[1280], "/_media/other/1280.webp"));
    expect(rules(gateRenderedSite(other, { siteUrl: SITE, stock, media }))).toContain("INV-29 stock-mismatch");
  });

  it("fails the same photo on two pages", () => {
    const band = home().html.match(/<figure class="atmos"[\s\S]*?<\/figure>/)![0];
    const cta = site().map((p) => (p.path === "/about" ? { ...p, html: p.html.replace("</main>", `${band}</main>`) } : p));
    expect(rules(gateRenderedSite(cta, { siteUrl: SITE, stock, media }))).toContain("INV-29 stock-count");
  });

  it("keeps the credit out of the word budget and reading grade", async () => {
    const port = memoryStockPort([libraryPhoto(1, { pack: "trades_replacement", subjectId: CUMULUS.id, altText: CUMULUS.alt })]);
    const withStock = await generateSite(facts(), { proof: proof(), siteUrl: SITE, stock: { port, slug: "vandenberg-roofing" } });
    const without = await generateSite(facts(), { proof: proof(), siteUrl: SITE });
    expect(withStock.stock).toHaveLength(1);
    expect(withStock.qa.passed).toBe(true);
    // The band and its credit render, and not one counted word or grade point moves.
    const credit = `Photo by ${withStock.stock[0]!.credit.photographerName} on Pexels`;
    expect(render("/", withStock.stock)).toContain(credit);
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
