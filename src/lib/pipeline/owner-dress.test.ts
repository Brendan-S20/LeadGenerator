import { beforeEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { BusinessFacts } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { ownerMediaPath, type OwnerPhotoMap, type OwnerPhotoRender } from "@/lib/photos/owner";
import type { SlotKind } from "@/lib/photos/slots";
import type { PackId } from "@/lib/industry/packs";
import type { RenderedGateContext, RenderedPage } from "./qa-rendered";
import { loadFixtureProof } from "./fixture-proof";
import { generateSite, type OwnerPhotoSource } from "./run";

/**
 * DRESS places approved owner photos at generation time. ADR-0019 decision 6
 * ("with no served version yet, approval only records, and the next
 * generation's DRESS stage reads approved rows") and decision 7 (the fixed
 * per-pack position map; the model never sees a photo), with the sprint hh
 * addendum: the rendered gate's owner rule is handed the same map the pages
 * were drawn from.
 *
 * The renderer and the rendered gate are wrapped with pass-through spies so
 * the test sees the exact pages and context the gate judged. A hoisted flag
 * lets one test plant an owner photo as a share image, to prove the owner
 * rule is live on this path.
 *
 * Every photo here is synthetic: invented ids and variant paths, no image
 * bytes, no real owner's photo (INV-14 U6).
 */

const seen = vi.hoisted(() => ({
  gates: [] as Array<{ pages: RenderedPage[]; ctx: RenderedGateContext }>,
  plantShareImage: null as string | null,
}));

vi.mock("@/lib/render/html", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/render/html")>();
  return {
    ...actual,
    renderSite: (input: Parameters<typeof actual.renderSite>[0]) => {
      const html = actual.renderSite(input);
      const id = seen.plantShareImage;
      if (id && input.ownerPhotos && html.includes(`/_media/${id}/`)) {
        return html.replace("</head>", `<meta property="og:image" content="/_media/${id}/1280.webp"></head>`);
      }
      return html;
    },
  };
});

vi.mock("./qa-rendered", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./qa-rendered")>();
  return {
    ...actual,
    gateRenderedSite: (pages: readonly RenderedPage[], ctx: RenderedGateContext = {}) => {
      seen.gates.push({ pages: pages.map((p) => ({ ...p })), ctx });
      return actual.gateRenderedSite(pages, ctx);
    },
  };
});

const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SITE = "https://vandenberg-roofing.customerready.app";
const facts = () => BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
const proof = () => loadFixtureProof(ROOFING);

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;

function photo(slot: SlotKind, n: number, size: { width: number; height: number } = { width: 2400, height: 1600 }): OwnerPhotoRender {
  const widths = [640, 1280, 1920] as const;
  return {
    mediaId: id(n),
    slot,
    variants: {
      avif: Object.fromEntries(widths.map((w) => [w, ownerMediaPath(id(n), w, "avif")])),
      webp: Object.fromEntries(widths.map((w) => [w, ownerMediaPath(id(n), w, "webp")])),
    },
    ...size,
    alt: `Vandenberg Roofing ${slot.replace("_", " ")}`,
  };
}

/** Every owner kind the roofing pack could show, plus a person photo, which has no position (INV-9). */
const offered: OwnerPhotoMap = {
  hero: photo("hero", 1),
  job_before: photo("job_before", 2),
  job_after: photo("job_after", 3),
  crew: photo("crew", 4),
  exterior: photo("exterior", 5),
  person: photo("person", 6, { width: 1200, height: 1600 }),
};

function source(map: OwnerPhotoMap, extra: Partial<OwnerPhotoSource> = {}): OwnerPhotoSource & { packs: PackId[] } {
  const packs: PackId[] = [];
  return {
    packs,
    mapFor: (pack) => {
      packs.push(pack);
      return map;
    },
    ...extra,
  };
}

const ids = (map: OwnerPhotoMap | undefined) => Object.values(map ?? {}).map((p) => p!.mediaId).sort();
const blockers = (r: Awaited<ReturnType<typeof generateSite>>) => r.qa.findings.filter((f) => f.severity === "blocker");
const lastGate = () => seen.gates.at(-1)!;
const htmlOf = (pages: readonly RenderedPage[]) => pages.map((p) => p.html).join("\n");

