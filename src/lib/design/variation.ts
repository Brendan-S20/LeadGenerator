import type { PackId } from "@/lib/industry/packs";
import type { Theme, ThemeId } from "./themes";
import { THEME_IDS, theme as getTheme } from "./themes";

/**
 * Derived variation: the option sets. ADR-0010, INV-17 to INV-20.
 *
 * Two roofers in the same town, given the same pack and the same theme, must not
 * read as siblings. The forbidden answer is letting the model design the page,
 * because nobody reviews a generated site before a stranger's customers see it.
 * The answer here is that variation is not chosen by anyone: it is *derived*
 * from the tenant's own identity, and it selects from sets that were hand built
 * and machine verified before they entered this file.
 *
 * Three rules govern everything below, and they are the difference between this
 * and a slide back into model-designed pages:
 *
 *   1. An option is a member of a set in this file. `derivePresentation` returns
 *      an id, never a value. Nothing here is computed at runtime. (INV-18)
 *   2. No axis may touch the nine structural signature dimensions. Those are
 *      theme identity and the three-dimension separation rule depends on them
 *      staying at theme level. A type-level guard below makes naming one of them
 *      a compile error rather than a code review note. (INV-19)
 *   3. An unknown option id resolves to the theme's default, so retiring an
 *      option never needs a migration and never silently restyles a live site.
 *      (INV-20)
 *
 * What is deliberately not here: type. See the note above `AXIS_IDS`.
 */

/* -------------------------------------------------------------------------- */
/* INV-19: the guard                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The nine dimensions that are theme identity, named here so the guard below
 * has something to check against. They are the subject of the structural
 * differentiation test in `themes.test.ts`, which keeps every pair of themes
 * seven of thirteen choices apart. If a variation axis reached one of them that
 * test would still pass while measuring nothing.
 */
export const SIGNATURE_DIMENSIONS = [
  "density",
  "header",
  "hero",
  "list",
  "rule",
  "radius",
  "headingCase",
  "typeStack",
  "heroInverted",
] as const;
export type SignatureDimension = (typeof SIGNATURE_DIMENSIONS)[number];

/**
 * The axes.
 *
 * `accent`  one accent, several pre-tested ones. The single largest share of
 *           the colour on the first phone screen: the eyebrow, the button, the
 *           monogram plate, the hero edge and the empty photo panel.
 * `motif`   the theme's own graphic move, composed two ways. This is the axis
 *           that keeps an accent alternate from reading as a palette swap,
 *           because it changes what the first screen is made of.
 * `rhythm`  which band takes the inverted flip and where the banding phase
 *           starts, so two tenants do not have their dark band in the same
 *           place in the scroll.
 *
 * **Type is not an axis, and that is a deliberate departure from the axis table
 * in ADR-0010.** The ADR lists a type alternate as ship-first, but its own
 * decision 3 and INV-19 both name the type stack as one of the nine dimensions
 * variation may never touch, and INV-19 asks for a type-level guard making that
 * unrepresentable. Both cannot hold. Design agrees with the invariant: the
 * heading family is the loudest carrier of theme identity in the set, so harbor
 * in a different serif is not harbor on a different day, it is a sixth theme
 * that skipped the seven-of-thirteen test. Raised for the queen and the
 * compliance officer rather than resolved here.
 */
export const AXIS_IDS = ["accent", "motif", "rhythm"] as const;
export type AxisId = (typeof AXIS_IDS)[number];

/** The theme fields an option is permitted to replace. Colour roles only. */
export type VariableColorKey = "accent" | "accentInk";

/**
 * The compile-time half of INV-19.
 *
 * `StructuralAxis` is `never` while no axis names a signature dimension, and a
 * `never`-extends-`never` conditional is `true`. Add `"density"` to `AXIS_IDS`
 * and this assignment stops typechecking, which is the point: the invariant
 * becomes unrepresentable rather than untested.
 */
type StructuralAxis = Extract<AxisId | VariableColorKey, SignatureDimension>;
const INV_19_NO_STRUCTURAL_AXIS: StructuralAxis extends never ? true : StructuralAxis = true;
void INV_19_NO_STRUCTURAL_AXIS;

/* -------------------------------------------------------------------------- */
/* Axis 1: accent                                                              */
/* -------------------------------------------------------------------------- */

/**
 * One accent, three ways.
 *
 * `docs/05-design-system.md` holds that a theme has exactly one accent, because
 * a second halves the value of the first, and nothing in ADR-0010 is a reason to
 * overturn it. So these are alternates, not duets. Each alternate was picked
 * from the theme's own world, not from a colour wheel: ironwood gets the other
 * two liveries you see on a work site, harbor gets the other two colours a
 * serif on sand has been set in for a century, heritage gets the other two a
 * family business paints on a van.
 *
 * Every one is checked against `surface`, `surfaceAlt` and its own `accentInk`
 * at AA by the presentation-level contrast test. Measured ratios are in the
 * note beside each.
 */
export interface AccentOption {
  id: string;
  label: string;
  /** Why this colour belongs to this theme, for review. */
  note: string;
  color: Record<VariableColorKey, string>;
  /**
   * The packs this accent may be derived for. Absent: every pack. The pack
   * filter (docs/05 section 8.1.1) narrows the set derivation draws from, never
   * the set a pinned record resolves against, so no stored site changes.
   */
  packs?: readonly PackId[];
}

