import type { Theme } from "./themes";

/**
 * The graphic signature.
 *
 * A palette is not a feel. Five themes that differ only in hue and type read as
 * one template with a colour picker, which is the exact note this pass exists to
 * answer. So each theme owns one graphic move, and the move appears three times
 * on a single scroll: as the texture inside every empty photo slot, as the edge
 * that opens the hero, and as the treatment on a banded section. Three sightings
 * is roughly what it takes for a viewer to be able to describe a thing
 * afterwards, and being describable afterwards is the whole point.
 *
 * Everything here is a CSS gradient or a box shadow. No images, no JavaScript,
 * no second font. A flourish that costs a request does not ship.
 */

/**
 * Where the texture, the edge and the hero composition went.
 *
 * They used to be three switches on `t.shape.signature`, one arm per theme.
 * They are now the `motif` option sets in `./variation.ts`, three per theme, and
 * the renderer reads them off the resolved presentation. The move is not a
 * refactor for its own sake: the three interact, so ADR-0010 decision 6 says
 * they are one axis of pre-composed sets rather than three axes that multiply.
 * The theme still owns which move it is, ironwood is still the hazard rule and
 * dispatch is still the perforation; what varies per tenant is how that one
 * move is composed on the first screen.
 *
 * `depthCss` stays here. Depth is never a variation axis: it is one of the four
 * dimensions no two themes share.
 */

/**
 * Depth. Five themes, five ways of sitting above the page, because one shared
 * soft shadow is how a design system starts looking like a component library.
 */
export function depthCss(t: Theme): { plate: string; raised: string; pressed: string } {
  switch (t.shape.depth) {
    case "cut":
      // No shadow at all on a near black page. Weight lives in the border, and
      // the corner is notched, which is the thing you remember.
      return {
        plate: "none",
        raised: "none",
        pressed: "none",
      };
    case "engrave":
      return {
        plate: "inset 0 1px 0 color-mix(in srgb, #fff 70%, transparent)",
        raised: "inset 0 1px 0 color-mix(in srgb, #fff 26%, transparent)",
        pressed: "inset 0 2px 3px color-mix(in srgb, #000 22%, transparent)",
      };
    case "lift":
      return {
        plate: "0 1px 2px rgba(16,24,20,.06), 0 12px 28px -14px rgba(16,24,20,.22)",
        raised: "0 2px 4px rgba(16,24,20,.10), 0 10px 20px -10px rgba(16,24,20,.35)",
        pressed: "0 1px 2px rgba(16,24,20,.18)",
      };
    case "frame":
      return {
        plate:
          "0 0 0 1px var(--line), 0 0 0 4px var(--surface), 0 0 0 5px color-mix(in srgb, var(--line) 80%, var(--ink))",
        raised: "0 0 0 2px var(--surface), 0 0 0 3px var(--accent)",
        pressed: "0 0 0 2px var(--surface), 0 0 0 3px var(--accent), inset 0 2px 4px rgba(0,0,0,.2)",
      };
    case "step":
      return {
        plate: "4px 4px 0 color-mix(in srgb, var(--ink) 16%, transparent)",
        raised: "3px 3px 0 var(--ink)",
        pressed: "0 0 0 var(--ink)",
      };
    case "drop":
      // A hard drop straight down, in a darker cut of the accent: the button
      // reads as a block with weight under it, the marquee letter on a stand.
      return {
        plate: "0 2px 0 color-mix(in srgb, var(--ink) 8%, transparent), 0 12px 28px -16px color-mix(in srgb, var(--ink) 55%, transparent)",
        raised: "0 6px 0 color-mix(in srgb, var(--accent) 62%, var(--ink))",
        pressed: "0 2px 0 color-mix(in srgb, var(--accent) 62%, var(--ink))",
      };
    case "flat":
      // No shadow of any kind. A plate is a hairline on cream, the way an
      // estate brochure is printed, and a pressed control only darkens.
      return {
        plate: "0 0 0 1px var(--line)",
        raised: "none",
        pressed: "inset 0 0 0 999px color-mix(in srgb, var(--ink) 12%, transparent)",
      };
    case "slab":
      // A slab under the control, straight down and solid, the depth of a
      // tear-off pad: pressed, it sinks the whole slab.
      return {
        plate: "0 3px 0 color-mix(in srgb, var(--ink) 10%, transparent)",
        raised: "0 5px 0 color-mix(in srgb, var(--accent) 58%, var(--ink))",
        pressed: "0 0 0 color-mix(in srgb, var(--accent) 58%, var(--ink))",
      };
  }
}

/**
 * Initials for the brand mark. Two letters from the first two words, one if the
 * name is a single word. Deterministic, no model involvement, and it degrades to
 * something sensible for a name like "A1".
 */
export function monogram(displayName: string): string {
  const words = displayName
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z0-9]/g, ""))
    .filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}
