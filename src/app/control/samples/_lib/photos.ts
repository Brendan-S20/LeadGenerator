import type { OwnerPhotoMap, OwnerPhotoRender } from "@/lib/photos/owner";
import type { SlotKind } from "@/lib/photos/slots";
import { ownerMediaPath, OWNER_VARIANT_FORMATS, OWNER_VARIANT_WIDTHS } from "@/lib/photos/owner";
import type { ServedSampleSlug } from "@/lib/pipeline/fixture-samples";
import type { Finding } from "@/lib/pipeline/qa";

/**
 * Stock photos on the three served samples. Issue #82 (Brendan GO, Oct 27
 * 2026, Helm t564s2917): the explicit Samples exception to SG7's empty photo
 * path, for `SAMPLE_FIXTURES` only. A real tenant's build never reads this
 * file, and any other slug (the test fixtures, a synthetic test entry) gets
 * nothing from it, so SG7 holds for them exactly as before.
 *
 * What it fills, and only that: each page's existing hero `imageSlot`,
 * drawn through the renderer's own owner hero position (`OwnerPhotoPage.hero`,
 * the hero floor and the theme's frame), one photo per page, never the same
 * photo twice on a sample.
 *
 * Not the gallery. Cobbanridge's gallery cards carry job captions ("Full
 * tear-off and new architectural shingles on a two-story house"), so a photo
 * over one reads as that job, whatever line sits under it: fake job proof,
 * which issue #82 bars (compliance BLOCK, 2026-10-27, INV-29 bound 4, INV-9).
 * The cards and the before and after pair stay as a buyer with no photos
 * gets them.
 *
 * No new slot ids. No reviews, no faces in close up, no licence or
 * credential, no vehicle or sign with a name on it, no brand or product mark
 * (INV-29 bound 3, SG3). Every photo is a Pexels photo
 * (INV-29's only provider, Pexels licence: free use, no attribution needed;
 * the credit is kept here anyway), cropped to 3:2 and committed as WebP and
 * AVIF at 640, 1280 and 1920 under `public/marketing/samples/<slug>/stock/`.
 * The pages load them from there (`samplePhotoRoot`); the renderer and the
 * served-bytes gate see them as `/_media/<id>/...` owner photos, the shape
 * they check, and `rewriteSamplePhotoPaths` moves the paths after the gate.
 */

export interface SamplePhoto {
  /** The Pexels photo id. The media id is `pexels-<id>`. */
  readonly pexelsId: number;
  readonly photographer: string;
  readonly pageUrl: string;
  /** Plain description, said as stock so no one reads it as the business's own photo. */
  readonly alt: string;
}

export interface SamplePhotoSet {
  /** Hero photo by page path; a page not listed keeps its plate. */
  readonly heroes: Readonly<Record<string, SamplePhoto>>;
  /**
   * Issue #196: the direction themes' two further positions on a page
   * (`src/lib/render/directions.ts`): the work photo beside the services or
   * process list, drawn through the `crew` owner slot, and the town photo
   * beside the service area, through the `exterior` slot. Existing slot
   * kinds, no new slot id; a page not listed draws neither.
   */
  readonly features?: Readonly<Record<string, { readonly work?: SamplePhoto; readonly town?: SamplePhoto }>>;
}

const RYAN = "Ryan Stephens";
const JOSE = "José Andrés Pacheco Cortes";
const MOBO = "МОБО Модульные Котельные";

/**
 * Issue #196: the home page of each demo carries its direction's three
 * photos, the hero plus a work photo and a town photo, each a Pexels photo
 * from Product's mockup set (`.helm/design/issue-196/credits.md`), each used
 * once on the sample. Photos with a visible brand or product mark, a logo on
 * clothing or a close face were rejected there and are not here.
 */
