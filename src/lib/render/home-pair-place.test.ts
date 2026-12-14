import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan, ProofFeed } from "@/lib/schemas/site";
import { HOME_PAIR_PLACE_PACKS, PACKS, type PackId } from "@/lib/industry/packs";
import { gateRenderedSite } from "@/lib/pipeline/qa-rendered";
import { requiredHomeSections } from "@/lib/pipeline/plan-shape";
import type { OwnerPhotoMap, OwnerPhotoRender } from "@/lib/photos/owner";
import type { OwnerMediaRow } from "@/lib/providers/db/types";
import { ownerRenderOf } from "@/app/_lib/photos/promote";
import { withOwnerGallery } from "@/app/_lib/owner-gallery/serve";
import { renderSite } from "./html";

/**
 * Issue #307 follow-up: six packs take one optional owner before and after
 * pair (PR #308) and had no home band to draw it in. Each now has "gallery" in
 * its home order, just before reviews, and the renderer adds that band to "/"
 * only when the pair is drawable. No pair, no band.
 */

const FIVE = ["trades_emergency", "auto_marine", "professional_b2b", "medical_dental", "apparel_print", "showroom_retail"] as const satisfies readonly PackId[];

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000ac",
  legalName: "Test Business LLC",
  displayName: "Test Business",
  phone: "(517) 555-0102",
  city: "Okemos",
  services: [{ name: "General service" }],
});

const plan = (pack: PackId) =>
  SitePlan.parse({
    tone: "plainspoken",
    theme: PACKS[pack].themes[0],
    pack,
    pages: [
      { path: "/", title: "Home", navLabel: "Home", purpose: "Home", sections: ["hero", "services", "reviews", "cta"] },
      { path: "/about", title: "About", navLabel: "About", purpose: "About", sections: ["hero", "cta"] },
    ],
  });

const PAGES = [
  SitePage.parse({
    path: "/",
    title: "Home",
    metaDescription: "A local business in Okemos, Michigan, that answers its own phone and does the work itself.",
    sections: [
      { kind: "hero", heading: "Work in Okemos" },
      { kind: "services", heading: "What we do", items: [{ title: "General service", text: "The work, done here." }] },
      { kind: "reviews", heading: "What people say" },
      { kind: "cta", heading: "Get in touch" },
    ],
  }),
  SitePage.parse({
    path: "/about",
    title: "About",
    metaDescription: "A small local business in Okemos, Michigan, run by the owner with a small crew since 2001.",
    sections: [
      { kind: "hero", heading: "A small company" },
      { kind: "cta", heading: "Talk to the owner" },
    ],
  }),
];

function photo(id: string, slot: "job_before" | "job_after", width = 1600, height = 1200): OwnerPhotoRender {
  const row = { id, width, height, altText: "The work, from the front" } as unknown as OwnerMediaRow;
  return ownerRenderOf(row, slot);
}
const PAIR: OwnerPhotoMap = { job_before: photo("pair-before", "job_before"), job_after: photo("pair-after", "job_after") };

const render = (pack: PackId, activePath: string, ownerPhotos?: OwnerPhotoMap, previewBanner = false, pages = PAGES) =>
  renderSite({
    facts: FACTS,
    plan: plan(pack),
    pages,
    activePath,
    siteUrl: "https://test-business.customerready.app",
    previewBanner,
    /* A published page draws its reviews band only with a review to show (#763). */
    proof: ProofFeed.parse({ reviews: [{ provenance: "owner_supplied", author: "Dale R.", rating: 5, body: "Good work." }] }),
    ...(ownerPhotos ? { ownerPhotos } : {}),
  });

const bandIds = (html: string) => [...html.matchAll(/<section id="([a-z_]+)" /g)].map((m) => m[1]);
const gallery = (html: string) => /<section id="gallery" [\s\S]*?<\/section>/.exec(html)?.[0] ?? "";