interface OptionSet<T extends { id: string }> {
  /** The theme's own value. An unknown id resolves here. */
  defaultId: string;
  options: T[];
}

export const ACCENTS: Record<ThemeId, OptionSet<AccentOption>> = {
  ironwood: {
    defaultId: "safety",
    options: [
      {
        id: "safety",
        label: "Safety orange",
        note: "The theme's own. Traffic cone on near black, 5.61 on surface.",
        color: { accent: "#E8643C", accentInk: "#1A0B05" },
      },
      {
        id: "hivis",
        label: "Hi-vis amber",
        note: "The other colour on a work site: vest and caution tape. 9.13 on surface.",
        color: { accent: "#EBA93C", accentInk: "#1A1204" },
      },
      {
        id: "marine",
        label: "Marine cyan",
        note: "Equipment livery, and the one cool option for the marine end of the pack. 9.08.",
        color: { accent: "#63C2D6", accentInk: "#04161B" },
        /* Built for the marine end of auto and marine. On a roofer or an
           electrician it read as a pool company. */
        packs: ["auto_marine"],
      },
    ],
  },
  harbor: {
    defaultId: "navy",
    options: [
      {
        id: "navy",
        label: "Deep navy",
        note: "The theme's own. 8.06 on surface.",
        color: { accent: "#1B4E82", accentInk: "#FFFFFF" },
      },
      {
        id: "pine",
        label: "Pine",
        note: "The consulting-room green. Quieter than navy without going soft. 7.28.",
        color: { accent: "#265C4E", accentInk: "#FFFFFF" },
      },
      {
        id: "umber",
        label: "Umber",
        note: "Book cloth. A serif on sand has been set in this since before the web. 7.03.",
        color: { accent: "#7A4A18", accentInk: "#FFFFFF" },
      },
    ],
  },
  foundry: {
    defaultId: "green",
    options: [
      {
        id: "green",
        label: "Deep green",
        note: "The theme's own. 6.56 on white.",
        color: { accent: "#136A4E", accentInk: "#FFFFFF" },
      },
      {
        id: "cobalt",
        label: "Cobalt",
        note: "The default's default. Reads as software rather than trade, which suits the pack. 6.86.",
        color: { accent: "#2159A8", accentInk: "#FFFFFF" },
      },
      {
        id: "rose",
        label: "Rose",
        note: "Warm, for the consumer end: cleaning, grooming, salons. The only warm in this theme. 5.83.",
        color: { accent: "#B03A5B", accentInk: "#FFFFFF" },
        /* Built for the consumer end. On Vandenberg Roofing it read as a salon
           (sprint kk audit), so it is derived only where a shop or a practice
           is the business. */
        packs: ["showroom_retail", "medical_dental"],
      },
    ],
  },
  heritage: {
    defaultId: "oxblood",
    options: [
      {
        id: "oxblood",
        label: "Oxblood",
        note: "The theme's own. 9.33 on cream.",
        color: { accent: "#7A2320", accentInk: "#FDF8F0" },
      },
      {
        id: "forest",
        label: "Bottle green",
        note: "The other colour a two-generation family business paints on a van. 10.05.",
        color: { accent: "#1F4436", accentInk: "#FDF8F0" },
      },
      {
        id: "inkblue",
        label: "Ink blue",
        note: "Signwriter's blue. Cooler, and it makes the cream read as paper rather than as parchment. 9.86.",
        color: { accent: "#2C3E63", accentInk: "#FDF8F0" },
      },
    ],
  },
  dispatch: {
    defaultId: "petrol",
    options: [
      {
        id: "petrol",
        label: "Petrol teal",
        note: "The theme's own. 8.35 on cool paper.",
        color: { accent: "#08505E", accentInk: "#FFFFFF" },
      },
      {
        id: "fleet",
        label: "Fleet blue",
        note: "Municipal and utility. The colour of a truck with a number on the door. 7.87.",
        color: { accent: "#1F4B8F", accentInk: "#FFFFFF" },
      },
      {
        id: "rust",
        label: "Rust",
        note: "The one warm option. On cool paper it reads as urgency without reading as an alarm. 7.74.",
        color: { accent: "#7E3A14", accentInk: "#FFFFFF" },
      },
    ],
  },
  /* Issue #196. The direction themes set a solid accent button on their ink
     hero, so every alternate here is also held at 2.3 or better against
     `ink` and the button carries a surface keyline for its edge. */
  marquee: {
    defaultId: "sunset",
    options: [
      {
        id: "sunset",
        label: "Burnt orange",
        note: "The theme's own, the mockup's sunset orange cut dark enough to read as text on white and on sand. 5.15 on surface, 4.52 on sand.",
        color: { accent: "#BC4818", accentInk: "#FFFFFF" },
      },
      {
        id: "lagoon",
        label: "Lagoon teal",
        note: "The mockup's second colour, the teal of the service area band, as the one accent. Cooler, and it makes the sand read as sand. 6.00 on surface.",
        color: { accent: "#0F6E74", accentInk: "#FFFFFF" },
      },
      {
        id: "clay",
        label: "Clay",
        note: "The redder end of the same sunset: terracotta tile, the local roofs. 6.12 on surface.",
        color: { accent: "#A8402A", accentInk: "#FFFFFF" },
      },
    ],
  },
  manor: {
    defaultId: "bronze",
    options: [
      {
        id: "bronze",
        label: "Bronze",
        note: "The theme's own: the mockup's brass, cut to a bronze that reads as text on cream. 5.70 on cream, 6.32 on white.",
        color: { accent: "#7A5A2B", accentInk: "#FFFFFF" },
      },
      {
        id: "moss",
        label: "Moss",
        note: "The green of the pine panel taken down a stop, for a house in trees. 6.93 on cream.",
        color: { accent: "#3F5A3A", accentInk: "#FFFFFF" },
      },
      {
        id: "brick",
        label: "Brick",
        note: "The brick of the front door photo, as the one warm accent a serif on cream can carry. 6.82 on cream.",
        color: { accent: "#8C3B2E", accentInk: "#FFFFFF" },
      },
    ],
  },
  bulletin: {
    defaultId: "signal",
    options: [
      {
        id: "signal",
        label: "Signal red",
        note: "The theme's own, the mockup's alert red a shade darker so it reads as text on ice. 5.15 on white, 4.61 on ice.",
        color: { accent: "#D02A3A", accentInk: "#FFFFFF" },
      },
      {
        id: "ember",
        label: "Ember",
        note: "The furnace end of the same red: orange-red, the pilot light. 5.31 on white.",
        color: { accent: "#BF400E", accentInk: "#FFFFFF" },
      },
      {
        id: "ultramarine",
        label: "Ultramarine",
        note: "The cooling season's colour, the blue of the ice band at full strength, for a shop that leads with air conditioning. 6.71 on white.",
        color: { accent: "#2457B8", accentInk: "#FFFFFF" },
      },
    ],
  },
};

