import type { Theme } from "@/lib/design/themes";
import { FALLBACK_LOCALS, FALLBACK_METRICS } from "./fallback";
import { FONT_FILES } from "./manifest";
import type { FallbackMetrics, FontFile } from "./types";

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
 * The CSS family name of a theme's metric-matched fallback on one local face.
 * Named for the theme, never for the webfont: "Plex" and "Lora" are Reserved
 * Font Names under the OFL, and this family is a different font.
 */
export const fallbackFamily = (t: Pick<Theme, "id">, local: FallbackMetrics["faces"][number]["local"]): string => `${t.id} fallback ${local}`;

/** The local faces a theme falls back to before its webfont lands, in stack order. */
export function fallbackLocals(t: Theme): Array<FallbackMetrics["faces"][number]["local"]> {
  const wf = t.font.webfont;
  const m = wf ? FALLBACK_METRICS[wf.family] : undefined;
  return m ? [...new Set(m.faces.map((f) => f.local))] : [];
}

/**
 * Metric-matched fallback faces (INV-30 B7). Until the webfont arrives the page
 * is set in a local face, and when it lands every line in it is laid out
 * again. Each rule here names installed faces with `local()` (no request to
 * any host), scales them with `size-adjust` to the webfont's measured average
 * advance, and pins ascent, descent and line gap to the webfont's, so the
 * swap changes the letterforms and moves almost nothing. Measured by
 * fallback-measure.mjs in Chromium; the stacks in themes.ts name these families
 * directly after the webfont. A 400 face serves weights to 500 and a 700 face
 * serves 600 and up, by the CSS matching rules, so each role is measured at
 * the weight the page asks for in it.
 */
export function fallbackFaceCss(t: Theme): string {
  const wf = t.font.webfont;
  const m = wf ? FALLBACK_METRICS[wf.family] : undefined;
  if (!m) return "";
  return m.faces
    .map((f) => {
      const names = FALLBACK_LOCALS[f.local][f.weight === 400 ? "regular" : "bold"];
      const src = names.map((n) => `local("${n}")`).join(",");
      return `@font-face{font-family:"${fallbackFamily(t, f.local)}";font-style:normal;font-weight:${f.weight};src:${src};size-adjust:${f.sizeAdjust}%;ascent-override:${f.ascentOverride}%;descent-override:${f.descentOverride}%;line-gap-override:${f.lineGapOverride}%}`;
    })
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

/**
 * The weight a price range asks of the heading face: the lightest weight the
 * theme ships. The figures are set large in the heading family but sit under a
 * bold service label, so they read lighter than a heading. Before sprint ii the
 * rule asked for the heading weight and lost to `.prices td{font-weight:400}`,
 * so the browser drew 400 with whichever shipped face was nearest: Archivo 600,
 * Lora 500, Plex 600, Source Serif 400, Inter 400. This asks for exactly those
 * faces, so nothing on the page changes and nothing asks for a weight that is
 * not shipped. A system-only theme gets 400.
 */
export function priceWeight(t: Theme): number {
  return t.font.webfont ? Math.min(...t.font.webfont.weights) : 400;
}

export function primaryFace(t: Theme): FontFile | undefined {
  const wf = t.font.webfont;
  if (!wf) return undefined;
  if (!t.font.heading.includes(wf.family)) return undefined;
  return themeFontFiles(t).find((f) => f.subset === "latin" && f.weights.includes(t.font.headingWeight));
}
