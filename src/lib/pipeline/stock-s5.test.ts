import { beforeAll, describe, expect, it } from "vitest";
import { join } from "node:path";
import { BusinessFacts, type SitePage, type SitePlan } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { PACK_IDS, PACKS } from "@/lib/industry/packs";
import { STOCK_SUBJECTS, stockSubject } from "@/lib/industry/stock-subjects";
import { readiness, slotsFor } from "@/lib/photos/slots";
import { type OwnerImage, type OwnerPlacement, type PlacedImage, type StockImage } from "@/lib/photos/stock";
import { canPublishCityPage } from "@/lib/seo";
import { renderSite } from "@/lib/render/html";
import type { StockPlacedMedia } from "@/lib/schemas/stock";
import { generateSite } from "./run";
import { loadFixtureProof } from "./fixture-proof";
import { runQaGate } from "./qa";
import { checkPlacedStock } from "./qa-stock";
import { gateRenderedSite } from "./qa-rendered";
import { localBusinessJsonLd } from "./dress";
import { localPhotoFor, ownerSlotIdsFrom, placeStock, stockAltProblem } from "./stock";
import { libraryPhoto, memoryStockPort } from "./stock-testing";

/**
 * INV-29 condition S5, placement. One named test per clause:
 *
 *   S5.1 no stock media resolves into an owner SlotKind
 *   S5.2 stock never enters JSON-LD image or logo
 *   S5.3 stock never enters og:image
 *   S5.4 stock never satisfies canPublishCityPage's localPhoto
 *   S5.5 stock never satisfies a pack's required proof or photo readiness
 *   S5.6 no stock image renders inside a review or testimonial component
 *   S5.7 the stock alt template never yields the business name, "we", "our" or a place
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const ROOFING = join(FIXTURES, "vandenberg-roofing");
const SITE = "https://vandenberg-roofing.customerready.app";
const facts = () => BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
const proof = () => loadFixtureProof(ROOFING);
const CUMULUS = stockSubject("trades_replacement", "cumulus-sky")!;

/** Every fixture tenant this repository carries, plus the design tests' tenant. */
const FIXTURE_TENANTS: Record<string, BusinessFacts> = {
  "vandenberg-roofing": BusinessFacts.parse(loadFixture(ROOFING, "facts.json")),
  "bare-listing": BusinessFacts.parse(loadFixture(join(FIXTURES, "bare-listing"), "facts.json")),
  "stock-positions tenant": BusinessFacts.parse({
    tenantId: "11111111-1111-4111-8111-111111111111",
    legalName: "Vandenberg Roofing LLC",
    displayName: "Vandenberg Roofing",
    city: "Grosse Pointe Woods",
    serviceArea: ["St. Clair Shores", "Roseville"],
    people: [{ name: "Pete Vandenberg", role: "Owner" }],
  }),
};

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
  const port = memoryStockPort([libraryPhoto(1, { pack: "trades_replacement", subjectId: CUMULUS.id, altText: CUMULUS.alt })]);
  const result = await generateSite(facts(), { proof: proof(), siteUrl: SITE, stock: { port, slug: "vandenberg-roofing" } });
  expect(result.qa.passed).toBe(true);
  plan = result.plan;
  pages = result.pages;
  stock = result.stock;
  media = [...port.minted.values()];
  expect(stock).toHaveLength(1);
});

const renderAll = () =>
  pages.map((p) => ({
    path: p.path,
    html: renderSite({ facts: facts(), plan, pages, activePath: p.path, siteUrl: SITE, proof: proof(), previewBanner: true, stock }),
  }));
const rules = (f: { rule: string; severity: string }[]) => f.filter((x) => x.severity === "blocker").map((x) => x.rule);