/* -------------------------------------------------------------------------- */
/* Axis 2: motif                                                               */
/* -------------------------------------------------------------------------- */

/**
 * The theme's graphic move, composed three ways.
 *
 * This is the axis that earns the feature. An accent alternate on its own is a
 * palette swap, and a palette swap is what ADR-0010 exists to avoid being
 * accused of. A motif changes the composition of the first screen: where the
 * edge runs, what fills the empty photo panel, and where the monogram sits in
 * it. Every option in a set is the same move, so the theme still reads as
 * itself. `bracket`, `banner` and `posted` are all the hazard rule; one turns
 * the corner into the copy, one tapes off the top and bottom, one closes the
 * right edge.
 *
 * **Three and not two, and the reason is measured rather than tidy.** Two
 * motifs was the first cut. Rendered at 390 under three seeds, the pair that
 * shared a motif and differed only in accent read as one page with the hue
 * changed, which is the exact charge this feature exists to answer, and half of
 * all pairs share a motif when there are two of them. At three the fold has
 * nine compositions per theme and roughly twenty seven per pack, which is the
 * "under one in thirty on the first screen" ADR-0010 committed to.
 *
 * Per ADR-0010 decision 6, texture, edge and hero composition are one axis of
 * pre-composed sets rather than three axes, because they interact: they are all
 * the same move seen three times on one scroll.
 *
 * Nothing in `heroCss` may set type, density, radius, or the header, hero, list
 * and inversion variants. That is asserted, not trusted: see the structural
 * leakage test in `variation.test.ts`.
 */
export interface MotifOption {
  id: string;
  label: string;
  note: string;
  /** Fill for a surface waiting on a photograph. */
  texture: string;
  textureSize: string;
  /** The full bleed edge that opens the hero and caps a banded section. */
  edge: string;
  edgeHeight: number;
  /** The hero composition, emitted after every theme-level hero rule. */
  heroCss: string;
  /**
   * The motif draws the edge along the bottom of the hero as well as the top.
   * The renderer then drops the edge a tinted first band would draw 1px below
   * it: two copies of the tape stacked with a sliver between read as a
   * rendering fault, and every page without a trust bar showed it. A motif may
   * not reach a band itself (the leakage test), so this is data, not CSS.
   */
  closesHero?: boolean;
}

