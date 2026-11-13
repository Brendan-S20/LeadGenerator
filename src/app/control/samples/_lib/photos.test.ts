import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SAMPLE_FIXTURES, TEST_SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { OWNER_VARIANT_WIDTHS } from "@/lib/photos/owner";
import { buildSample, readySamples } from "./build";
import { sampleDocumentProblems } from "./document";
import {
  SAMPLE_PHOTO_EXCEPTION_RULES,
  SAMPLE_PHOTOS,
  sampleAllPhotos,
  sampleOwnerPhotos,
  samplePagePhotos,
  samplePhotoFindingAllowed,
  samplePhotoMediaId,
  samplePhotoRoot,
  samplePhotoSet,
} from "./photos";
import { syntheticSample } from "./testing";

/**
 * Issue #82: stock photos on the three served samples, and nowhere else. The
 * SG7 exception is pinned here as narrowly as it is written: existing hero
 * slots only, every photo a listed Pexels file on our own origin, the
 * gallery (cards and before and after pair) left as a buyer with no photos
 * gets it, and a real tenant or a test sample untouched.
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const ready = new Map(readySamples().map((s) => [s.slug, s]));

function heroSlotPaths(slug: string): string[] {
  const plan = JSON.parse(readFileSync(join(FIXTURES, slug, "plan.json"), "utf8")) as { pages: { path: string }[] };
  return plan.pages
    .map((p) => p.path)
    .filter((path) => {
      const file = path === "/" ? "home" : path.slice(1);
      const page = JSON.parse(readFileSync(join(FIXTURES, slug, "pages", `${file}.json`), "utf8")) as { sections: { kind: string; imageSlot?: string }[] };
      return page.sections.some((s) => s.kind === "hero" && typeof s.imageSlot === "string");
    });
}

describe("the photo set", () => {
  it("covers exactly the served samples", () => {
    expect(Object.keys(SAMPLE_PHOTOS).sort()).toEqual(SAMPLE_FIXTURES.map((f) => f.slug).sort());
    for (const f of TEST_SAMPLE_FIXTURES) expect(samplePhotoSet(f.slug)).toBeUndefined();
    expect(samplePhotoSet("vandenberg-roofing")).toBeUndefined();
  });

  it.each(SAMPLE_FIXTURES.map((f) => f.slug))("%s: every hero slot is filled, and only pages whose hero already has an image slot (no new slot ids)", (slug) => {
    expect(Object.keys(SAMPLE_PHOTOS[slug].heroes).sort()).toEqual(heroSlotPaths(slug).sort());
  });

  it.each(SAMPLE_FIXTURES.map((f) => f.slug))("%s: every photo is a Pexels photo, used once, with a stock alt, and all six files are committed", (slug) => {
    const all = sampleAllPhotos(slug);
    expect(new Set(all.map((p) => p.pexelsId)).size).toBe(all.length);
    for (const photo of all) {
      expect(photo.pageUrl).toMatch(new RegExp(`^https://www\\.pexels\\.com/photo/[a-z0-9-]+-${photo.pexelsId}/$`));
      expect(photo.photographer.trim()).not.toBe("");
      expect(photo.alt.startsWith("Stock photo: ")).toBe(true);
      for (const w of OWNER_VARIANT_WIDTHS) {
        for (const fmt of ["webp", "avif"]) {
          const file = join(process.cwd(), "public", `${samplePhotoRoot(slug)}${samplePhotoMediaId(photo)}/${w}.${fmt}`);
          expect(existsSync(file), file).toBe(true);
        }
      }
    }
  });

  it("gives a photo map only for a listed page of a listed sample: the home page's three, a service page's hero", () => {
    // Issue #196: the home page carries the direction's hero, work (crew slot) and town (exterior slot) photos.
    const home = sampleOwnerPhotos("tessaloma-plumbing", "/");
    expect(Object.keys(home).sort()).toEqual(["crew", "exterior", "hero"]);
    expect(home.hero?.mediaId).toBe("pexels-39885416");
    expect(home.crew?.mediaId).toBe("pexels-6419128");
    expect(home.crew?.slot).toBe("crew");
    expect(home.exterior?.mediaId).toBe("pexels-15504477");
    expect(home.exterior?.slot).toBe("exterior");
    expect(Object.keys(sampleOwnerPhotos("tessaloma-plumbing", "/water-heaters"))).toEqual(["hero"]);
    expect(sampleOwnerPhotos("tessaloma-plumbing", "/contact")).toEqual({});
    expect(sampleOwnerPhotos("test-sample-roofing", "/")).toEqual({});
    expect(sampleOwnerPhotos("vandenberg-roofing", "/")).toEqual({});
  });
});

describe("the served samples", () => {
  it.each(SAMPLE_FIXTURES.map((f) => f.slug))("%s: builds ready, each listed page shows exactly its own photos from the sample's root, and no /_media path is left", (slug) => {
    const sample = ready.get(slug);
    expect(sample?.status).toBe("ready");
    const set = SAMPLE_PHOTOS[slug];
    for (const [path, html] of Object.entries(sample!.pages)) {
      expect(sampleDocumentProblems(html, slug)).toEqual([]);
      expect(html).not.toContain("/_media/");
      const listed = samplePagePhotos(slug, path);
      const ids = new Set([...html.matchAll(/pexels-(\d+)/g)].map((m) => Number(m[1])));
      expect([...ids].sort(), path).toEqual(listed.map((p) => p.photo.pexelsId).sort());
      const hero = set.heroes[path];
      if (hero) {
        expect(html).toContain('<div class="visual photo">');
        expect(html).toContain(`alt="${hero.alt}"`);
        expect(html).toContain(`src="${samplePhotoRoot(slug)}${samplePhotoMediaId(hero)}/1280.webp"`);
      }
      // Issue #196: the work photo beside the list, the town photo beside the service area, each in its own figure.
      const feature = set.features?.[path];
      expect(html.includes('<figure class="ownershot workshot">'), `${path} work`).toBe(Boolean(feature?.work));
      expect(html.includes('<figure class="ownershot townshot">'), `${path} town`).toBe(Boolean(feature?.town));
      if (feature?.work) expect(html).toContain(`alt="${feature.work.alt}"`);
      if (feature?.town) expect(html).toContain(`alt="${feature.town.alt}"`);
    }
  });

  it("the home page of every demo carries three different photos: the hero and two more (issue #196, acceptance 5)", () => {
    for (const { slug } of SAMPLE_FIXTURES) {
      const ids = samplePagePhotos(slug, "/").map((p) => p.photo.pexelsId);
      expect(ids, slug).toHaveLength(3);
      expect(new Set(ids).size, slug).toBe(3);
    }
  });

  it("Cobbanridge: the gallery stays as a buyer with no photos gets it: job cards as text, no photo, no filled pair", () => {
    const home = ready.get("cobbanridge-roofing")!.pages["/"] as string;
    const gallery = home.slice(home.indexOf('<div class="gallery'), home.indexOf("</ul>", home.indexOf('<div class="gallery')));
    expect(gallery.split('<li class="jobcard">')).toHaveLength(4);
    expect(gallery).not.toMatch(/<img|<picture|pexels/);
    expect(home).not.toContain('class="job filled"');
    expect(home).not.toMatch(/class="shot (?:before|after) photo"/);
  });

  it("a test sample and a synthetic sample get no photo: SG7 holds for them", () => {
    const synthetic = buildSample(syntheticSample("test-sample-roofing"), "https://customerready.app");
    expect(synthetic.status).toBe("ready");
    if (synthetic.status !== "ready") return;
    for (const html of Object.values(synthetic.pages)) {
      expect(html).not.toMatch(/pexels|\/_media\/|visual photo/);
    }
  });
});

describe("the gate exception is narrow", () => {
  const html = '<img src="/_media/pexels-39885416/1280.webp">';
  it("lets through only the two INV-29 S5 position findings, on the page's own img or source, for its own photos", () => {
    for (const rule of SAMPLE_PHOTO_EXCEPTION_RULES) {
      expect(samplePhotoFindingAllowed({ rule, where: "/ <img>" }, "tessaloma-plumbing", "/", html)).toBe(true);
      expect(samplePhotoFindingAllowed({ rule, where: "/ <source>" }, "tessaloma-plumbing", "/", html)).toBe(true);
    }
    const rule = SAMPLE_PHOTO_EXCEPTION_RULES[0] as string;
    expect(samplePhotoFindingAllowed({ rule: "INV-29 stock-count", where: "/ <img>" }, "tessaloma-plumbing", "/", html)).toBe(false);
    expect(samplePhotoFindingAllowed({ rule: "ADR-0019 owner-photo-position", where: "/ <img>" }, "tessaloma-plumbing", "/", html)).toBe(false);
    expect(samplePhotoFindingAllowed({ rule, where: "/contact <img>" }, "tessaloma-plumbing", "/", html)).toBe(false);
    expect(samplePhotoFindingAllowed({ rule, where: "/ <img>" }, "tessaloma-plumbing", "/contact", html)).toBe(false);
    expect(samplePhotoFindingAllowed({ rule, where: "/ <img>" }, "test-sample-roofing", "/", html)).toBe(false);
    expect(samplePhotoFindingAllowed({ rule, where: "/ <img>" }, "tessaloma-plumbing", "/", `${html}<img src="/_media/pexels-1/640.webp">`)).toBe(false);
    expect(samplePhotoFindingAllowed({ rule, where: "/ <img>" }, "tessaloma-plumbing", "/", '<img src="/_media/pexels-220612/1280.webp">')).toBe(false);
    // The home page's own work and town photos pass; a service page's hero on the home page does not.
    expect(samplePhotoFindingAllowed({ rule, where: "/ <img>" }, "tessaloma-plumbing", "/", `${html}<img src="/_media/pexels-6419128/640.webp"><img src="/_media/pexels-15504477/640.webp">`)).toBe(true);
    expect(samplePhotoFindingAllowed({ rule, where: "/water-heaters <img>" }, "tessaloma-plumbing", "/water-heaters", '<img src="/_media/pexels-6419128/640.webp">')).toBe(false);
  });

  it("sampleDocumentProblems refuses a photo path outside the sample's own root, or another sample's", () => {
    const doc = ready.get("tessaloma-plumbing")!.pages["/"] as string;
    expect(sampleDocumentProblems(doc.replace("/marketing/samples/tessaloma-plumbing/stock/", "/marketing/samples/cobbanridge-roofing/stock/"), "tessaloma-plumbing").length).toBeGreaterThan(0);
    expect(sampleDocumentProblems(doc.replace("/marketing/samples/tessaloma-plumbing/stock/", "/brand/"), "tessaloma-plumbing").length).toBeGreaterThan(0);
  });
});