describe("INV-29 S5, placement", () => {
  it("S5.1 no stock media resolves into an owner SlotKind", () => {
    const image = stock[0]!;
    // The type union: a StockImage is not an owner placement.
    // @ts-expect-error a StockImage does not type as an OwnerPlacement (bound 1 is a type error first).
    const asOwner: OwnerPlacement = image;
    void asOwner;

    // At runtime, against hand-built data the compiler cannot see: a stock
    // object carrying an owner slot, an owner object claiming a stock slot.
    const smuggled = { ...image, slotKind: "hero", slotId: "truck" } as unknown as PlacedImage;
    const ownerOnStock: OwnerImage = { source: "owner", slotKind: "crew", slotId: "stock:atmosphere", mediaId: "m-2", alt: "The crew." };
    const realOwner: OwnerImage = { source: "owner", slotKind: "crew", slotId: "crew", mediaId: "m-3", alt: "The crew on a job." };
    const ids = ownerSlotIdsFrom([image, smuggled, ownerOnStock, realOwner]);
    expect([...ids]).toEqual(["crew"]);

    const findings = checkPlacedStock([smuggled, ownerOnStock], pages, facts(), plan.pack);
    expect(rules(findings).filter((r) => r === "INV-29 S5 stock-in-owner-slot")).toHaveLength(2);

    // No owner slot id in any pack is a stock slot id, and the placed image names none.
    for (const id of PACK_IDS) for (const slot of slotsFor(id)) expect(slot.id.startsWith("stock:")).toBe(false);
    expect(Object.keys(image)).not.toContain("slotKind");
    expect(Object.keys(image)).not.toContain("slotId");
  });

  it("S5.2 stock never enters JSON-LD image or logo", () => {
    const json = localBusinessJsonLd(facts(), SITE);
    expect(json).not.toHaveProperty("image");
    expect(json).not.toHaveProperty("logo");
    for (const page of renderAll()) {
      // Every JSON-LD script, not only the first: a page may also carry a BreadcrumbList.
      const scripts = [...page.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
      expect(scripts.length).toBeGreaterThan(0);
      for (const ld of scripts) {
        expect(ld).not.toContain("_media");
        expect(ld.toLowerCase()).not.toContain("pexels");
      }
    }
    // And the gate refuses it if anything ever puts it there.
    const planted = renderAll().map((p) =>
      p.path === "/"
        ? { ...p, html: p.html.replace(/"@type":"(\w+)",/, `"@type":"$1","image":"${SITE}${stock[0]!.variants.webp[1280]}","logo":{"url":"${stock[0]!.credit.pageUrl}"},`) }
        : p,
    );
    const found = rules(gateRenderedSite(planted, { siteUrl: SITE, stock, media, pack: plan.pack, facts: facts() }));
    expect(found.filter((r) => r === "INV-29 S5 stock-in-jsonld")).toHaveLength(2);
  });

  it("S5.3 stock never enters og:image", () => {
    // The only share image is the generated card (issue #485), never a stock file.
    for (const page of renderAll()) {
      const images = [...page.html.matchAll(/<meta (?:property="og:image"|name="twitter:image") content="([^"]*)">/g)].map((m) => m[1]);
      for (const image of images) expect(image).toBe(`${SITE}/_share-card.png`);
    }
    const planted = renderAll().map((p) =>
      p.path === "/" ? { ...p, html: p.html.replace("</head>", `<meta property="og:image" content="${SITE}${stock[0]!.variants.webp[1280]}"></head>`) } : p,
    );
    // Own origin, so S2 is satisfied; S5 still refuses it because it is stock.
    const found = rules(gateRenderedSite(planted, { siteUrl: SITE, stock, media, pack: plan.pack, facts: facts() }));
    expect(found).toContain("INV-29 S5 stock-in-og-image");
    expect(found).not.toContain("INV-29 S2 third-party-image");
  });

  it("S5.4 stock never satisfies canPublishCityPage's localPhoto", () => {
    const city = "St. Clair Shores";
    const stockInTown = { ...stock[0]!, town: city } as StockImage & { town: string };
    expect(localPhotoFor(city, [stock[0]!, stockInTown])).toBe(false);
    const verdict = canPublishCityPage({
      city,
      localJob: "Two slopes replaced on a 1955 ranch, May 2026",
      localPhoto: localPhotoFor(city, [stockInTown]),
      localDetail: "Most lakefront streets have original plank decking",
      linkedFromNav: true,
    });
    expect(verdict.publishable).toBe(false);
    expect(verdict.missing).toContain("a review or a photo from this city");
    // The control: an owner photo recorded in that town does count.
    const owner = { source: "owner", slotKind: "job_after", slotId: "job1_after", mediaId: "m-9", alt: "A finished roof.", town: city } as const;
    expect(localPhotoFor(city, [owner])).toBe(true);
  });

  it("S5.5 stock never satisfies a pack's required proof or photo readiness", () => {
    for (const id of PACK_IDS) {
      const none = readiness(id, ownerSlotIdsFrom([]));
      const withStock = readiness(id, ownerSlotIdsFrom([...stock, { ...stock[0]!, mediaId: "m-2" }]));
      expect(withStock).toEqual(none);
      // A stock slot id handed straight to readiness is not an owner slot either.
      expect(readiness(id, new Set(["stock:atmosphere"]))).toEqual(none);
    }
    // Required proof sections: a home page missing the pack's gallery still fails with stock placed.
    const home = pages.find((p) => p.path === "/")!;
    const cut = [{ ...home, sections: home.sections.filter((s) => s.kind !== "gallery") }, ...pages.filter((p) => p.path !== "/")];
    const report = runQaGate(cut, facts(), plan.pack, proof());
    expect(PACKS[plan.pack].required).toContain("gallery");
    expect(report.findings.some((f) => f.rule === "pack missing-required-section" && f.detail.includes('"gallery"'))).toBe(true);
    expect(checkPlacedStock(stock, cut, facts(), plan.pack)).toEqual([]);
  });

  it("S5.6 no stock image renders inside a review or testimonial component", () => {
    const home = renderAll().find((p) => p.path === "/")!;
    const reviews = home.html.match(/<section id="reviews"[\s\S]*?<\/section>/)![0];
    expect(reviews).toContain("<blockquote>");
    expect(reviews).not.toContain("_media");
    expect(reviews).not.toContain("atmos");
    // The band is between sections, never in one.
    expect(rules(gateRenderedSite(renderAll(), { siteUrl: SITE, stock, media, pack: plan.pack, facts: facts() }))).toEqual([]);

    // Planted inside the review component, the gate refuses it.
    const band = home.html.match(/<figure class="atmos"[\s\S]*?<\/figure>/)![0];
    const moved = renderAll().map((p) =>
      p.path === "/" ? { ...p, html: p.html.replace(band, "").replace("<blockquote>", `<blockquote>${band}`) } : p,
    );
    const found = rules(gateRenderedSite(moved, { siteUrl: SITE, stock, media, pack: plan.pack, facts: facts() }));
    expect(found).toContain("INV-29 S5 stock-in-review");
    expect(found).toContain("INV-29 S5 stock-inside-section");

    // A bare stock img in the review list, outside any band, is refused as well.
    const bare = renderAll().map((p) =>
      p.path === "/" ? { ...p, html: p.html.replace("<blockquote>", `<blockquote><img src="${stock[0]!.variants.webp[640]}" alt="">`) } : p,
    );
    const bareFound = rules(gateRenderedSite(bare, { siteUrl: SITE, stock, media, pack: plan.pack, facts: facts() }));
    expect(bareFound).toContain("INV-29 S5 stock-in-review");
    expect(bareFound).toContain("INV-29 S5 stock-outside-band");
  });

  it("S5.7 the stock alt template never yields the business name, we, our, or a place", () => {
    let checked = 0;
    for (const id of PACK_IDS) {
      for (const subject of STOCK_SUBJECTS[id].subjects) {
        for (const [tenant, tenantFacts] of Object.entries(FIXTURE_TENANTS)) {
          expect(stockAltProblem(subject.alt, tenantFacts), `${id}/${subject.id} for ${tenant}: "${subject.alt}"`).toBeNull();
          expect(subject.alt).not.toMatch(/\b(we|our|ours|us)\b/i);
          expect(subject.alt.toLowerCase()).not.toContain(tenantFacts.displayName.toLowerCase());
          for (const place of [tenantFacts.city, ...tenantFacts.serviceArea].filter(Boolean) as string[]) {
            expect(subject.alt.toLowerCase()).not.toContain(place.toLowerCase());
          }
          checked += 1;
        }
      }
    }
    expect(checked).toBe(PACK_IDS.reduce((n, id) => n + STOCK_SUBJECTS[id].subjects.length, 0) * Object.keys(FIXTURE_TENANTS).length);

    // The check bites: each forbidden form, planted, is refused.
    const f = FIXTURE_TENANTS["vandenberg-roofing"]!;
    expect(stockAltProblem("Clouds over Vandenberg Roofing.", f)).toMatch(/business/);
    expect(stockAltProblem("Clouds over Vandenberg.", f)).toMatch(/business/);
    expect(stockAltProblem("We love a blue sky.", f)).toMatch(/first person/);
    expect(stockAltProblem("Our sky at dawn.", f)).toMatch(/first person/);
    expect(stockAltProblem("Clouds over St. Clair Shores.", f)).toMatch(/place/);
    expect(stockAltProblem("Clouds over Roseville.", f)).toMatch(/place/);
    expect(stockAltProblem("A Michigan sky.", f)).toMatch(/place/);
    // A tenant named for the sky loses the sky: the template is tenant-blind, the check is not.
    const sky = BusinessFacts.parse({ ...f, displayName: "Blue Sky Roofing", legalName: "Blue Sky Roofing LLC" });
    expect(stockAltProblem(CUMULUS.alt, sky)).toMatch(/business/);
    // And the gate refuses a placed image whose alt fails, for that tenant.
    expect(rules(checkPlacedStock(stock, pages, sky, plan.pack))).toContain("INV-29 S5 stock-alt");
  });
});