export const MOTIFS: Record<ThemeId, OptionSet<MotifOption>> = {
  ironwood: {
    defaultId: "bracket",
    options: [
      {
        id: "bracket",
        label: "Bracket",
        note: "The hazard rule turns the corner and runs the full height down the left of the hero, with the copy inside it. One deliberate asymmetry.",
        texture: `repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 30%, transparent) 0 2px, transparent 2px 11px)`,
        textureSize: "auto",
        edge: `repeating-linear-gradient(135deg, var(--accent) 0 12px, color-mix(in srgb, var(--accent) 22%, var(--ink)) 12px 24px)`,
        edgeHeight: 10,
        heroCss: `.hero-edge{background-image:var(--edge), var(--edge);background-size:100% var(--edge-h), var(--edge-h) 100%;background-position:top left, top left}
.hero .wrap{padding-left:calc(20px + var(--edge-h) + 8px)}`,
      },
      {
        id: "banner",
        label: "Taped off",
        note: "The same rule, at a wider pitch, taping off the top and the bottom of the hero instead of bracketing its left. Symmetrical, and the monogram is cut into the bottom left of the panel rather than the top right.",
        texture: `repeating-linear-gradient(45deg, color-mix(in srgb, currentColor 26%, transparent) 0 3px, transparent 3px 16px)`,
        textureSize: "auto",
        edge: `repeating-linear-gradient(135deg, var(--accent) 0 18px, color-mix(in srgb, var(--accent) 18%, var(--ink)) 18px 36px)`,
        edgeHeight: 12,
        heroCss: `.hero-edge{background-image:var(--edge), var(--edge);background-size:100% var(--edge-h), 100% var(--edge-h);background-position:top left, bottom left}
.hero{padding-bottom:calc(var(--band-y) + var(--edge-h))}
.hero .visual-mark{right:auto;left:-10px;top:auto;bottom:-34px}`,
        closesHero: true,
      },
      {
        id: "posted",
        label: "Posted",
        note: "The rule runs the top and then turns down the right edge instead of the left, so the copy stays flush to the page and the stripe closes the screen rather than opening it. The panel's hatch stands vertical.",
        texture: `repeating-linear-gradient(90deg, color-mix(in srgb, currentColor 28%, transparent) 0 2px, transparent 2px 13px)`,
        textureSize: "auto",
        edge: `repeating-linear-gradient(135deg, var(--accent) 0 9px, color-mix(in srgb, var(--accent) 22%, var(--ink)) 9px 18px)`,
        edgeHeight: 9,
        heroCss: `.hero-edge{background-image:var(--edge), var(--edge);background-size:100% var(--edge-h), var(--edge-h) 100%;background-position:top left, top right}
.hero .wrap{padding-right:calc(20px + var(--edge-h) + 8px)}
.hero .visual-mark{right:8px;top:auto;bottom:-30px}`,
      },
    ],
  },

  harbor: {
    defaultId: "ruled",
    options: [
      {
        id: "ruled",
        label: "Ruled sheet",
        note: "A rule, a gap, a hairline across the top, and ruled paper in the empty panel. The editorial theme fills its gaps with a sheet.",
        texture: `repeating-linear-gradient(180deg, color-mix(in srgb, currentColor 16%, transparent) 0 1px, transparent 1px 9px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--accent) 0 2px, transparent 2px 4px, var(--line) 4px 5px)`,
        edgeHeight: 5,
        heroCss: ``,
      },
      {
        id: "margin",
        label: "Margin rule",
        note: "A ledger. One accent hairline across the top, then a ruled margin down the inside of the hero column with the copy set to the right of it, and a squared grid in the panel instead of lines.",
        texture: `repeating-linear-gradient(180deg, color-mix(in srgb, currentColor 14%, transparent) 0 1px, transparent 1px 14px), repeating-linear-gradient(90deg, color-mix(in srgb, currentColor 14%, transparent) 0 1px, transparent 1px 14px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--accent) 0 2px, transparent 2px 100%)`,
        edgeHeight: 3,
        heroCss: `.hero .wrap{position:relative;padding-left:38px}
.hero .wrap::before{content:"";position:absolute;left:20px;top:0;bottom:0;width:4px;border-left:1px solid var(--accent);border-right:1px solid var(--line)}
.hero .visual-mark{font-size:120px;top:-14px;right:2px;opacity:.14}`,
      },
      {
        id: "masthead",
        label: "Masthead",
        note: "No rule across the top at all. The weight moves onto a heavy accent rule directly under the headline, the way a masthead is set, and the panel goes to a wide ruled sheet.",
        texture: `repeating-linear-gradient(180deg, color-mix(in srgb, currentColor 15%, transparent) 0 1px, transparent 1px 17px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--line) 0 1px, transparent 1px 100%)`,
        edgeHeight: 1,
        heroCss: `.hero h1{padding-bottom:20px;border-bottom:3px solid var(--accent)}
.hero .lead{margin-top:22px}
.hero .visual-mark{font-size:132px;top:-18px;right:-2px}`,
      },
    ],
  },

  foundry: {
    defaultId: "glow",
    options: [
      {
        id: "glow",
        label: "Corner glow",
        note: "A single wide glow behind the headline, off the top left corner, and a fine dot grid in the panel. Light rather than a frame.",
        texture: `radial-gradient(color-mix(in srgb, currentColor 24%, transparent) 1px, transparent 1px)`,
        textureSize: "12px 12px",
        edge: `linear-gradient(90deg, var(--accent), color-mix(in srgb, var(--accent) 52%, var(--surface)))`,
        edgeHeight: 6,
        heroCss: `.hero{background:radial-gradient(125% 92% at 6% -22%, color-mix(in srgb, var(--accent) 11%, var(--surface)) 0%, var(--surface) 64%)}`,
      },
      {
        id: "wash",
        label: "Wash",
        note: "No corner. The tint is an even wash from the header down, so the hero reads flat and calm, and the dot grid opens to a wider pitch with the monogram centred in the panel.",
        texture: `radial-gradient(color-mix(in srgb, currentColor 22%, transparent) 1.5px, transparent 1.5px)`,
        textureSize: "21px 21px",
        edge: `linear-gradient(90deg, color-mix(in srgb, var(--accent) 55%, var(--surface)), var(--accent) 62%, color-mix(in srgb, var(--accent) 55%, var(--surface)))`,
        edgeHeight: 4,
        /* Anchored in pixels, not in a percentage of the hero. The hero is a
           full screen box on a phone, so a wash to 62 percent of it put 480px of
           flat tint above a four fact business's name and read as a void with a
           button under it. Anchored, the wash is a band under the header at
           every content length, which is what it was meant to be. */
        heroCss: `.hero{background:linear-gradient(180deg, color-mix(in srgb, var(--accent) 9%, var(--surface)) 0px, var(--surface) 290px)}
.hero .visual-mark{right:auto;left:50%;transform:translateX(-50%);top:-20px;opacity:.13}`,
      },
      {
        id: "stroke",
        label: "Stroke",
        note: "No tint on the page at all. The accent is spent in one place instead: a rounded stroke under the headline and a soft ring around the photo panel, which is this theme's own vocabulary used at full strength rather than spread thin.",
        texture: `radial-gradient(color-mix(in srgb, currentColor 20%, transparent) 1px, transparent 1px)`,
        textureSize: "9px 9px",
        /* Full width, no hard stop. A bar of accent across a third of the
           screen reads as a progress indicator, which is the wrong object
           entirely: it was drawn that way first and looked at, and that is what
           it looked like. */
        edge: `linear-gradient(90deg, var(--line), color-mix(in srgb, var(--accent) 45%, var(--line)), var(--line))`,
        edgeHeight: 4,
        heroCss: `.hero{background:var(--surface)}
.hero h1{position:relative;padding-bottom:26px}
.hero h1::after{content:"";position:absolute;left:0;bottom:4px;width:78px;height:7px;border-radius:999px;background:var(--accent)}
.hero .visual{box-shadow:0 0 0 7px color-mix(in srgb, var(--accent) 13%, var(--surface)), var(--sh-plate)}
.hero .visual-mark{right:auto;left:50%;transform:translateX(-50%);top:auto;bottom:-38px;opacity:.15}`,
      },
    ],
  },

  heritage: {
    defaultId: "double",
    options: [
      {
        id: "double",
        label: "Double keyline",
        note: "The monogram in a double ruled ring over a centred headline, and a fine crosshatch engraving in the panel.",
        texture: `repeating-linear-gradient(45deg, color-mix(in srgb, currentColor 14%, transparent) 0 1px, transparent 1px 8px), repeating-linear-gradient(-45deg, color-mix(in srgb, currentColor 14%, transparent) 0 1px, transparent 1px 8px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--accent) 0 2px, var(--surface) 2px 5px, var(--accent) 5px 100%)`,
        edgeHeight: 9,
        heroCss: ``,
      },
      {
        id: "laurel",
        label: "Solid plate",
        note: "The crest is struck rather than ruled: the monogram reverses out of a solid plate with a corner tick either side of it, and the engraving in the panel tightens to a close weave.",
        texture: `repeating-linear-gradient(45deg, color-mix(in srgb, currentColor 13%, transparent) 0 1px, transparent 1px 5px), repeating-linear-gradient(-45deg, color-mix(in srgb, currentColor 9%, transparent) 0 1px, transparent 1px 5px)`,
        textureSize: "auto",
        edge: `repeating-linear-gradient(90deg, var(--accent) 0 3px, transparent 3px 9px)`,
        edgeHeight: 7,
        heroCss: `.hero .hero-edge{background-image:repeating-linear-gradient(90deg, var(--accent-ink) 0 3px, transparent 3px 9px)}
.hero .hm-mark{background:var(--accent-ink);color:var(--accent);box-shadow:none}
.heromark{position:relative}
.heromark::before,.heromark::after{content:"";position:absolute;top:4px;width:22px;height:22px;opacity:.65}
.heromark::before{left:calc(50% - 52px);border-left:1px solid currentColor;border-top:1px solid currentColor}
.heromark::after{right:calc(50% - 52px);border-right:1px solid currentColor;border-top:1px solid currentColor}`,
      },
      {
        id: "ribbon",
        label: "Ribbon",
        note: "The crest is set wide rather than square: the monogram runs as a ruled ribbon across the top of the hero, with a double hairline closing the panel top and bottom. The engraving in the photo slot runs one way only, like a banknote.",
        texture: `repeating-linear-gradient(-45deg, color-mix(in srgb, currentColor 15%, transparent) 0 1px, transparent 1px 6px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--accent) 0 1px, transparent 1px 3px, var(--accent) 3px 4px)`,
        edgeHeight: 4,
        heroCss: `.hero .hero-edge{background-image:linear-gradient(180deg, var(--accent-ink) 0 1px, transparent 1px 3px, var(--accent-ink) 3px 4px), linear-gradient(180deg, var(--accent-ink) 0 1px, transparent 1px 3px, var(--accent-ink) 3px 4px);background-size:100% var(--edge-h), 100% var(--edge-h);background-position:top left, bottom left}
.hero .hm-mark{width:auto;height:auto;padding:7px 20px 6px;letter-spacing:.26em;font-size:18px;box-shadow:0 0 0 1px var(--accent-ink), 0 0 0 3px var(--accent), 0 0 0 4px var(--accent-ink)}
.heromark{gap:13px}`,
        closesHero: true,
      },
    ],
  },

  dispatch: {
    defaultId: "perf",
    options: [
      {
        id: "perf",
        label: "Perforation",
        note: "A perforated edge across the top and the measure printed down the side of the panel. The ticket you tear off.",
        texture: `repeating-linear-gradient(90deg, color-mix(in srgb, currentColor 26%, transparent) 0 1px, transparent 1px 13px)`,
        textureSize: "auto",
        edge: `repeating-linear-gradient(90deg, var(--accent) 0 11px, transparent 11px 18px)`,
        edgeHeight: 7,
        heroCss: ``,
      },
      {
        id: "stub",
        label: "Stub",
        note: "The perforation moves off the top, which goes to a solid bar, and becomes the tear line down the left of the notice itself. The panel fills with form rules rather than a measure.",
        texture: `repeating-linear-gradient(0deg, color-mix(in srgb, currentColor 22%, transparent) 0 1px, transparent 1px 10px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--accent) 0 100%)`,
        edgeHeight: 8,
        heroCss: `.hero.card .hero-copy{padding-left:32px}
.hero.card .hero-copy::before{content:"";position:absolute;left:12px;top:12px;bottom:12px;border-left:2px dashed color-mix(in srgb, var(--ink) 42%, var(--surface))}
.hero.card .proofstrip{margin-left:-32px;padding-left:32px}
.hero .visual-mark{font-size:74px;top:-8px;right:12px}`,
      },
      {
        id: "docket",
        label: "Docket",
        note: "The perforation goes fine and dense, and the notice gains a solid accent header strip across the top of the card, the way a work order is headed. The panel fills with a close measure.",
        texture: `repeating-linear-gradient(90deg, color-mix(in srgb, currentColor 24%, transparent) 0 1px, transparent 1px 7px)`,
        textureSize: "auto",
        edge: `repeating-linear-gradient(90deg, var(--accent) 0 3px, transparent 3px 7px)`,
        edgeHeight: 5,
        /* The header strip is painted as a background on the card rather than
           drawn as a block with negative margins. Negative margins have to
           match the card's padding, and the card's padding changes at 760, so
           the strip fell 16px short of the border on a desktop. A background
           fills the padding box at every width with nothing to keep in sync. */
        heroCss: `.hero.card .hero-copy{background-image:linear-gradient(var(--accent),var(--accent));background-repeat:no-repeat;background-size:100% 11px;background-position:top left;padding-top:36px}
.hero .visual-mark{font-size:70px;top:-6px;right:10px}`,
      },
    ],
  },

  /* Issue #196. The three direction heroes sit on `ink`, so every edge here
     is drawn in the accent or in `surface` on `ink`, and every panel texture
     reads in `currentColor` like the rest. */
  marquee: {
    defaultId: "scallop",
    options: [
      {
        id: "scallop",
        label: "Scalloped edge",
        note: "The hero closes on a row of scallops cut out of the next band, the edge of a shop awning, and the badge sits top left of the photo. The panel fills with a bold diagonal stripe.",
        texture: `repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 22%, transparent) 0 6px, transparent 6px 18px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--accent) 0 100%)`,
        edgeHeight: 6,
        heroCss: `.hero.promise::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:30px;background:radial-gradient(circle at 18px -6px, transparent 20px, var(--surface-alt) 21px) repeat-x;background-size:36px 30px;pointer-events:none}
.hero.promise{padding-bottom:calc(var(--band-y) + 30px)}`,
        closesHero: true,
      },
      {
        id: "stripe",
        label: "Awning stripe",
        note: "A wide accent and ink stripe across the top of the hero instead of the scallop, the awning itself, with the badge at the bottom left of the photo and a tighter stripe in the panel.",
        texture: `repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 26%, transparent) 0 3px, transparent 3px 12px)`,
        textureSize: "auto",
        edge: `repeating-linear-gradient(90deg, var(--accent) 0 28px, color-mix(in srgb, var(--surface) 18%, var(--ink)) 28px 56px)`,
        edgeHeight: 12,
        heroCss: `.hero.promise .stamp{top:auto;bottom:22px;left:-18px;transform:rotate(8deg)}
.hero .visual-mark{right:auto;left:-10px;top:-20px}`,
      },
      {
        id: "burst",
        label: "Burst",
        note: "No stripe and no scallop: the accent is spent on one starburst behind the badge, which moves to the top right of the photo, and the panel fills with a dot screen.",
        texture: `radial-gradient(color-mix(in srgb, currentColor 26%, transparent) 1.5px, transparent 1.5px)`,
        textureSize: "14px 14px",
        edge: `linear-gradient(180deg, color-mix(in srgb, var(--surface) 22%, var(--ink)) 0 1px, transparent 1px 100%)`,
        edgeHeight: 2,
        heroCss: `.hero.promise .stamp{left:auto;right:-14px;top:-26px;transform:rotate(10deg);box-shadow:0 0 0 10px color-mix(in srgb, var(--accent) 34%, transparent), 0 0 0 20px color-mix(in srgb, var(--accent) 14%, transparent)}
.hero .visual-mark{top:auto;bottom:-30px;right:10px}`,
      },
    ],
  },
  manor: {
    defaultId: "lintel",
    options: [
      {
        id: "lintel",
        label: "Lintel",
        note: "One accent hairline across the top of the hero, the lintel over the door, and a fine linen weave in the panel. The copy panel keeps a plain edge against the photo.",
        texture: `repeating-linear-gradient(0deg, color-mix(in srgb, currentColor 14%, transparent) 0 1px, transparent 1px 6px), repeating-linear-gradient(90deg, color-mix(in srgb, currentColor 10%, transparent) 0 1px, transparent 1px 6px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--accent) 0 2px, transparent 2px 100%)`,
        edgeHeight: 3,
        heroCss: ``,
      },
      {
        id: "ledger",
        label: "Ruled margin",
        note: "The lintel becomes a margin rule down the inside of the copy panel, so the headline hangs off a line the way an estimate is ruled, and the panel goes to laid lines.",
        texture: `repeating-linear-gradient(180deg, color-mix(in srgb, currentColor 16%, transparent) 0 1px, transparent 1px 10px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--line) 0 1px, transparent 1px 100%)`,
        edgeHeight: 1,
        heroCss: `.hero.bleed .hero-copy{padding-left:26px;border-left:1px solid color-mix(in srgb, var(--surface) 38%, var(--ink))}
.hero .visual-mark{font-size:120px;top:-12px;right:4px;opacity:.14}`,
      },
      {
        id: "porch",
        label: "Porch rail",
        note: "A double hairline, accent over line, closes the hero top and bottom like a porch rail, and the panel takes a square lattice.",
        texture: `repeating-linear-gradient(45deg, color-mix(in srgb, currentColor 13%, transparent) 0 1px, transparent 1px 9px), repeating-linear-gradient(-45deg, color-mix(in srgb, currentColor 13%, transparent) 0 1px, transparent 1px 9px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--accent) 0 1px, transparent 1px 4px, color-mix(in srgb, var(--surface) 40%, var(--ink)) 4px 5px)`,
        edgeHeight: 5,
        heroCss: `.hero-edge{background-image:var(--edge), var(--edge);background-size:100% var(--edge-h), 100% var(--edge-h);background-position:top left, bottom left}
.hero.bleed{padding-bottom:calc(var(--band-y) + var(--edge-h))}`,
        closesHero: true,
      },
    ],
  },
  bulletin: {
    defaultId: "siren",
    options: [
      {
        id: "siren",
        label: "Siren band",
        note: "A solid accent band across the top of the hero, the stripe on a service truck, and a close vertical measure in the panel. The coupon sits square.",
        texture: `repeating-linear-gradient(90deg, color-mix(in srgb, currentColor 26%, transparent) 0 2px, transparent 2px 11px)`,
        textureSize: "auto",
        edge: `linear-gradient(180deg, var(--accent) 0 100%)`,
        edgeHeight: 8,
        heroCss: ``,
      },
      {
        id: "flag",
        label: "Flag",
        note: "The band shortens to a flag of accent on the left and a hairline for the rest, and the coupon tilts a degree or two, pinned like a flyer, over a dot screen panel.",
        texture: `radial-gradient(color-mix(in srgb, currentColor 24%, transparent) 1.2px, transparent 1.2px)`,
        textureSize: "11px 11px",
        edge: `linear-gradient(90deg, var(--accent) 0 160px, color-mix(in srgb, var(--surface) 24%, var(--ink)) 160px 100%)`,
        edgeHeight: 6,
        heroCss: `.hero.offer .coupon{transform:rotate(-1.5deg)}
.hero .visual-mark{right:auto;left:-8px;top:-18px}`,
      },
      {
        id: "notch",
        label: "Notched",
        note: "No band: the accent goes to a row of notches along the top of the hero, the perforation of a tear-off coupon, and the panel fills with a diagonal hatch.",
        texture: `repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 24%, transparent) 0 2px, transparent 2px 12px)`,
        textureSize: "auto",
        edge: `repeating-linear-gradient(90deg, var(--accent) 0 14px, transparent 14px 22px)`,
        edgeHeight: 7,
        heroCss: `.hero.offer .coupon{border-style:dashed}
.hero .visual-mark{top:auto;bottom:-28px;right:12px}`,
      },
    ],
  },
};

