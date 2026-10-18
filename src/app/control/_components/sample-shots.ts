import { defaultControlUrl } from "@/lib/render/html";

/**
 * The landing's sample shots: the hero product shot (FX2, band 2) and the
 * sample row's thumbnails (band 4). docs/design/landing-v6-visuals.md 3.1, 3.2
 * and 4; docs/03 "Ruling 2026-10-01 (sprint mm1)".
 *
 * MM1-F2: no sample image is in a served path before the commit that flips
 * `SAMPLES_GALLERY_APPROVED`. A file in `public/` is served whether or not
 * anything links to it, and a static import counts as a served path. So this
 * list is empty, nothing here imports an image, and `../page.test.ts` holds
 * `public/marketing/samples/` absent. The flip commit adds the files, made by
 * the capture script (design section 4: rendered from `readySamples()`, the
 * SG4(a) bar asserted first and in frame), and one entry per sample here, with
 * the manifest the C8 drift test reads. Until then every surface that would
 * show a shot renders its flag-off state: the hero keeps the wireframe and its
 * rings, and band 4 does not render.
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

/** Where the flip commit puts the files. Every path in `SAMPLE_SHOTS` starts here. */
export const SAMPLE_SHOT_ROOT = "/marketing/samples/";

/** Empty until the gallery flip (MM1-F2). */
export const SAMPLE_SHOTS: readonly SampleShot[] = [];

/**
 * The one sample the hero shows (FX2: one shot, one caption; C2 refused the
 * strip). A constant, not a rotation. A change of hero sample goes back to
 * the office (C8). Issue #43 retired `thornquay-auto-repair` from the
 * gallery, and the landing row is always a subset of what the gallery serves
 * (C7), so the hero moved to a served demo. Nothing renders it until the
 * flip, and the flip commit brings this choice to the office.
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