beforeEach(() => {
  seen.gates.length = 0;
  seen.plantShareImage = null;
  setProviders({
    models: fakeModelProvider(ROOFING),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
});

describe("DRESS places approved owner photos at generation time", () => {
  it("asks for the map once, after PLAN, with the plan's pack; places what the renderer draws; the gate is handed that same map", async () => {
    const src = source(offered);
    const result = await generateSite(facts(), { proof: proof(), siteUrl: SITE, ownerPhotos: src });

    expect(src.packs).toEqual([result.plan.pack]);
    expect(blockers(result)).toEqual([]);
    expect(result.qa.passed).toBe(true);

    const placed = result.ownerPhotos!;
    expect(ids(placed).length).toBeGreaterThan(0);
    // Placed is a subset of offered, each under its own kind, unchanged.
    for (const [kind, p] of Object.entries(placed)) expect(p).toEqual(offered[kind as SlotKind]);
    // A person photo has no position (INV-9), so it waits unrendered.
    expect(ids(placed)).not.toContain(id(6));

    // The rendered gate judged pages drawing exactly the placed photos, with
    // the placed map and the plan's pack for decision 7's positions.
    const { pages, ctx } = lastGate();
    expect(ctx.ownerPhotos).toEqual(placed);
    expect(ctx.pack).toBe(result.plan.pack);
    const html = htmlOf(pages);
    for (const mediaId of ids(placed)) expect(html).toContain(`/_media/${mediaId}/`);
    expect(html).not.toContain(`/_media/${id(6)}/`);
  });

  it("puts the hero and the before and after pair up on the roofing fixture", async () => {
    const result = await generateSite(facts(), { proof: proof(), siteUrl: SITE, ownerPhotos: source(offered) });
    expect(Object.keys(result.ownerPhotos!)).toEqual(expect.arrayContaining(["hero", "job_before", "job_after"]));
  });

  it("without a source: no owner map anywhere, and the pages are byte for byte those of a source that offers nothing", async () => {
    const without = await generateSite(facts(), { proof: proof(), siteUrl: SITE });
    expect("ownerPhotos" in without).toBe(false);
    const withoutGate = lastGate();
    expect("ownerPhotos" in withoutGate.ctx).toBe(false);

    const empty = await generateSite(facts(), { proof: proof(), siteUrl: SITE, ownerPhotos: source({}) });
    expect(empty.ownerPhotos).toEqual({});
    expect(htmlOf(lastGate().pages)).toBe(htmlOf(withoutGate.pages));
    expect(htmlOf(withoutGate.pages)).not.toContain("/_media/");
    expect(empty.qa.findings).toEqual(without.qa.findings);
  });

  it("a photo the renderer refuses (an off-origin variant) is not placed and never reaches the pages; the rest go up", async () => {
    const bad: OwnerPhotoRender = {
      ...photo("hero", 7),
      variants: {
        avif: { 640: "https://images.pexels.com/x/640.avif" },
        webp: { 640: "https://images.pexels.com/x/640.webp" },
      },
    };
    const result = await generateSite(facts(), {
      proof: proof(),
      siteUrl: SITE,
      ownerPhotos: source({ hero: bad, job_before: offered.job_before!, job_after: offered.job_after! }),
    });
    expect(result.qa.passed).toBe(true);
    expect(ids(result.ownerPhotos)).toEqual([id(2), id(3)]);
    const html = htmlOf(lastGate().pages);
    expect(html).not.toContain("pexels.com");
    expect(html).not.toContain(id(7));
  });

  it("half a pair never goes up", async () => {
    const result = await generateSite(facts(), { proof: proof(), siteUrl: SITE, ownerPhotos: source({ job_before: offered.job_before! }) });
    expect(result.ownerPhotos).toEqual({});
    expect(htmlOf(lastGate().pages)).not.toContain(id(2));
  });

  it("the owner rule is live on this path: a placed photo planted as a share image fails the gate", async () => {
    seen.plantShareImage = id(1);
    const result = await generateSite(facts(), { proof: proof(), siteUrl: SITE, ownerPhotos: source(offered) });
    expect(result.qa.passed).toBe(false);
    expect(blockers(result).map((f) => f.rule)).toContain("INV-14 owner-photo-share-image");
  });

  it("placed owner photos reach the placed-image checks: an owner slot id under the stock prefix blocks (S5)", async () => {
    const result = await generateSite(facts(), {
      proof: proof(),
      siteUrl: SITE,
      ownerPhotos: source(offered, { slotIdOf: (mediaId) => (mediaId === id(1) ? "stock:hero" : undefined) }),
    });
    expect(blockers(result).map((f) => f.rule)).toContain("INV-29 S5 stock-in-owner-slot");
  });

  it("the map drawn is a copy: the caller's object is not what the result carries", async () => {
    const map = { ...offered };
    const result = await generateSite(facts(), { proof: proof(), siteUrl: SITE, ownerPhotos: source(map) });
    expect(result.ownerPhotos!.hero).toEqual(map.hero);
    expect(result.ownerPhotos!.hero).not.toBe(map.hero);
  });
});