/* -------------------------------------------------------------------------- */
/* Axis 3: rhythm                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Where the scroll's one dark band falls, and which bands are tinted.
 *
 * `docs/05-design-system.md` section 4.1 established that one band per page
 * flips onto `ink`, because alternating two surfaces one and a half stops apart
 * gave a nine section page two changes of value in eighteen thousand pixels.
 * The rule stands; what varies is *where*. Two tenants on the same theme and
 * the same pack get their dark band in a different place in the scroll and
 * their tinted bands on the opposite phase, which is the difference between two
 * scrolls that feel the same and two that do not.
 *
 * `phase` is the band index parity that takes `surfaceAlt`. Alternation holds
 * under either parity, so the rhythm rule that no two adjacent bands share a
 * background is preserved by construction. A page with fewer than four bands
 * still stays flat, per the same section: one dark band on a thin page reads as
 * a stripe rather than as pacing, and the thin page is the median prospect.
 */
export interface RhythmOption {
  id: string;
  label: string;
  note: string;
  /**
   * Which band takes the flip onto `ink`.
   * `preferred` walks reviews, process, proof, team, which is the original rule.
   * `opening` takes the first band after the hero. `closing` takes the last
   * band before the call to action.
   */
  anchor: "preferred" | "opening" | "closing";
  /** Which parity of band index is tinted. */
  phase: 0 | 1;
}

