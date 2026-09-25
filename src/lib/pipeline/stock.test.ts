import { beforeEach, describe, expect, it } from "vitest";
import { join } from "node:path";
import { BusinessFacts, type SitePage } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { stockSubject } from "@/lib/industry/stock-subjects";
import { renderSite } from "@/lib/render/html";
import { generateSite } from "./run";
import { loadFixtureProof } from "./fixture-proof";
import {
  MEDIA_ROUTE,
  candidateProblem,
  placeStock,
  rendezvousPick,
  serviceWords,
  t1Conflict,
  type PlacementSubject,
} from "./stock";
import { libraryId, libraryPhoto, memoryStockPort } from "./stock-testing";
import { memoryStockTables, memoryBytesStore, pexelsDouble } from "@/app/_lib/media/testing";
import { approveStockPhotos, fetchStockCandidates, placeStockPhoto } from "@/app/_lib/media/stock-store";

/**
 * DRESS's stock placement. INV-29 bound 7 ruling (T1), ADR-0020 decision 3,
 * ADR-0010's rendezvous discipline.
 */

const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

function configure() {
  setProviders({
    models: fakeModelProvider(ROOFING),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
}

const roofingFacts = () => BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
const proof = () => loadFixtureProof(ROOFING);

const CUMULUS = stockSubject("trades_replacement", "cumulus-sky")!;
const CANOPY = stockSubject("trades_replacement", "tree-canopy")!;

const cumulus = (n: number, over: Record<string, unknown> = {}) =>
  libraryPhoto(n, { pack: "trades_replacement", subjectId: CUMULUS.id, altText: CUMULUS.alt, ...over });
const canopy = (n: number) => libraryPhoto(n, { pack: "trades_replacement", subjectId: CANOPY.id, altText: CANOPY.alt });

let pages: SitePage[];
beforeEach(async () => {
  configure();
  pages = (await generateSite(roofingFacts(), { proof: proof() })).pages;
});

const input = (facts = roofingFacts(), seed = "vandenberg-roofing") => ({
  pack: "trades_replacement" as const,
  pages,
  facts,
  slug: "vandenberg-roofing",
  seed,
});

const withServices = (...names: string[]) =>
  BusinessFacts.parse({ ...roofingFacts(), services: names.map((name) => ({ name })) });

describe("T1, the tenant filter (INV-29 bound 7 ruling, 2026-09-25)", () => {
  it("skips a photo whose frame names a confirmed service of this tenant, whole word, case-insensitive", () => {
    expect(t1Conflict(CUMULUS, withServices("SKYLIGHT installation"))).toMatch(/skylight/);
    expect(t1Conflict(CANOPY, withServices("Tree removal"))).toMatch(/tree/);
  });

  it("places for a tenant whose services name nothing in the frame", () => {
    expect(t1Conflict(CUMULUS, roofingFacts())).toBeNull();
    expect(t1Conflict(CANOPY, roofingFacts())).toBeNull();
  });

  it("matches whole words only, with no stemming", () => {
    // "sky" is a frame noun; "skyway" is not "sky", and the data lists compounds it means.
    expect(t1Conflict({ ...CUMULUS, frameNouns: ["sky"] }, withServices("Skyway paving"))).toBeNull();
    expect(t1Conflict({ ...CUMULUS, frameNouns: ["cloud"] }, withServices("Clouds and gutters"))).toBeNull();
    expect(t1Conflict({ ...CUMULUS, frameNouns: ["board"] }, withServices("Emergency Board-Up"))).toMatch(/board/);
  });

  it("splits service names on anything that is not a letter", () => {
    expect([...serviceWords("Emergency Board-Up")]).toEqual(["emergency", "board", "up"]);
    expect([...serviceWords("24/7 Drains & Sewers")]).toEqual(["drains", "sewers"]);
  });

  it("refuses a subject that declares no frame nouns: an unknown frame is not a clear one", () => {
    const bare: PlacementSubject = { id: "x", alt: CUMULUS.alt, eligibleKinds: ["atmosphere"] };
    expect(t1Conflict(bare, roofingFacts())).toMatch(/no frame nouns/);
    expect(t1Conflict({ ...bare, frameNouns: [] }, roofingFacts())).toMatch(/no frame nouns/);
  });

  it("reads only confirmed service names, never copy or descriptions", () => {
    const facts = BusinessFacts.parse({
      ...roofingFacts(),
      services: [{ name: "Roof replacement", description: "Under a clear blue sky, every time." }],
      description: "Skylight specialists.",
    });
    expect(t1Conflict(CUMULUS, facts)).toBeNull();
  });
});

describe("placeStock, the DRESS placement step", () => {
  it("places nothing and calls no place when the library is empty (production today)", async () => {
    const port = memoryStockPort([]);
    const placed = await placeStock(input(), port);
    expect(placed.images).toEqual([]);
    expect(placed.media).toEqual([]);
    expect(port.placeCalls).toEqual([]);
    expect(port.listCalls).toEqual([{ pack: "trades_replacement", kind: "atmosphere" }]);
  });

  it("does not read the library for a pack whose map is empty", async () => {
    const port = memoryStockPort([cumulus(1)]);
    const placed = await placeStock({ ...input(), pack: "showroom_retail" }, port);
    expect(placed.images).toEqual([]);
    expect(port.listCalls).toEqual([]);
  });

  it("maps a placed row into the renderer's StockImage: our origin, the tenant media id, the row's credit and the template alt", async () => {
    const port = memoryStockPort([cumulus(1)]);
    const placed = await placeStock(input(), port);
    expect(placed.images).toHaveLength(1);
    const image = placed.images[0]!;
    const media = placed.media[0]!;
    expect(image.source).toBe("stock");
    expect(image.positionId).toBe("tr-home-faq");
    expect(image.mediaId).toBe(media.id);
    expect(image.alt).toBe(CUMULUS.alt);
    expect(image.credit).toEqual({ photographerName: "Fixture Photographer 1", pageUrl: "https://www.pexels.com/photo/fixture-1000001/" });
    expect(image.width).toBe(1920);
    expect(image.height).toBe(1280);
    for (const format of ["avif", "webp"] as const) {
      for (const w of [640, 1280, 1920] as const) {
        const url = image.variants[format][w];
        expect(url).toBe(`${MEDIA_ROUTE}/${media.id}/${w}.${format}`);
        // Served by the tenant media id, never the library id (ADR-0020 decision 5).
        expect(url).not.toContain(libraryId(1));
        expect(url.startsWith("/") && !url.startsWith("//")).toBe(true);
      }
    }
    expect(port.placeCalls).toEqual([{ slug: "vandenberg-roofing", stockPhotoId: libraryId(1) }]);
  });

  it("picks by the tenant's identity, deterministically, and never by list order", async () => {
    const rows = [1, 2, 3, 4, 5, 6].map((n) => cumulus(n));
    const a = await placeStock(input(roofingFacts(), "tenant-a"), memoryStockPort(rows));
    const again = await placeStock(input(roofingFacts(), "tenant-a"), memoryStockPort([...rows].reverse()));
    expect(again.media[0]!.stockPhotoId).toBe(a.media[0]!.stockPhotoId);

    const picks = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      const p = await placeStock(input(roofingFacts(), `tenant-${i}`), memoryStockPort(rows));
      picks.add(p.media[0]!.stockPhotoId);
    }
    expect(picks.size).toBeGreaterThan(3);
  });

  it("is a rendezvous: adding a photo moves only the tenants that now hash highest on it", () => {
    const rows = [1, 2, 3].map((n) => ({ id: libraryId(n) }));
    const added = { id: libraryId(4) };
    for (let i = 0; i < 200; i += 1) {
      const before = rendezvousPick(`t-${i}`, "tr-home-faq", rows)!;
      const after = rendezvousPick(`t-${i}`, "tr-home-faq", [...rows, added])!;
      expect(after.id === before.id || after.id === added.id).toBe(true);
    }
  });

  it("applies T1 before the pick: a conflicting photo is never picked, and a tenant left with none gets no stock", async () => {
    const facts = withServices("Tree removal", "Stump grinding");
    // Mixed library: only the sky may be picked for a tree service, for every seed.
    for (let i = 0; i < 30; i += 1) {
      const p = await placeStock(input(facts, `tree-${i}`), memoryStockPort([canopy(1), cumulus(2), canopy(3)]));
      expect(p.media.map((m) => m.stockPhotoId)).toEqual([libraryId(2)]);
    }
    // Only conflicting photos: the position renders without stock, and nothing is minted.
    const port = memoryStockPort([canopy(1), canopy(3)]);
    const none = await placeStock(input(facts), port);
    expect(none.images).toEqual([]);
    expect(port.placeCalls).toEqual([]);
    expect(none.skipped.some((s) => /T1/.test(s.reason))).toBe(true);
  });

  it("places the same photo for a tenant whose services do not match (the ruling's second case)", async () => {
    const port = memoryStockPort([canopy(1)]);
    const placed = await placeStock(input(), port);
    expect(placed.media.map((m) => m.stockPhotoId)).toEqual([libraryId(1)]);
  });

  it("mints nothing for a position the skip rule refuses", async () => {
    const withNumber = pages.map((p) =>
      p.path === "/" ? { ...p, sections: p.sections.map((s) => (s.kind === "faq" ? { ...s, body: "Most roofs take 2 days." } : s)) } : p,
    );
    const port = memoryStockPort([cumulus(1)]);
    const placed = await placeStock({ ...input(), pages: withNumber }, port);
    expect(placed.images).toEqual([]);
    expect(port.placeCalls).toEqual([]);
  });

  it("refuses library rows that are not approved Pexels rows on the allowlist with the template alt", async () => {
    const bad = [
      cumulus(1, { status: "pending" }),
      cumulus(2, { provider: "unsplash" }),
      cumulus(3, { provider: "fake" }),
      cumulus(4, { providerPageUrl: "https://images.pexels.com/photos/4.jpeg" }),
      cumulus(5, { altText: "Clouds over our roofs in Grosse Pointe." }),
      cumulus(6, { subjectId: "graph-paper", altText: "Plain graph paper grid." }),
      cumulus(7, { pack: "medical_dental" }),
      cumulus(8, { photographerName: " " }),
    ];
    const port = memoryStockPort(bad);
    const placed = await placeStock(input(), port);
    expect(placed.images).toEqual([]);
    expect(port.placeCalls).toEqual([]);
    expect(placed.skipped.length).toBe(bad.length);
  });

  it("drops a placement whose minted row disagrees with the library row, or whose place call fails", async () => {
    const mismatches = [
      (_r: unknown, m: object) => ({ ...m, altText: "Something else." }),
      (_r: unknown, m: object) => ({ ...m, photographerName: "Someone Else" }),
      (_r: unknown, m: object) => ({ ...m, stockPhotoId: libraryId(9) }),
      (_r: unknown, m: object) => ({ ...m, storagePath: `stock-photos/${libraryId(9)}/source.jpg` }),
      (_r: unknown, m: object) => ({ ...m, license: "owner_upload" }),
      (_r: unknown, m: object) => ({ ...m, reviewStatus: "withdrawn" }),
      (_r: unknown, m: object) => ({ ...m, id: "../../etc" }),
    ];
    for (const mintAs of mismatches) {
      const placed = await placeStock(input(), memoryStockPort([cumulus(1)], { mintAs }));
      expect(placed.images, String(mintAs)).toEqual([]);
    }
    const failed = await placeStock(input(), memoryStockPort([cumulus(1)], { failPlace: true }));
    expect(failed.images).toEqual([]);
    expect(failed.skipped[0]!.reason).toMatch(/place call failed/);
  });

  it("names why a candidate is refused, for the operator log", () => {
    expect(candidateProblem(cumulus(1), "trades_replacement", "atmosphere", withServices("Skylights"))).toMatch(/T1/);
    expect(candidateProblem(cumulus(1), "trades_replacement", "atmosphere", roofingFacts())).toBeNull();
  });
});

describe("generateSite with stock", () => {
  it("renders exactly as before with no port, and with an empty library", async () => {
    const facts = roofingFacts();
    const plain = await generateSite(facts, { proof: proof() });
    const empty = await generateSite(facts, { proof: proof(), stock: { port: memoryStockPort([]), slug: "vandenberg-roofing" } });
    expect(plain.stock).toEqual([]);
    expect(empty.stock).toEqual([]);
    expect(empty.qa.passed).toBe(true);
    const render = (stock: typeof plain.stock) =>
      renderSite({ facts, plan: plain.plan, pages: plain.pages, activePath: "/", siteUrl: "https://vandenberg-roofing.northlight.site", proof: proof(), previewBanner: true, stock });
    expect(render(empty.stock)).toBe(render(plain.stock));
    expect(render(empty.stock)).not.toContain("atmos");
  });

  it("places, gates and passes a site with one approved photo, through the platform's own store", async () => {
    // The join: the platform's in-memory tables and store, wired to DRESS's port exactly as the app will.
    const tables = memoryStockTables();
    const fetched = await fetchStockCandidates(
      { pack: "trades_replacement", subjectId: CUMULUS.id, count: 2 },
      { tables, provider: pexelsDouble(), bytes: memoryBytesStore() },
    );
    expect(fetched.stored).toBe(2);
    const ids = [...tables.photos.keys()];
    await approveStockPhotos(ids, { operator: "Fixture Operator", attest: true }, { tables });

    const port = {
      listApproved: (pack: string, kind: "atmosphere") => tables.stockPhotos.listApproved(pack, kind),
      place: (slug: string, id: string) => placeStockPhoto(slug, id, { tables }),
    };
    const siteUrl = "https://vandenberg-roofing.northlight.site";
    const result = await generateSite(roofingFacts(), { proof: proof(), siteUrl, stock: { port, slug: "vandenberg-roofing" } });

    expect(result.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(result.stock).toHaveLength(1);
    // The tenant's media row exists before any page is stored.
    const rows = await tables.stockMedia.listBySlug("vandenberg-roofing");
    expect(rows.map((r) => r.id)).toEqual([result.stock[0]!.mediaId]);
    expect(rows[0]!.slot).toBe("stock:atmosphere");

    const html = renderSite({
      facts: roofingFacts(),
      plan: result.plan,
      pages: result.pages,
      activePath: "/",
      siteUrl,
      proof: proof(),
      previewBanner: true,
      stock: result.stock,
    });
    expect(html).toContain(`data-stock-position="tr-home-faq"`);
    expect(html).toContain(`>Photo by ${rows[0]!.photographerName} on Pexels</a>`);
    expect(html).not.toContain("images.pexels.com");
  });
});
