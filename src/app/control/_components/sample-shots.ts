import { defaultControlUrl } from "@/lib/render/html";

/**
 * The landing's sample shots: the hero product shot (FX2, band 2) and the
 * sample row's thumbnails (band 4). docs/design/landing-v6-visuals.md 3.1, 3.2
 * and 4; docs/03 "Ruling 2026-10-01 (sprint mm1)".
 *
 * MM1-F2, flipped by issue #82: the files are in `public/marketing/samples/`,
 * made by `scripts/sample-shots.ts` (design section 4: rendered from
 * `readySamples()`, the served bytes checked equal to the built bytes, the
 * SG4(a) bar asserted first and in frame), one entry per served sample here,
 * and `sample-shots.manifest.json` beside this file pins each set to the
 * facts and the home page it shows (C8; `sample-shots.test.ts` fails when
 * either changes, so a stale shot cannot ship). Nothing here imports an
 * image: the pages name the paths, and the files serve from `public/` on the
 * control host only. Every surface that shows a shot still renders its
 * flag-off state while `SAMPLES_GALLERY_APPROVED` is false.
 */
export interface SampleShot {
  /** A `SAMPLE_FIXTURES` slug, which the gallery serves at `/samples/<slug>`. */
  readonly slug: string;
  /** `SAMPLE_FIXTURES[].trade`, the plain word SG4(c) and FX2's alt text use. */
  readonly trade: string;
  /** The made-up business name, as the sample's facts carry it. */
  readonly name: string;
  /** First screen at 1280x800, WebP, at 640 and 1280 wide. */
  readonly laptop: { readonly w640: string; readonly w1280: string };
  /** First screen at 390x844, WebP, at 240 and 390 wide. */
  readonly phone: { readonly w240: string; readonly w390: string };
}

/** Where the files are. Every path in `SAMPLE_SHOTS` starts here. */
export const SAMPLE_SHOT_ROOT = "/marketing/samples/";

function shot(slug: string, trade: string, name: string): SampleShot {
  const at = (file: string) => `${SAMPLE_SHOT_ROOT}${slug}/${file}.webp`;
  return {
    slug,
    trade,
    name,
    laptop: { w640: at("laptop-640"), w1280: at("laptop-1280") },
    phone: { w240: at("phone-240"), w390: at("phone-390") },
  };
}

/** One per served sample, in `SAMPLE_FIXTURES` order (MM1-F2, issue #82). */
export const SAMPLE_SHOTS: readonly SampleShot[] = [
  shot("tessaloma-plumbing", "plumbing", "Tessaloma Plumbing"),
  shot("cobbanridge-roofing", "roofing", "Cobbanridge Roofing"),
  shot("halvernook-heating-cooling", "heating and cooling", "Halvernook Heating and Cooling"),
];

/**
 * The one sample the hero shows (FX2: one shot, one caption; C2 refused the
 * strip). A constant, not a rotation. A change of hero sample goes back to
 * the office (C8). Issue #43 retired `thornquay-auto-repair` from the
 * gallery, and the landing row is always a subset of what the gallery serves
 * (C7), so the hero moved to a served demo. Issue #82 is the flip that
 * brings this choice to the office (C8: a change of hero sample comes back).
 */
export const HERO_SAMPLE_SLUG = "tessaloma-plumbing";

/** FX2's laptop alt text, with the sample's trade (docs/03, F2, FX2). */
export function heroShotAlt(trade: string): string {
  return `A sample CustomerReady site for a made-up ${trade} business, on a laptop`;
}

/** SG4(c)'s thumbnail alt text, never the business name alone. */
export function thumbnailAlt(trade: string): string {
  return `Sample site for a made-up ${trade} business`;
}

/**
 * The address the laptop frame's bar shows: the real sample path on the host
 * the control site serves under (MM1-F3). Read from `defaultControlUrl`,
 * never typed, so a domain change changes it, and the shots are retaken (C8).
 */
export function sampleAddress(slug: string, controlUrl: string = defaultControlUrl()): string {
  return `${new URL(controlUrl).host}/samples/${slug}`;
}
