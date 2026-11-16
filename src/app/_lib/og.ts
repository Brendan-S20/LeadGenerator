import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The words and the mark behind `src/app/opengraph-image.tsx` (issue #26).
 * Kept out of the route file so that file exports only what Next reads from
 * an image route.
 */

/** The share image's one line, as approved on issue #26, without "Coming soon." (PR #50, Brendan, 2026-10-18). */
// Issue #240: without "trade" (Product review on PR #241).
export const OG_LINE = "Websites for local businesses across the US.";

/** The image's alt text, written to `og:image:alt`. */
export const OG_ALT = `CustomerReady. ${OG_LINE}`;

/** `public/brand/customerready-mark.png`: the mark and wordmark, 1920 x 819, on white. */
export const MARK_PATH = join(process.cwd(), "public", "brand", "customerready-mark.png");
export const MARK_WIDTH = 1920;
export const MARK_HEIGHT = 819;

export async function markDataUrl(path: string = MARK_PATH): Promise<string> {
  const bytes = await readFile(path);
  return `data:image/png;base64,${bytes.toString("base64")}`;
}