export const SAMPLE_PHOTOS: Readonly<Record<ServedSampleSlug, SamplePhotoSet>> = {
  "tessaloma-plumbing": {
    heroes: {
      "/": {
        pexelsId: 39885416,
        photographer: "Yudi Ding",
        pageUrl: "https://www.pexels.com/photo/close-up-of-plumber-working-with-copper-pipe-39885416/",
        alt: "Stock photo: hands working a copper pipe held in a vise",
      },
      "/clogged-drains": {
        pexelsId: 220612,
        photographer: "icon0 com",
        pageUrl: "https://www.pexels.com/photo/stainless-steel-sink-drainage-220612/",
        alt: "Stock photo: a steel sink drain, seen from above",
      },
      "/leaks-and-burst-pipes": {
        pexelsId: 15206136,
        photographer: "Swastik Arora",
        pageUrl: "https://www.pexels.com/photo/leaking-pipe-fixed-with-plastic-15206136/",
        alt: "Stock photo: water spraying from a taped pipe joint",
      },
      "/water-heaters": {
        pexelsId: 34938439,
        photographer: MOBO,
        pageUrl: "https://www.pexels.com/photo/technician-repairing-heating-system-in-workshop-34938439/",
        alt: "Stock photo: a technician working on a wall-mounted water heating unit",
      },
    },
    features: {
      "/": {
        work: {
          pexelsId: 6419128,
          photographer: "Anıl Karakaya",
          pageUrl: "https://www.pexels.com/photo/plumber-installs-pipe-fittings-6419128/",
          alt: "Stock photo: hands tightening a fitting on a steel water pipe",
        },
        town: {
          pexelsId: 15504477,
          photographer: "George Njukeng",
          pageUrl: "https://www.pexels.com/photo/facades-of-suburban-houses-15504477/",
          alt: "Stock photo: stucco houses on a sunny suburban street",
        },
      },
    },
  },
  "cobbanridge-roofing": {
    heroes: {
      "/": {
        pexelsId: 39775746,
        photographer: "A G",
        pageUrl: "https://www.pexels.com/photo/elegant-southern-home-in-beaufort-nc-39775746/",
        alt: "Stock photo: a white two-story house with a wide front porch",
      },
      "/roof-replacement": {
        pexelsId: 37677476,
        photographer: RYAN,
        pageUrl: "https://www.pexels.com/photo/workers-renovating-roof-of-brick-house-in-texas-37677476/",
        alt: "Stock photo: a crew re-roofing a brick house",
      },
      "/roof-repair": {
        pexelsId: 26612731,
        photographer: "Wolf Art",
        pageUrl: "https://www.pexels.com/photo/chimney-on-a-roof-26612731/",
        alt: "Stock photo: a brick chimney on a shingled roof",
      },
      "/gutters": {
        pexelsId: 529964,
        photographer: "Terrance Moon",
        pageUrl: "https://www.pexels.com/photo/brown-body-of-water-529964/",
        alt: "Stock photo: rain running off the edge of a gutter",
      },
    },
    features: {
      "/": {
        work: {
          pexelsId: 37704251,
          photographer: "Bulat843",
          pageUrl: "https://www.pexels.com/photo/professional-roofer-working-safely-on-a-building-roof-37704251/",
          alt: "Stock photo: a roofer in a helmet working on a sloped roof",
        },
        town: {
          pexelsId: 40289098,
          photographer: "John Robertson",
          pageUrl: "https://www.pexels.com/photo/charming-brick-home-with-festive-fall-decor-40289098/",
          alt: "Stock photo: the brick front of a house with a green door",
        },
      },
    },
  },
  "halvernook-heating-cooling": {
    heroes: {
      "/": {
        pexelsId: 29968664,
        photographer: "Francesco Ungaro",
        pageUrl: "https://www.pexels.com/photo/scenic-winter-landscape-with-red-house-at-dusk-29968664/",
        alt: "Stock photo: a red house in deep snow at dusk",
      },
      "/furnace-and-boiler-repair": {
        pexelsId: 34938442,
        photographer: MOBO,
        pageUrl: "https://www.pexels.com/photo/technician-maintaining-heating-system-in-workshop-34938442/",
        alt: "Stock photo: a technician working on a heating unit",
      },
      "/heat-pumps": {
        pexelsId: 3964741,
        photographer: "ready made",
        pageUrl: "https://www.pexels.com/photo/compressor-blocks-of-air-condition-system-3964741/",
        alt: "Stock photo: two outdoor units on a metal stand against a wall",
      },
      "/tune-ups": {
        pexelsId: 6471914,
        photographer: JOSE,
        pageUrl: "https://www.pexels.com/photo/close-up-shot-of-a-man-working-6471914/",
        alt: "Stock photo: a technician setting up refrigerant gauges",
      },
    },
    features: {
      "/": {
        work: {
          pexelsId: 5463580,
          photographer: JOSE,
          pageUrl: "https://www.pexels.com/photo/man-repairing-an-aircon-5463580/",
          alt: "Stock photo: a technician repairing an outdoor air conditioning unit",
        },
        town: {
          pexelsId: 6900529,
          photographer: "Lalada .",
          pageUrl: "https://www.pexels.com/photo/residential-houses-in-winter-on-a-sunny-day-6900529/",
          alt: "Stock photo: houses and bare trees after a snowfall",
        },
      },
    },
  },
};

/** Intrinsic size of the 1920 variant: every photo is cropped to 3:2. */
export const SAMPLE_PHOTO_SIZE = { width: 1920, height: 1280 } as const;

export function samplePhotoSet(slug: string): SamplePhotoSet | undefined {
  return Object.prototype.hasOwnProperty.call(SAMPLE_PHOTOS, slug) ? SAMPLE_PHOTOS[slug as ServedSampleSlug] : undefined;
}

