import type { Theme } from "@/lib/design/themes";
import { FONT_FILES } from "./manifest";
import type { FontFile } from "./types";

/**
 * Self-hosted theme fonts. INV-30 B4.
 *
 * A generated page asks nothing of any host but its own on load. The theme's
 * one family is declared with `@font-face` rules whose `src` is a root-relative
 * path on the page's own origin, `/_fonts/<sha256>.woff2`, which the platform
 * serves from the vendored files in this directory (B3). The path carries no
 * tenant identifier: these are public OFL fonts.
 *
 * latin and latin-ext are separate faces with Google's own `unicode-range`, so
 * an accented business name renders in the theme face and the latin-ext file
 * is fetched only by a page that has such a character.
 */

/** The fixed path every host serves fonts from. Platform wires this (B3). */
export const FONT_ROUTE = "/_fonts/";

export const fontHref = (f: Pick<FontFile, "sha256">): string => `${FONT_ROUTE}${f.sha256}.woff2`;

/** Every vendored file for a theme's family, in manifest order. Also what an export carries (B8). */
export function themeFontFiles(t: Theme): FontFile[] {
  const wf = t.font.webfont;
  if (!wf) return [];
  return FONT_FILES.filter((f) => f.family === wf.family && f.weights.some((w) => wf.weights.includes(w)));
}

/** The `@font-face` rules for a theme, or an empty string for a system-only theme. */
export function fontFaceCss(t: Theme): string {
  return themeFontFiles(t)
    .map(
      (f) =>
        `@font-face{font-family:"${f.family}";font-style:${f.style};font-weight:${f.weight};font-display:swap;src:url(${fontHref(f)}) format("woff2");unicode-range:${f.unicodeRange}}`,
    )
    .join("\n");
}

/**
 * The one preload a page gets: the heading face at the theme's heading weight,
 * latin subset. The heading is the largest text in the first viewport, so it is
 * the face whose swap a visitor would see. `crossorigin` is required even on
 * our own origin, because a font fetch is always a CORS request and a preload
 * without it is fetched twice.
 */
export function fontPreload(t: Theme): string {
  const f = primaryFace(t);
  return f ? `<link rel="preload" href="${fontHref(f)}" as="font" type="font/woff2" crossorigin>` : "";
}

export function primaryFace(t: Theme): FontFile | undefined {
  const wf = t.font.webfont;
  if (!wf) return undefined;
  if (!t.font.heading.includes(wf.family)) return undefined;
  return themeFontFiles(t).find((f) => f.subset === "latin" && f.weights.includes(t.font.headingWeight));
}