export const RHYTHMS: OptionSet<RhythmOption> = {
  defaultId: "reviews-led",
  options: [
    {
      id: "reviews-led",
      label: "Reviews led",
      note: "The dark band lands on the reviews, two thirds down, where a prospect stops. Tint on the odd bands.",
      anchor: "preferred",
      phase: 1,
    },
    {
      id: "open-anchor",
      label: "Open dark",
      note: "The dark band is the first thing under the hero, so the scroll starts with a change of value instead of earning one. Tint on the even bands, which puts the first tint immediately after it.",
      anchor: "opening",
      phase: 0,
    },
    {
      id: "close-anchor",
      label: "Close dark",
      note: "The dark band is the last one before the call to action, so the page darkens into its close. Tint on the even bands.",
      anchor: "closing",
      phase: 0,
    },
  ],
};

/* -------------------------------------------------------------------------- */
/* Records and resolution                                                      */
/* -------------------------------------------------------------------------- */

/**
 * What gets stored on the site row at publish and read back on every
 * regeneration. Ids only, because an id is the whole of what INV-18 permits a
 * derivation to hand over, and because ids survive a set changing underneath
 * them. Strings rather than unions on purpose: this record comes back from a
 * database in Phase 2 and may name an option that has since been retired.
 */
export interface PresentationRecord {
  theme: ThemeId;
  accent: string;
  motif: string;
  rhythm: string;
}