export function samplePhotoMediaId(photo: SamplePhoto): string {
  return `pexels-${photo.pexelsId}`;
}

/** Where a sample's photo files are served from, on the control host's `public/`. */
export function samplePhotoRoot(slug: string): string {
  return `/marketing/samples/${slug}/stock/`;
}

/** The photo as the renderer's owner photo input for a slot, on `/_media` paths. */
function asOwnerPhoto(photo: SamplePhoto, slot: SlotKind): OwnerPhotoRender {
  const mediaId = samplePhotoMediaId(photo);
  const set = (format: (typeof OWNER_VARIANT_FORMATS)[number]) =>
    Object.fromEntries(OWNER_VARIANT_WIDTHS.map((w) => [w, ownerMediaPath(mediaId, w, format)]));
  return { mediaId, slot, variants: { avif: set("avif"), webp: set("webp") }, ...SAMPLE_PHOTO_SIZE, alt: photo.alt };
}

/** Every listed photo of a page: the hero, then the work and town photos, each with the slot it fills. */
export function samplePagePhotos(slug: string, path: string): Array<{ photo: SamplePhoto; slot: SlotKind }> {
  const set = samplePhotoSet(slug);
  if (!set) return [];
  const out: Array<{ photo: SamplePhoto; slot: SlotKind }> = [];
  const hero = set.heroes[path];
  if (hero) out.push({ photo: hero, slot: "hero" });
  const feature = set.features?.[path];
  if (feature?.work) out.push({ photo: feature.work, slot: "crew" });
  if (feature?.town) out.push({ photo: feature.town, slot: "exterior" });
  return out;
}

/** Every listed photo of a sample, every page. */
export function sampleAllPhotos(slug: string): SamplePhoto[] {
  const set = samplePhotoSet(slug);
  if (!set) return [];
  return [...Object.values(set.heroes), ...Object.values(set.features ?? {}).flatMap((f) => [f.work, f.town].filter((p): p is SamplePhoto => Boolean(p)))];
}

/**
 * The owner photo map one page of a sample renders with: its own hero photo
 * in the hero slot and, on a direction theme's listed page, the work photo
 * in the crew slot and the town photo in the exterior slot, or nothing.
 */
export function sampleOwnerPhotos(slug: string, path: string): OwnerPhotoMap {
  const map: Partial<Record<SlotKind, OwnerPhotoRender>> = {};
  for (const { photo, slot } of samplePagePhotos(slug, path)) map[slot] = asOwnerPhoto(photo, slot);
  return map;
}

/**
 * The served-bytes gate's findings the #82 exception causes by design: a
 * stock photo (the gate reads "pexels" in the path as stock, correctly) in
 * a section, outside an atmosphere band. INV-29 S5 bars that for a real
 * tenant, and still does; issue #82 allows it on these three samples' listed
 * hero photos, and issue #196 on the home page's listed work and town photos
 * too. A finding is let through only when its rule is one of those two, it
 * is on this page's `<img>` or `<source>`, and every stock reference the page
 * makes is one of this page's own listed photos. Anything else, including
 * any other photo, stays a blocker.
 */
export const SAMPLE_PHOTO_EXCEPTION_RULES: readonly string[] = ["INV-29 S5 stock-inside-section", "INV-29 S5 stock-outside-band"];

export function samplePhotoFindingAllowed(finding: Pick<Finding, "rule" | "where">, slug: string, path: string, html: string): boolean {
  const listed = new Set(samplePagePhotos(slug, path).map((p) => p.photo.pexelsId));
  if (listed.size === 0) return false;
  if (!SAMPLE_PHOTO_EXCEPTION_RULES.includes(finding.rule)) return false;
  if (finding.where !== `${path} <img>` && finding.where !== `${path} <source>`) return false;
  const ids = new Set([...html.matchAll(/pexels-(\d+)/gi)].map((m) => Number(m[1])));
  return ids.size >= 1 && [...ids].every((id) => listed.has(id));
}

/**
 * The served page's photo paths: `/_media/pexels-<id>/` to the sample's own
 * photo root, for this sample's listed photos only. Anything else under
 * `/_media` is left as it is, and `sampleDocumentProblems` refuses it.
 */
export function rewriteSamplePhotoPaths(html: string, slug: string): string {
  const set = samplePhotoSet(slug);
  if (!set) return html;
  let out = html;
  for (const photo of sampleAllPhotos(slug)) {
    out = out.split(`/_media/${samplePhotoMediaId(photo)}/`).join(`${samplePhotoRoot(slug)}${samplePhotoMediaId(photo)}/`);
  }
  return out;
}