describe("a home place for the one owner pair on six packs (issue #307 follow-up)", () => {
  it("names exactly the six packs, and each lists gallery just before reviews and never as required", () => {
    expect([...HOME_PAIR_PLACE_PACKS].sort()).toEqual([...FIVE].sort());
    for (const id of FIVE) {
      const home = PACKS[id].home;
      expect(home.indexOf("gallery"), id).toBe(home.indexOf("reviews") - 1);
      expect(PACKS[id].required, id).not.toContain("gallery");
    }
  });

  it("leaves the roofing and showroom home orders as they were, and places the pair for showroom", () => {
    expect(PACKS.trades_replacement.home).toEqual([
      "hero", "trust_bar", "services", "gallery", "reviews", "pricing", "financing", "process", "service_area", "team", "faq", "cta",
    ]);
    expect(PACKS.showroom_retail.home).toEqual(["hero", "catalog", "brands", "showroom", "services", "gallery", "reviews", "financing", "faq", "cta"]);
    expect(HOME_PAIR_PLACE_PACKS.has("trades_replacement")).toBe(false);
    expect(HOME_PAIR_PLACE_PACKS.has("showroom_retail")).toBe(true);
  });

  it("keeps a missing pair from gating the plan: gallery is never required, written or waiting, for the six", () => {
    for (const id of FIVE) {
      const r = requiredHomeSections(id, FACTS);
      expect([...r.write, ...r.served, ...r.waiting.map((w) => w.kind)], id).not.toContain("gallery");
    }
  });

  for (const id of FIVE) {
    describe(id, () => {
      it("draws the pair in a gallery band between services and reviews when the pair is drawable", () => {
        const html = render(id, "/", PAIR);
        expect(bandIds(html)).toEqual(["services", "gallery", "reviews", "cta"]);
        const band = gallery(html);
        expect(band).toContain("<h2>Before and after</h2>");
        expect(band).toContain('<figure class="job filled">');
        expect(band).toContain("/_media/pair-before/");
        expect(band).toContain("/_media/pair-after/");
        expect(band).not.toContain('<ul class="jobs">');
        expect(band).not.toContain("band-lead");
        const blockers = gateRenderedSite([{ path: "/", html }], { siteUrl: "https://test-business.customerready.app", ownerPhotos: PAIR, pack: id })
          .filter((f) => f.severity === "blocker" && f.rule.startsWith("ADR-0019"));
        expect(blockers).toEqual([]);
      });

      it("adds no gallery band when there is no pair, half a pair, or a pair under the floor, published or preview", () => {
        const half: OwnerPhotoMap = { job_before: PAIR.job_before! };
        const small: OwnerPhotoMap = { job_before: photo("s-b", "job_before", 400, 300), job_after: photo("s-a", "job_after", 400, 300) };
        for (const photos of [undefined, {}, half, small]) {
          for (const preview of [false, true]) {
            const html = render(id, "/", photos, preview);
            expect(html, JSON.stringify({ photos: photos && Object.keys(photos), preview })).not.toContain('<section id="gallery" ');
            expect(bandIds(html)).toEqual(["services", "reviews", "cta"]);
          }
        }
      });

      it("adds the band on the home page only", () => {
        expect(render(id, "/about", PAIR)).not.toContain('<section id="gallery" ');
      });

      it("puts the band at the end when no band the order sets after it is on the page", () => {
        const short = [SitePage.parse({ ...PAGES[0]!, sections: PAGES[0]!.sections.slice(0, 2) }), PAGES[1]!];
        expect(bandIds(render(id, "/", PAIR, false, short))).toEqual(["services", "gallery"]);
      });
    });
  }

  it("does not add a band for roofing, whose gallery is planned from confirmed jobs", () => {
    for (const id of ["trades_replacement"] as const) {
      expect(render(id, "/", PAIR)).not.toContain('<section id="gallery" ');
    }
  });

  it("never adds a second band when the plan already carries a gallery", () => {
    const withJobs = BusinessFacts.parse({ ...FACTS, gallery: [{ caption: "Replaced a water heater", town: "Haslett", date: "June 2026" }] });
    const pages = [
      SitePage.parse({
        ...PAGES[0]!,
        sections: [
          ...PAGES[0]!.sections.slice(0, 2),
          { kind: "gallery", heading: "Recent jobs", gallery: [{ caption: "Replaced a water heater", town: "Haslett", date: "June 2026" }] },
          ...PAGES[0]!.sections.slice(2),
        ],
      }),
      PAGES[1]!,
    ];
    const html = renderSite({ facts: withJobs, plan: plan("trades_emergency"), pages, activePath: "/", siteUrl: "https://test-business.customerready.app", previewBanner: false, ownerPhotos: PAIR });
    expect(html.match(/<section id="gallery" /g)).toHaveLength(1);
    expect(html).toContain("<h2>Recent jobs</h2>");
  });
  it("on Growth and Command the full owner gallery fills that band, with the placed pair kept first; Foundation's page stays the one pair", () => {
    for (const id of FIVE) {
      const stored = render(id, "/", PAIR);
      const pairs = [1, 2].map((n) => ({ before: photo(`g${n}-b`, "job_before"), after: photo(`g${n}-a`, "job_after"), caption: `Job ${n}` }));
      const growth = withOwnerGallery(stored, pairs);
      expect(growth.match(/<section id="gallery" /g), id).toHaveLength(1);
      const band = gallery(growth);
      expect(band.match(/class="job filled og-pair"/g), id).toHaveLength(2);
      expect(band.indexOf("/_media/pair-before/"), id).toBeGreaterThan(-1);
      expect(band.indexOf("/_media/pair-before/"), id).toBeLessThan(band.indexOf("/_media/g1-b/"));
      // Foundation draws no owner gallery rows (galleryPairsFor returns none), so the stored page is served as is.
      expect(withOwnerGallery(stored, []), id).toBe(stored);
    }
  });
});
