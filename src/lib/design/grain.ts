import type { Theme } from "./themes";

/**
 * Grain. docs/05-design-system.md section 5.5.
 *
 * A flat fill is the single largest reason a generated page reads as
 * generated: every pixel of a band is the same value, and nothing printed or
 * painted is. Each theme owns one grain, drawn by an inline SVG
 * `feTurbulence` filter, never an image: no request, nothing for the tenant
 * CSP to refuse, nothing INV-30 has to exempt, and no `data:` URI for the
 * rendered gate's S2 to block. The grain is fixed per theme (a seeded filter
 * with a fixed frequency), so the same theme draws the same paper on every
 * tenant; it is not a variation axis and nobody picks it.
 *
 * It is drawn on three grounds only: the hero, the one inverted band style,
 * and the closing band. Those are the surfaces that carry the most colour, and
 * a grain on every band would be a turbulence raster the height of the page.
 *
 * Contrast is a test, not an opinion. The grain is drawn in the colour of the
 * text on its ground, so at worst a pixel of ground moves `opacity` of the way
 * toward the text colour. `checkPresentation` measures every text pair on a
 * grained ground against that worst pixel, at the same 4.5 floor.
 */
export interface Grain {
  /** What it is, in one sentence. A grain that cannot be described is noise. */
  note: string;
  /** feTurbulence baseFrequency, one value or "x y". */
  frequency: string;
  octaves: number;
  seed: number;
  /**
   * The strongest a single pixel of grain can be, as a share of the text
   * colour laid over the ground. The filter's alpha tops out at 1, so this is
   * the element opacity and also the worst case the contrast test uses.
   */
  opacity: number;
}

export const GRAINS: Record<Theme["shape"]["signature"], Grain> = {
  stencil: {
    note: "Grit. A coarse, sparse speck like a sprayed stencil on steel plate.",
    frequency: "0.82",
    octaves: 2,
    seed: 11,
    opacity: 0.08,
  },
  keyline: {
    note: "Paper tooth. A fine, even grain a little longer across than down, like laid stock.",
    frequency: "0.95 0.62",
    octaves: 2,
    seed: 23,
    opacity: 0.1,
  },
  lift: {
    note: "Soft noise. The finest and faintest of the five, there to take the digital flatness off a large tint.",
    frequency: "1.15",
    octaves: 2,
    seed: 5,
    opacity: 0.08,
  },
  crest: {
    note: "Laid lines. Horizontal fibre, the way a sheet of rag paper catches light.",
    frequency: "0.018 0.95",
    octaves: 2,
    seed: 31,
    opacity: 0.1,
  },
  ticket: {
    note: "Carbon. A tight, dense speck like the second copy of a work order.",
    frequency: "1.4",
    octaves: 1,
    seed: 17,
    opacity: 0.1,
  },
  badge: {
    note: "Poster stock. A coarse, open fleck like a screen print on billboard paper.",
    frequency: "0.7",
    octaves: 2,
    seed: 41,
    /* Lighter than the five: the burnt orange close is 5.15 with white on
       it, and 0.09 of white in the worst pixel took it under 4.5. */
    opacity: 0.06,
  },
  roofline: {
    note: "Linen. A fine crossed weave, the texture of a cloth-bound estate brochure.",
    frequency: "0.9 0.9",
    octaves: 3,
    seed: 53,
    opacity: 0.08,
  },
  coupon: {
    note: "Newsprint. A tight, even speck like the flyer in the Sunday paper.",
    frequency: "1.25",
    octaves: 1,
    seed: 67,
    opacity: 0.07,
  },
};

export function grainFor(t: Theme): Grain {
  return GRAINS[t.shape.signature];
}

/**
 * One grain layer. The filter sits inside its own SVG so its `feFlood` reads
 * `currentColor` from the layer, and the stylesheet sets the layer's colour
 * per ground: the text colour of whatever it is drawn on. `id` must be unique
 * on the page. Decoration only: `aria-hidden`, not focusable, no pointer.
 *
 * The alpha matrix keeps only the upper part of the noise (`3r - 1.55`), so
 * the grain is a scatter of specks rather than a grey veil over the ground.
 */
export function grainSvg(t: Theme, id: string): string {
  const g = grainFor(t);
  return `<svg class="grain" aria-hidden="true" focusable="false"><filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="${g.frequency}" numOctaves="${g.octaves}" seed="${g.seed}" stitchTiles="stitch"/><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 3 0 0 0 -1.55" result="speck"/><feFlood flood-color="currentColor"/><feComposite in2="speck" operator="in"/></filter><rect width="100%" height="100%" filter="url(#${id})"/></svg>`;
}

/** Mix `over` into `ground` by `share`, in sRGB, as a pixel of grain does. Hex in, hex out. */
export function blend(ground: string, over: string, share: number): string {
  const rgb = (hex: string) => {
    const h = hex.replace("#", "");
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  };
  const a = rgb(ground);
  const b = rgb(over);
  return `#${a.map((v, i) => Math.round(v + (b[i]! - v) * share).toString(16).padStart(2, "0")).join("")}`;
}
