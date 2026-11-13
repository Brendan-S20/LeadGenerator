import { contrastRatio, type Finding } from "@/lib/pipeline/qa";
import { monogram } from "./signature";
import { THEME_IDS, type Theme, type ThemeId } from "./themes";
import { ACCENTS, presentationColor, resolvePresentation, type Presentation } from "./variation";

/**
 * The tenant favicon. BACKLOG 10c.
 *
 * A site we build in a business's name shows that business in the browser tab,
 * not a blank page icon and not ours. The icon is the header's monogram mark
 * redrawn at 32 units: the business's initials (`monogram`, the same function
 * the header uses) on the theme's own brand treatment, in the tenant's resolved
 * accent. Nothing here is chosen by a model or at runtime. The inputs are a
 * theme id, an accent option id from `ACCENTS` and two initials, and every
 * colour pair the icon draws is an AA pair `checkFavicon` tests over every
 * presentation the system can produce.
 *
 * Why a same-origin path and not an inline `data:` URI. Measured 2026-09-28 in
 * Chromium 1194: under the tenant CSP's `img-src 'self'` a `data:` icon is
 * refused and logs a console error, and the rendered gate (INV-29 S2) refuses
 * `data:` in an icon link as well. Both refusals are correct, so neither is
 * loosened for an icon. A root-relative `/_icon/...` passes both: it is 'self'
 * to the CSP and own-origin to the gate.
 *
 * The path carries everything the icon is made of and nothing else, so the
 * answer depends only on the path, is identical for every host, and says
 * nothing about whose site asked for it: the requester supplied the initials.
 * That lets the route pass on every host before the preview gate, the way
 * `/_fonts` does, and be cached immutably. `v1` is the drawing's version: a
 * change to the drawing bumps it, so a year of immutable cache never pins the
 * old one.
 *
 * The glyph is SVG `<text>` in a system face. An SVG used as an image cannot
 * load a webfont, and embedding the theme's woff2 would mean subsetting it,
 * which INV-30 B2 forbids. The theme's serif or sans, weight and case carry
 * over; the family is the platform's.
 */

export const FAVICON_ROUTE = "/_icon";
export const FAVICON_VERSION = "v1";

/**
 * Whether the renderer emits the icon link by default.
 *
 * True since `/_icon/v1/<file>.svg` is served on every host
 * (`src/app/%5Ficon/[...path]/route.ts` and the middleware's pass-through,
 * sprint 2026-09-28-jj). A link to a path nothing answers is worse than no
 * link: Chromium logs the 404 as a console error on every page load, so this
 * was false until the route shipped. `renderSite`'s `favicon` option
 * overrides it either way.
 */
export const FAVICON_SERVED = true;

/** Exactly `/_icon/v1/<theme>-<accent>-<0 to 2 of A-Z 0-9>.svg`. */
const FAVICON_PATH = /^\/_icon\/v1\/([a-z]{1,24})-([a-z]{1,24})-([A-Z0-9]{0,2})\.svg$/;

/** Response headers for the route. The SVG carries no script and the policy says so if it is ever opened as a document. */
export const FAVICON_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "image/svg+xml",
  "Cache-Control": "public, max-age=31536000, immutable",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
};

/** The initials the icon draws: the header mark's, restricted to what the path admits. */
export function faviconInitials(displayName: string): string {
  return monogram(displayName).replace(/[^A-Z0-9]/g, "").slice(0, 2);
}

/** The icon's root-relative path for a resolved presentation and a business name. */
export function faviconPath(p: Presentation, displayName: string): string {
  return `${FAVICON_ROUTE}/${FAVICON_VERSION}/${p.ids.theme}-${p.ids.accent}-${faviconInitials(displayName)}.svg`;
}

/** The `<link>` the renderer puts in `<head>`. */
export function faviconLink(p: Presentation, displayName: string): string {
  return `<link rel="icon" type="image/svg+xml" href="${faviconPath(p, displayName)}">`;
}

/**
 * The glyph and ground a presentation's icon draws. A filled mark sets
 * `accentInk` on `accent`; an outlined one (harbor's rule, heritage's crest)
 * sets `accent` on the page `surface`. Both are pairs the renderer already
 * draws, named here so the icon is tested on its own terms.
 */
export function faviconColors(p: Presentation): { glyph: string; ground: string; edge: string } {
  const c = presentationColor(p);
  switch (p.theme.layout.brand) {
    case "rule":
      return { glyph: c.accent, ground: c.surface, edge: c.line };
    case "crest":
      return { glyph: c.accent, ground: c.surface, edge: c.accent };
    default:
      return { glyph: c.accentInk, ground: c.accent, edge: c.accent };
  }
}

/** AA on the glyph pair. Every finding is a blocker; the design suite runs this over every presentation. */
export function checkFavicon(p: Presentation): Finding[] {
  const { glyph, ground } = faviconColors(p);
  const ratio = contrastRatio(glyph, ground);
  if (ratio >= 4.5) return [];
  return [
    {
      severity: "blocker",
      rule: "wcag contrast",
      where: `${p.theme.id}/${p.ids.accent}: favicon initials`,
      detail: `Contrast ratio ${ratio.toFixed(2)} is below the 4.5 minimum for ${glyph} on ${ground}.`,
    },
  ];
}

function serif(t: Theme): boolean {
  return /\bserif\s*$/.test(t.font.heading) && !/sans-serif\s*$/.test(t.font.heading);
}

/** A system stack of the theme's kind. The webfont is not reachable from an SVG image. */
function glyphFont(t: Theme): { family: string; stretch: string } {
  if (serif(t)) return { family: "Georgia, 'Times New Roman', serif", stretch: "normal" };
  if (/Condensed/.test(t.font.heading)) return { family: "'Arial Narrow', Arial, Helvetica, sans-serif", stretch: "condensed" };
  return { family: "Arial, Helvetica, sans-serif", stretch: "normal" };
}