/** The record with every id looked up. This is what the renderer consumes. */
export interface Presentation {
  theme: Theme;
  accent: AccentOption;
  motif: MotifOption;
  rhythm: RhythmOption;
  /** The ids actually in force, after any unknown id fell back. */
  ids: PresentationRecord;
}

function pick<T extends { id: string }>(set: OptionSet<T>, id: string | undefined): T {
  const found = set.options.find((o) => o.id === id);
  if (found) return found;
  const fallback = set.options.find((o) => o.id === set.defaultId);
  /* The default id is asserted to exist in the set by the design suite, so this
     throw is unreachable in a shipped build. It is here rather than a `!`
     because a silently undefined option would render a page with no accent. */
  if (!fallback) throw new Error(`Option set has no default "${set.defaultId}"`);
  return fallback;
}

/**
 * Resolve a stored record into the options the renderer draws with.
 *
 * INV-20: an unknown option id falls back to the theme's default rather than
 * throwing or picking something new, so retiring an option needs no migration
 * and a customer whose pinned option we removed gets the theme as designed
 * rather than a broken page or a surprise restyle.
 */
export function resolvePresentation(
  themeId: ThemeId,
  record?: Partial<PresentationRecord>,
): Presentation {
  const t = getTheme(themeId);
  const accent = pick(ACCENTS[themeId], record?.accent);
  const motif = pick(MOTIFS[themeId], record?.motif);
  const rhythm = pick(RHYTHMS, record?.rhythm);
  return {
    theme: t,
    accent,
    motif,
    rhythm,
    ids: { theme: themeId, accent: accent.id, motif: motif.id, rhythm: rhythm.id },
  };
}

