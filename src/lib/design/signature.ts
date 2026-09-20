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
 * The fill for a surface that is waiting for a photograph.
 *
 * An empty grey rectangle reads as a broken image, and a broken image on the
 * first site a stranger ever sees from us is worse than no photo at all. These
 * are drawn panels: they are meant to look deliberate while empty and to be
 * replaced without a layout change when the owner sends the real thing.
 */
export function textureCss(t: Theme): string {
  switch (t.shape.signature) {
    case "stencil":
      // Hazard hatch. Reads as site marking, which is where this theme lives.
      return `repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 30%, transparent) 0 2px, transparent 2px 11px)`;
    case "keyline":
      // Ruled paper. The editorial theme fills its gaps with a ruled sheet.
      return `repeating-linear-gradient(180deg, color-mix(in srgb, currentColor 16%, transparent) 0 1px, transparent 1px 9px)`;
    case "lift":
      // Dot grid, the drafting surface under a raised card.
      return `radial-gradient(color-mix(in srgb, currentColor 24%, transparent) 1px, transparent 1px)`;
    case "crest":
      // Crosshatch, the engraving under a crest.
      return `repeating-linear-gradient(45deg, color-mix(in srgb, currentColor 14%, transparent) 0 1px, transparent 1px 8px), repeating-linear-gradient(-45deg, color-mix(in srgb, currentColor 14%, transparent) 0 1px, transparent 1px 8px)`;
    case "ticket":
      // Tick rule, the measure printed down the side of a dispatch ticket.
      return `repeating-linear-gradient(90deg, color-mix(in srgb, currentColor 26%, transparent) 0 1px, transparent 1px 13px)`;
  }
}

/** Texture tile size, because a dot grid and a hatch do not want the same one. */
export function textureSize(t: Theme): string {
  return t.shape.signature === "lift" ? "12px 12px" : "auto";
}

/**
 * The edge that opens the hero and closes a banded section.
 *
 * Full bleed, 8 to 10px, drawn once per page at the top of the hero. It is the
 * first colour a prospect sees under the header and it is different in every
 * theme.
 */
export function edgeCss(t: Theme): string {
  switch (t.shape.signature) {
    case "stencil":
      return `repeating-linear-gradient(135deg, var(--accent) 0 12px, color-mix(in srgb, var(--accent) 22%, var(--ink)) 12px 24px)`;
    case "keyline":
      // A rule, a gap, a hairline. A single bar of accent across a third of the
      // width read as a progress indicator, which is the wrong object entirely.
      return `linear-gradient(180deg, var(--accent) 0 2px, transparent 2px 4px, var(--line) 4px 5px)`;
    case "lift":
      return `linear-gradient(90deg, var(--accent), color-mix(in srgb, var(--accent) 52%, var(--surface)))`;
    case "crest":
      return `linear-gradient(180deg, var(--accent) 0 2px, var(--surface) 2px 5px, var(--accent) 5px 100%)`;
    case "ticket":
      return `repeating-linear-gradient(90deg, var(--accent) 0 11px, transparent 11px 18px)`;
  }
}

/** Height of that edge. The perforated one wants to be thinner. */
export function edgeHeight(t: Theme): number {
  switch (t.shape.signature) {
    case "stencil":
      return 10;
    case "keyline":
      return 5;
    case "lift":
      return 6;
    case "crest":
      return 9;
    case "ticket":
      return 7;
  }
}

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
