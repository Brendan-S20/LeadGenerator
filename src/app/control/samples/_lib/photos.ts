import type { OwnerPhotoMap, OwnerPhotoRender } from "@/lib/photos/owner";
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
}

const RYAN = "Ryan Stephens";
const JOSE = "José Andrés Pacheco Cortes";
const MOBO = "МОБО Модульные Котельные";

export const SAMPLE_PHOTOS: Readonly<Record<ServedSampleSlug, SamplePhotoSet>> = {
  "tessaloma-plumbing": {
    heroes: {
      "/": {
        pexelsId: 6419128,
        photographer: "Anıl Karakaya",
        pageUrl: "https://www.pexels.com/photo/plumber-installs-pipe-fittings-6419128/",
        alt: "Stock photo: hands tightening a fitting on a steel water pipe",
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
  },
  "cobbanridge-roofing": {
    heroes: {
      "/": {
        pexelsId: 33404248,
        photographer: RYAN,
        pageUrl: "https://www.pexels.com/photo/professional-roofer-installing-shingles-on-new-roof-33404248/",
        alt: "Stock photo: a roofer nailing down asphalt shingles",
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
  },
  "halvernook-heating-cooling": {
    heroes: {
      "/": {
        pexelsId: 5463575,
        photographer: JOSE,
        pageUrl: "https://www.pexels.com/photo/man-checking-an-air-conditioner-5463575/",
        alt: "Stock photo: a technician reading gauges at an outdoor cooling unit",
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

/** The photo as the renderer's owner hero input, on `/_media` paths. */
function asOwnerHero(photo: SamplePhoto): OwnerPhotoRender {
  const mediaId = samplePhotoMediaId(photo);
  const set = (format: (typeof OWNER_VARIANT_FORMATS)[number]) =>
    Object.fromEntries(OWNER_VARIANT_WIDTHS.map((w) => [w, ownerMediaPath(mediaId, w, format)]));
  return { mediaId, slot: "hero", variants: { avif: set("avif"), webp: set("webp") }, ...SAMPLE_PHOTO_SIZE, alt: photo.alt };
}

/** The owner photo map one page of a sample renders with: its own hero photo, or nothing. */
export function sampleOwnerPhotos(slug: string, path: string): OwnerPhotoMap {
  const hero = samplePhotoSet(slug)?.heroes[path];
  return hero ? { hero: asOwnerHero(hero) } : {};
}

/**
 * The served-bytes gate's findings the #82 exception causes by design: a
 * stock photo (the gate reads "pexels" in the path as stock, correctly) in
 * the hero section, outside an atmosphere band. INV-29 S5 bars that for a
 * real tenant, and still does; issue #82 allows it on these three samples'
 * listed hero photos only. A finding is let through only when its rule is
 * one of those two, it is on this page's `<img>` or `<source>`, and every
 * stock reference the page makes is this page's own listed hero photo.
 * Anything else, including any other photo, stays a blocker.
 */
export const SAMPLE_PHOTO_EXCEPTION_RULES: readonly string[] = ["INV-29 S5 stock-inside-section", "INV-29 S5 stock-outside-band"];

export function samplePhotoFindingAllowed(finding: Pick<Finding, "rule" | "where">, slug: string, path: string, html: string): boolean {
  const hero = samplePhotoSet(slug)?.heroes[path];
  if (!hero) return false;
  if (!SAMPLE_PHOTO_EXCEPTION_RULES.includes(finding.rule)) return false;
  if (finding.where !== `${path} <img>` && finding.where !== `${path} <source>`) return false;
  const ids = new Set([...html.matchAll(/pexels-(\d+)/gi)].map((m) => Number(m[1])));
  return ids.size === 1 && ids.has(hero.pexelsId);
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
  for (const photo of Object.values(set.heroes)) {
    out = out.split(`/_media/${samplePhotoMediaId(photo)}/`).join(`${samplePhotoRoot(slug)}${samplePhotoMediaId(photo)}/`);
  }
  return out;
}