/** The presentation a theme renders with when nothing has been derived or pinned. */
export function defaultPresentation(themeId: ThemeId): Presentation {
  return resolvePresentation(themeId);
}

/**
 * The accent ids derivation may draw from for a theme and a pack: the options
 * whose `packs` admit the pack, in set order. Without a pack, every option.
 * The theme's own default is never filtered out, and a filter that would leave
 * fewer than two options is not applied, so every pack keeps a choice and a
 * theme rendered outside its pack's allowlist still renders. docs/05 8.1.1.
 */
export function accentIdsFor(themeId: ThemeId, pack?: PackId): string[] {
  const set = ACCENTS[themeId];
  const all = set.options.map((o) => o.id);
  if (!pack) return all;
  const fit = set.options.filter((o) => o.id === set.defaultId || !o.packs || o.packs.includes(pack)).map((o) => o.id);
  return fit.length >= 2 ? fit : all;
}

/** Every option id on an axis for a theme, in set order. Used by the tests. */
export function optionsFor(axis: AxisId, themeId: ThemeId): string[] {
  if (axis === "accent") return ACCENTS[themeId].options.map((o) => o.id);
  if (axis === "motif") return MOTIFS[themeId].options.map((o) => o.id);
  return RHYTHMS.options.map((o) => o.id);
}

/** Every presentation a theme can render. Small by design: 3 x 3 x 3. */
export function allPresentations(themeId: ThemeId): Presentation[] {
  const out: Presentation[] = [];
  for (const accent of optionsFor("accent", themeId)) {
    for (const motif of optionsFor("motif", themeId)) {
      for (const rhythm of optionsFor("rhythm", themeId)) {
        out.push(resolvePresentation(themeId, { theme: themeId, accent, motif, rhythm }));
      }
    }
  }
  return out;
}

/** Every presentation the system can render, across every theme. */
export function everyPresentation(): Presentation[] {
  return THEME_IDS.flatMap((id) => allPresentations(id));
}

/**
 * The theme's colour roles with the accent alternate applied.
 *
 * This is the only place a presentation touches a theme's tokens, and the two
 * keys it may touch are fixed by `VariableColorKey`. There is no path from an
 * option to a font, a space step, a radius or a layout variant, which is INV-19
 * expressed as code rather than as a rule people remember.
 */
export function presentationColor(p: Presentation): Theme["color"] {
  return { ...p.theme.color, ...p.accent.color };
}