/** Approximate bold cap advance in em, Arial Bold, with Georgia Bold about 8 percent wider. */
function advance(text: string, isSerif: boolean): number {
  let em = 0;
  for (const ch of text) {
    if (ch === "I") em += 0.28;
    else if (/[0-9]/.test(ch)) em += 0.56;
    else if (/[EFJLT]/.test(ch)) em += 0.62;
    else if (ch === "M") em += 0.84;
    else if (ch === "W") em += 0.95;
    else em += 0.73;
  }
  return isSerif ? em * 1.08 : em;
}

/**
 * The drawing. Five brand treatments, the same five the header lockup uses,
 * so the tab and the first thing on the page are one mark:
 *
 *   stamp  a full accent square with one notched corner, ironwood's cut
 *   rule   the page surface, a hairline keyline in `line`, a rounded corner
 *          at the theme's radius, and an accent rule under the initials
 *   plate  a rounded accent plate at foundry's soft radius
 *   crest  the page surface in a square accent keyline, a serif set in accent
 *   tab    an accent plate with a detached accent bar under it, dispatch's tab
 *   disc   a full accent circle, marquee's badge (issue #196)
 *   gable  the page surface in a square keyline with a roofline over the
 *          initials, manor's crest
 *   split  a rounded accent tile cut on the diagonal, bulletin's heat and cool
 */
export function faviconSvg(p: Presentation, initials: string): string {
  const t = p.theme;
  const { glyph, ground, edge } = faviconColors(p);
  const font = glyphFont(t);
  const text = initials.replace(/[^A-Z0-9]/g, "").slice(0, 2);
  /* A serif's hairlines vanish first at 16px, so it is set a size up; a
     condensed face has the width to spare. Both measured on the contact sheet. */
  const size = text.length > 1 ? (font.stretch === "condensed" || serif(t) ? 17 : 15) : 19;
  /* A wide pair (MW, WM) would run into the frame. Its width is estimated from
     bold cap advances and, only when it would overrun the mark's inner width,
     the glyphs are fitted to it. A narrow pair is never stretched. */
  const inner = { stamp: 26, rule: 24, plate: 26, crest: 22, tab: 26, disc: 22, gable: 22, split: 26 }[t.layout.brand];
  const wide = advance(text, serif(t)) * size;
  const fit = wide > inner ? ` textLength="${inner}" lengthAdjust="spacingAndGlyphs"` : "";
  let shape: string;
  let cy = 16;
  switch (t.layout.brand) {
    case "stamp":
      shape = `<path d="M0 0H32V25L25 32H0Z" fill="${ground}"/>`;
      break;
    case "rule": {
      const r = Math.max(2, Math.round((t.shape.radius / 36) * 32));
      shape =
        `<rect x=".5" y=".5" width="31" height="31" rx="${r}" fill="${ground}" stroke="${edge}"/>` +
        `<rect x="9" y="25" width="14" height="2" fill="${glyph}"/>`;
      cy = 14.5;
      break;
    }
    case "plate": {
      const r = Math.round((Math.max(0, t.shape.radius - 3) / 36) * 32);
      shape = `<rect width="32" height="32" rx="${r}" fill="${ground}"/>`;
      break;
    }
    case "crest":
      shape = `<rect x="1" y="1" width="30" height="30" fill="${ground}" stroke="${edge}" stroke-width="2"/>`;
      break;
    case "tab":
      shape = `<rect width="32" height="27" fill="${ground}"/><rect y="29" width="32" height="3" fill="${edge}"/>`;
      cy = 13.5;
      break;
    /* Issue #196. disc is marquee's round badge; gable is manor's square
       keyline with a roofline struck over the initials; split is bulletin's
       tile cut on the diagonal, the heat and cool halves. */
    case "disc":
      shape = `<circle cx="16" cy="16" r="16" fill="${ground}"/>`;
      break;
    case "gable":
      shape =
        `<rect x="1" y="1" width="30" height="30" fill="${ground}" stroke="${edge}" stroke-width="1.5"/>` +
        `<path d="M7 11L16 5L25 11" fill="none" stroke="${glyph}" stroke-width="1.5"/>`;
      cy = 19;
      break;
    case "split":
      shape = `<rect width="32" height="32" rx="6" fill="${ground}"/><path d="M0 32L32 0V32Z" fill="${edge}" opacity=".35"/>`;
      break;
  }
  const glyphEl = text
    ? `<text x="16" y="${cy}" text-anchor="middle" dominant-baseline="central" font-family="${font.family}" font-weight="${t.font.headingWeight}" font-stretch="${font.stretch}" font-size="${size}"${fit} fill="${glyph}">${text}</text>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">${shape}${glyphEl}</svg>`;
}

/**
 * The route's whole job: the SVG for a request path, or null for a 404.
 *
 * Only the exact shape resolves. An unknown theme is null. An accent id that
 * is well formed but not in the theme's set falls back to the theme's default,
 * INV-20's rule, because a stored page may name an accent that has since been
 * retired and its tab should still show a mark rather than a 404.
 */
export function faviconForPath(pathname: string): string | null {
  const m = FAVICON_PATH.exec(pathname);
  if (!m) return null;
  const [, themeId, accentId, initials] = m;
  if (!(THEME_IDS as readonly string[]).includes(themeId!)) return null;
  const id = themeId as ThemeId;
  const accent = ACCENTS[id].options.some((o) => o.id === accentId) ? accentId! : ACCENTS[id].defaultId;
  return faviconSvg(resolvePresentation(id, { theme: id, accent }), initials!);
}
