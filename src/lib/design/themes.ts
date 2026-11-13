import type { Density } from "./tokens";

/**
 * The themes. Hand built, contrast tested, version controlled.
 *
 * The model's entire design authority is choosing one of these ids. See
 * docs/05-design-system.md section 1 for why.
 *
 * Themes differ structurally, not only by color. If two themes have the same
 * variants and different hues, one of them should not exist.
 */

export const THEME_IDS = ["ironwood", "harbor", "foundry", "heritage", "dispatch", "marquee", "manor", "bulletin"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export interface Theme {
  id: ThemeId;
  label: string;
  bestFor: string;
  color: {
    surface: string;
    surfaceAlt: string;
    ink: string;
    inkMuted: string;
    accent: string;
    accentInk: string;
    line: string;
    /**
     * Secondary text when a band is flipped onto `ink`. One page in a scroll
     * gets an inverted band so the scroll has pacing, and `accent` fails AA on
     * `ink` in every theme (1.67 to 3.00 measured), so the inverted band uses
     * `surface` for marks and this for prose. Tested against `ink` in
     * themes.test.ts.
     */
    inverse: string;
  };
  font: {
    /**
     * One family per theme, or null for system only. Self-hosted from
     * src/lib/design/fonts and served from the page's own origin (INV-30): the
     * family, weights and axes here are exactly what that directory carries,
     * and fonts/manifest.test.ts fails if the two disagree.
     */
    webfont: { family: string; weights: readonly number[]; axes?: "opsz" | "wght" } | null;
    /**
     * CSS stacks. A stack that starts with the webfont names the theme's
     * metric-matched fallback families next (`<theme id> fallback <local>`,
     * declared by fonts/faces.ts fallbackFaceCss), so the swap moves little,
     * and then the plain system stack for a browser without the local face.
     */
    heading: string;
    body: string;
    headingWeight: number;
    headingTransform: "none" | "uppercase";
  };
  shape: {
    radius: number;
    borderWidth: number;
    /**
     * How a section marks its start. `accent-bar` draws a rule above the
     * heading, `double` doubles the structural borders, `tag` turns the eyebrow
     * into a filled label, `index` numbers the bands from a CSS counter. One
     * device per theme.
     */
    rule: "none" | "accent-bar" | "double" | "tag" | "index";
    /**
     * The theme's one ownable graphic move, and the thing a viewer should be
     * able to describe from memory. It sets the texture that fills every empty
     * photo slot, the edge that opens the hero, and the treatment on a banded
     * section, so the same move appears three times on one scroll.
     */
    signature: "stencil" | "keyline" | "lift" | "crest" | "ticket" | "badge" | "roofline" | "coupon";
    /**
     * How a surface reads as raised. Five themes do not share one shadow.
     * `cut` notches corners and carries weight in borders, `engrave` is a
     * hairline with an inner highlight, `lift` is a layered soft shadow,
     * `frame` is a double keyline ring, `step` is a hard offset that presses in.
     */
    depth: "cut" | "engrave" | "lift" | "frame" | "step" | "drop" | "flat" | "slab";
  };
  layout: {
    density: Density;
    /** `rail` inverts the whole header onto ink. */
    header: "bar" | "stacked" | "split" | "rail";
    /**
     * `card` frames the hero copy and demotes the image slot to a strip. The
     * three direction heroes (issue #196) sit on `ink`: `promise` folds the
     * page's trust bar into the copy as a promise row beside a tall photo,
     * `bleed` runs the photo to the edge beside a solid copy panel, `offer`
     * holds the serve-time offer coupon over the photo.
     */
    hero: "split" | "stacked" | "panel" | "card" | "promise" | "bleed" | "offer";
    list: "cards" | "rules" | "ticks" | "numbered" | "table";
    eyebrows: boolean;
    /** Hero sits on the accent color rather than the page surface. */
    heroInverted: boolean;
    /**
     * How the business name is set. It is a mark, not a text node: the header
     * lockup is the first thing on the first phone viewport and it decides
     * whether the page reads as a directory entry or as a business.
     */
    brand: "stamp" | "rule" | "plate" | "crest" | "tab" | "disc" | "gable" | "split";
    /** Hero alignment. A centered hero is a structural difference, not a style. */
    align: "left" | "center";
  };
}

const SANS = `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;

export const THEMES: Record<ThemeId, Theme> = {
  ironwood: {
    id: "ironwood",
    label: "Ironwood",
    bestFor: "Trades, roofing, concrete, auto and marine",
    color: {
      surface: "#12130F",
      surfaceAlt: "#1C1E19",
      ink: "#F5F3EE",
      inkMuted: "#B9B7AE",
      accent: "#E8643C",
      accentInk: "#1A0B05",
      line: "#33352D",
      inverse: "#4E5048",
    },
    font: {
      webfont: { family: "Archivo", weights: [600, 800] },
      heading: `Archivo, "ironwood fallback arial", "ironwood fallback roboto", ${SANS}`,
      body: SANS,
      headingWeight: 800,
      headingTransform: "uppercase",
    },
    shape: { radius: 0, borderWidth: 3, rule: "accent-bar", signature: "stencil", depth: "cut" },
    layout: {
      density: "normal",
      header: "bar",
      hero: "stacked",
      list: "numbered",
      eyebrows: true,
      heroInverted: false,
      brand: "stamp",
      align: "left",
    },
  },

  harbor: {
    id: "harbor",
    label: "Harbor",
    bestFor: "Professional services, B2B and clinics",
    color: {
      surface: "#FBF8F3",
      surfaceAlt: "#F2ECE2",
      ink: "#15243A",
      inkMuted: "#4D5D73",
      accent: "#1B4E82",
      accentInk: "#FFFFFF",
      line: "#DDD3C4",
      inverse: "#A8B7CA",
    },
    font: {
      webfont: { family: "Source Serif 4", weights: [400, 600], axes: "opsz" },
      heading: `"Source Serif 4", "harbor fallback times", Georgia, serif`,
      body: SANS,
      headingWeight: 600,
      headingTransform: "none",
    },
    shape: { radius: 4, borderWidth: 1, rule: "index", signature: "keyline", depth: "engrave" },
    layout: {
      density: "open",
      header: "split",
      hero: "split",
      list: "rules",
      eyebrows: true,
      heroInverted: false,
      brand: "rule",
      align: "left",
    },
  },

  foundry: {
    id: "foundry",
    label: "Foundry",
    bestFor: "The safe default, anything modern",
    color: {
      surface: "#FFFFFF",
      surfaceAlt: "#F4F6F4",
      ink: "#14201B",
      inkMuted: "#576460",
      accent: "#136A4E",
      accentInk: "#FFFFFF",
      line: "#E2E7E4",
      inverse: "#A3B3AC",
    },
    font: {
      /* Body and headings are both Inter, so the family ships as one variable
         file on the wght axis: one request, one preload, one swap. See
         fonts/vendor.mjs for the measurement. */
      webfont: { family: "Inter", weights: [400, 500, 600, 700], axes: "wght" },
      heading: `Inter, "foundry fallback arial", "foundry fallback roboto", ${SANS}`,
      body: `Inter, "foundry fallback arial", "foundry fallback roboto", ${SANS}`,
      headingWeight: 700,
      headingTransform: "none",
    },
    shape: { radius: 14, borderWidth: 1, rule: "none", signature: "lift", depth: "lift" },
    layout: {
      density: "normal",
      header: "bar",
      hero: "split",
      list: "cards",
      eyebrows: false,
      heroInverted: false,
      brand: "plate",
      align: "left",
    },
  },

  heritage: {
    id: "heritage",
    label: "Heritage",
    bestFor: "Long established family businesses",
    color: {
      surface: "#FAF6EE",
      surfaceAlt: "#F0E8D8",
      ink: "#241C16",
      inkMuted: "#5B4E42",
      accent: "#7A2320",
      accentInk: "#FDF8F0",
      line: "#D9CBB2",
      inverse: "#BFAE95",
    },
    font: {
      webfont: { family: "Lora", weights: [500, 700] },
      heading: `Lora, "heritage fallback times", Georgia, serif`,
      body: SANS,
      headingWeight: 700,
      headingTransform: "none",
    },
    shape: { radius: 2, borderWidth: 1, rule: "double", signature: "crest", depth: "frame" },
    layout: {
      density: "normal",
      header: "stacked",
      hero: "panel",
      list: "ticks",
      eyebrows: true,
      heroInverted: true,
      brand: "crest",
      align: "center",
    },
  },

  /**
   * Dispatch is the counter, not the brochure.
   *
   * The other four are left aligned statement layouts on an open page: a big
   * heading, a lead paragraph, two buttons, a tall photo panel. They differ by
   * type and color. Dispatch differs by composition. The header is an inverted
   * rail, the hero is a framed notice with its proof line built into the frame,
   * the image slot is a strip rather than a wall, lists are reference tables
   * instead of card grids, and the density is tight. It is the theme that reads
   * best when a business has four facts, because nothing on it is sized for
   * material that does not exist.
   */
  dispatch: {
    id: "dispatch",
    label: "Dispatch",
    bestFor: "Emergency and call-out trades, service counters, anywhere hours and response decide it",
    color: {
      surface: "#F4F6F6",
      surfaceAlt: "#E4EAEA",
      ink: "#0F1618",
      inkMuted: "#485557",
      accent: "#08505E",
      accentInk: "#FFFFFF",
      line: "#C6D0D0",
      inverse: "#A2B1B3",
    },
    font: {
      webfont: { family: "IBM Plex Sans Condensed", weights: [600, 700] },
      heading: `"IBM Plex Sans Condensed", "dispatch fallback arial", "dispatch fallback roboto", ${SANS}`,
      body: SANS,
      headingWeight: 700,
      headingTransform: "none",
    },
    shape: { radius: 0, borderWidth: 2, rule: "tag", signature: "ticket", depth: "step" },
    layout: {
      density: "tight",
      header: "rail",
      hero: "card",
      list: "table",
      eyebrows: true,
      heroInverted: false,
      brand: "tab",
      align: "left",
    },
  },

  /**
   * The three directions of issue #196 (the CR #43 demo redesign, Brendan on
   * Nov 11 2026: "keep all three"). Each is a theme like the five before it:
   * hand built tokens, contrast tested, one webfont family already vendored
   * (INV-30), one signature, one depth, one brand mark. What they add is a
   * hero that sits on `ink` and a composition the renderer draws only for
   * them, so the five earlier themes render byte for byte as before.
   *
   * Marquee is direction A, the bold local brand: a navy hero with the trust
   * bar folded in as a promise row beside a tall photo with a rotated badge,
   * sand bands, photo service cards with the price in the footer, a price
   * board drawn from the record, and a scalloped edge.
   */
  marquee: {
    id: "marquee",
    label: "Marquee",
    bestFor: "Breakdown trades with a response promise and prices to post: plumbing, drains, emergency HVAC",
    color: {
      surface: "#FFFFFF",
      surfaceAlt: "#F8EFE2",
      ink: "#0E1B2C",
      inkMuted: "#3E4B5C",
      accent: "#BC4818",
      accentInk: "#FFFFFF",
      line: "#E3D9C8",
      inverse: "#B9C2CE",
    },
    font: {
      webfont: { family: "Archivo", weights: [600, 800] },
      heading: `Archivo, "marquee fallback arial", "marquee fallback roboto", ${SANS}`,
      body: SANS,
      headingWeight: 800,
      headingTransform: "none",
    },
    shape: { radius: 18, borderWidth: 2, rule: "accent-bar", signature: "badge", depth: "drop" },
    layout: {
      density: "normal",
      header: "rail",
      hero: "promise",
      list: "cards",
      eyebrows: true,
      heroInverted: false,
      brand: "disc",
      align: "left",
    },
  },

  /**
   * Manor is direction B, premium and trust led: a full bleed photo of a
   * finished home beside a solid pine copy panel, a thin white trust band
   * under it, serif headings, photo service cards with a price footer, the
   * price table on the dark band, and the estimate form at the close.
   */
  manor: {
    id: "manor",
    label: "Manor",
    bestFor: "Considered replacement trades selling a finished house: roofing, siding, windows",
    color: {
      surface: "#F7F3EA",
      surfaceAlt: "#FFFFFF",
      ink: "#1E2B25",
      inkMuted: "#55615B",
      accent: "#7A5A2B",
      accentInk: "#FFFFFF",
      line: "#E4DCCB",
      inverse: "#B8C1B9",
    },
    font: {
      webfont: { family: "Source Serif 4", weights: [400, 600], axes: "opsz" },
      heading: `"Source Serif 4", "manor fallback times", Georgia, serif`,
      body: SANS,
      headingWeight: 600,
      headingTransform: "none",
    },
    shape: { radius: 2, borderWidth: 1, rule: "none", signature: "roofline", depth: "flat" },
    layout: {
      density: "open",
      header: "bar",
      hero: "bleed",
      list: "cards",
      eyebrows: true,
      heroInverted: false,
      brand: "gable",
      align: "left",
    },
  },

  /**
   * Bulletin is direction C, the offer driven local hero: the response
   * promise as a ribbon above the header, a navy hero with the owner's offer
   * as a dashed coupon over the photo, a stats strip, dashed price cards
   * drawn from the record, a numbered services list beside a photo, and
   * condensed headings.
   */
  bulletin: {
    id: "bulletin",
    label: "Bulletin",
    bestFor: "Seasonal breakdown trades that run a posted offer: heating and cooling, furnace and boiler",
    color: {
      surface: "#FFFFFF",
      surfaceAlt: "#EDF3F9",
      ink: "#0B2545",
      inkMuted: "#34506F",
      accent: "#D02A3A",
      accentInk: "#FFFFFF",
      line: "#CFDCE8",
      inverse: "#AFC3D8",
    },
    font: {
      webfont: { family: "IBM Plex Sans Condensed", weights: [600, 700] },
      heading: `"IBM Plex Sans Condensed", "bulletin fallback arial", "bulletin fallback roboto", ${SANS}`,
      body: SANS,
      headingWeight: 700,
      /* The mockup sets its headings in capitals. The Plex fallback metrics
         (INV-30 B7) are measured once per family, in the case dispatch sets,
         and capitals are not in proportion to lowercase across faces, so
         capitals here would move on the swap. Mixed case until Plex is
         measured in capitals as well; the labels and the tag stay uppercase. */
      headingTransform: "none",
    },
    shape: { radius: 10, borderWidth: 2, rule: "tag", signature: "coupon", depth: "slab" },
    layout: {
      density: "normal",
      header: "bar",
      hero: "offer",
      list: "numbered",
      eyebrows: true,
      heroInverted: false,
      brand: "split",
      align: "left",
    },
  },
};

export function theme(id: ThemeId): Theme {
  return THEMES[id];
}
