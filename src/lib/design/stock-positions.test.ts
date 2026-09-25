import { describe, expect, it } from "vitest";
import { PACK_IDS, PACKS } from "@/lib/industry/packs";
import { eligibleStockSubjects } from "@/lib/industry/stock-subjects";
import { STOCK_SLOT_KINDS, isStockSafeNeighbor, type StockImage } from "@/lib/photos/stock";
import { BusinessFacts, SitePage, type Section } from "@/lib/schemas/site";
import {
  STOCK_MAX_PAGES,
  STOCK_MIN_AFTER_INDEX,
  STOCK_POSITIONS,
  claimInSection,
  resolveStockBand,
} from "./stock-positions";

/**
 * The position map against ADR-0020's neighbour and count rules, and the
 * render-time skip rule against INV-29 bound 4.
 */

describe("STOCK_POSITIONS, the fixed per-pack map", () => {
  const all = PACK_IDS.flatMap((id) => STOCK_POSITIONS[id].map((p) => ({ pack: id, ...p })));

  it("has an entry for every pack, and an empty list is allowed", () => {
    for (const id of PACK_IDS) expect(Array.isArray(STOCK_POSITIONS[id])).toBe(true);
  });

  it("uses only live stock kinds", () => {
    for (const p of all) expect(STOCK_SLOT_KINDS).toContain(p.kind);
  });

  it("gives every position a unique id across packs", () => {
    const ids = all.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("puts both neighbours of every position in STOCK_SAFE_NEIGHBORS, in the pack's own home order", () => {
    for (const p of all) {
      expect(p.page).toBe("/");
      const order = PACKS[p.pack].home;
      const i = order.indexOf(p.after);
      expect(i, `${p.id}: ${p.after} is not in ${p.pack}'s home order`).toBeGreaterThanOrEqual(0);
      const next = order[i + 1];
      expect(next, `${p.id}: nothing follows ${p.after}`).toBeDefined();
      expect(isStockSafeNeighbor(p.after), `${p.id}: ${p.after} is not a safe neighbour`).toBe(true);
      expect(isStockSafeNeighbor(next!), `${p.id}: ${next} is not a safe neighbour`).toBe(true);
    }
  });

  it("never places a band before the third section", () => {
    for (const p of all) expect(PACKS[p.pack].home.indexOf(p.after)).toBeGreaterThanOrEqual(STOCK_MIN_AFTER_INDEX);
  });

  it("holds one band per page and at most two pages per pack", () => {
    for (const id of PACK_IDS) {
      const pages = STOCK_POSITIONS[id].map((p) => p.page);
      expect(new Set(pages).size, `${id}: two positions on one page`).toBe(pages.length);
      expect(pages.length).toBeLessThanOrEqual(STOCK_MAX_PAGES);
    }
  });

  it("only maps a pack that has an approved subject for the kind", () => {
    for (const p of all) expect(eligibleStockSubjects(p.pack, p.kind).length).toBeGreaterThan(0);
  });

  it("leaves showroom_retail empty, by decision (the cta is an invitation to a place)", () => {
    expect(STOCK_POSITIONS.showroom_retail).toEqual([]);
  });
});

const facts = BusinessFacts.parse({
  tenantId: "11111111-1111-4111-8111-111111111111",
  legalName: "Vandenberg Roofing LLC",
  displayName: "Vandenberg Roofing",
  city: "Grosse Pointe Woods",
  serviceArea: ["St. Clair Shores", "Roseville"],
  people: [{ name: "Pete Vandenberg", role: "Owner" }],
  certifications: ["GAF Master Elite"],
  licenses: [{ kind: "Michigan Residential Builder", number: "2102214887" }],
});

const sec = (kind: Section["kind"], extra: Partial<Section> = {}) => ({ kind, heading: `A ${kind} heading`, ...extra });

const page = (sections: ReturnType<typeof sec>[]) =>
  SitePage.parse({
    path: "/",
    title: "Home",
    metaDescription: "A home page long enough to pass the schema's fifty character minimum for descriptions.",
    sections,
  });

const set = (base: string) => ({ 640: `${base}-640`, 1280: `${base}-1280`, 1920: `${base}-1920` }) as const;
const image: StockImage = {
  source: "stock",
  kind: "atmosphere",
  mediaId: "m-1",
  positionId: "tr-home-faq",
  width: 1920,
  height: 1097,
  alt: "White clouds in a blue sky.",
  variants: { avif: set("/_media/m-1.avif"), webp: set("/_media/m-1.webp") },
  credit: { photographerName: "Fixture Photographer", pageUrl: "https://www.pexels.com/photo/fixture-0000000/" },
};

const full = [sec("hero"), sec("trust_bar"), sec("services"), sec("faq"), sec("cta")];

describe("resolveStockBand, the skip rule", () => {
  it("resolves the faq to cta seam when both neighbours are clean", () => {
    const band = resolveStockBand("trades_replacement", page(full), facts, [image]);
    expect(band?.position.id).toBe("tr-home-faq");
    expect(band?.afterIndex).toBe(3);
  });

  it("renders nothing without a placed image, or with one for another position", () => {
    expect(resolveStockBand("trades_replacement", page(full), facts, undefined)).toBeNull();
    expect(resolveStockBand("trades_replacement", page(full), facts, [{ ...image, positionId: "md-home-faq" }])).toBeNull();
  });

  it("skips when a neighbour was cut from the tail", () => {
    expect(resolveStockBand("trades_replacement", page(full.slice(0, 4)), facts, [image])).toBeNull();
    expect(
      resolveStockBand("trades_emergency", page([sec("hero"), sec("services"), sec("contact")]), facts, [
        { ...image, positionId: "te-home-faq" },
      ]),
    ).toBeNull();
  });

  it("skips when the section after is not a safe kind", () => {
    const p = page([sec("hero"), sec("trust_bar"), sec("services"), sec("faq"), sec("reviews"), sec("cta")]);
    expect(resolveStockBand("trades_replacement", p, facts, [image])).toBeNull();
  });

  it("skips before the third section", () => {
    const p = page([sec("hero"), sec("faq"), sec("cta")]);
    expect(resolveStockBand("trades_replacement", p, facts, [image])).toBeNull();
  });

  it("skips when a neighbour carries a claim, in any of its forms", () => {
    const claimed: Array<Partial<Section>> = [
      { claims: [{ text: "Licensed", sourceField: "licenses" }] },
      { items: [{ title: "Jobs", meta: "1,412", honest: false }] },
      { body: "We have replaced 1412 roofs." },
      { heading: "Roofs in St. Clair Shores" },
      { body: "Ask Pete about the deck." },
      { body: "A GAF Master Elite contractor." },
    ];
    for (const extra of claimed) {
      const p = page([sec("hero"), sec("trust_bar"), sec("services"), sec("faq", extra), sec("cta")]);
      expect(resolveStockBand("trades_replacement", p, facts, [image]), JSON.stringify(extra)).toBeNull();
      const q = page([sec("hero"), sec("trust_bar"), sec("services"), sec("faq"), sec("cta", extra)]);
      expect(resolveStockBand("trades_replacement", q, facts, [image]), JSON.stringify(extra)).toBeNull();
    }
  });

  it("skips an image the renderer may not draw", () => {
    const planted = {
      ...image,
      variants: { ...image.variants, webp: { ...image.variants.webp, 1280: "https://images.pexels.com/photos/1.jpeg" } },
    };
    expect(resolveStockBand("trades_replacement", page(full), facts, [planted])).toBeNull();
  });

  it("draws nothing on a pack whose map is empty", () => {
    expect(resolveStockBand("showroom_retail", page(full), facts, [image])).toBeNull();
  });

  it("does not read a lowercase common word as a person's name", () => {
    expect(claimInSection(SitePage.shape.sections.element.parse(sec("faq", { body: "Ask about the deck." })), facts)).toBeNull();
  });
});
