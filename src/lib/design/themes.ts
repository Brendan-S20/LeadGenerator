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

export const THEME_IDS = ["ironwood", "harbor", "foundry", "heritage", "dispatch"] as const;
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
  };
  font: {
    /** One family per theme. Google Fonts family name, or null for system only. */
    google: { family: string; weights: string } | null;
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
     * into a filled label. One device per theme.
     */
    rule: "none" | "accent-bar" | "double" | "tag";
  };
  layout: {
    density: Density;
    /** `rail` inverts the whole header onto ink. */
    header: "bar" | "stacked" | "split" | "rail";
    /** `card` frames the hero copy and demotes the image slot to a strip. */
    hero: "split" | "stacked" | "panel" | "card";
    list: "cards" | "rules" | "ticks" | "numbered" | "table";
    eyebrows: boolean;
    /** Hero sits on the accent color rather than the page surface. */
    heroInverted: boolean;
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
    },
    font: {
      google: { family: "Archivo", weights: "wght@600;800" },
      heading: `Archivo, ${SANS}`,
      body: SANS,
      headingWeight: 800,
      headingTransform: "uppercase",
    },
    shape: { radius: 0, borderWidth: 3, rule: "accent-bar" },
    layout: {
      density: "normal",
      header: "bar",
      hero: "stacked",
      list: "numbered",
      eyebrows: true,
      heroInverted: false,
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
    },
    font: {
      google: { family: "Source+Serif+4", weights: "opsz,wght@8..60,400;8..60,600" },
      heading: `"Source Serif 4", Georgia, serif`,
      body: SANS,
      headingWeight: 600,
      headingTransform: "none",
    },
    shape: { radius: 4, borderWidth: 1, rule: "none" },
    layout: {
      density: "open",
      header: "split",
      hero: "split",
      list: "rules",
      eyebrows: true,
      heroInverted: false,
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
    },
    font: {
      google: { family: "Inter", weights: "wght@400;500;700" },
      heading: `Inter, ${SANS}`,
      body: `Inter, ${SANS}`,
      headingWeight: 700,
      headingTransform: "none",
    },
    shape: { radius: 14, borderWidth: 1, rule: "none" },
    layout: {
      density: "normal",
      header: "bar",
      hero: "split",
      list: "cards",
      eyebrows: false,
      heroInverted: false,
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
    },
    font: {
      google: { family: "Lora", weights: "wght@500;700" },
      heading: `Lora, Georgia, serif`,
      body: SANS,
      headingWeight: 700,
      headingTransform: "none",
    },
    shape: { radius: 2, borderWidth: 1, rule: "double" },
    layout: {
      density: "normal",
      header: "stacked",
      hero: "panel",
      list: "ticks",
      eyebrows: true,
      heroInverted: true,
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
    },
    font: {
      google: { family: "IBM+Plex+Sans+Condensed", weights: "wght@600;700" },
      heading: `"IBM Plex Sans Condensed", ${SANS}`,
      body: SANS,
      headingWeight: 700,
      headingTransform: "none",
    },
    shape: { radius: 0, borderWidth: 2, rule: "tag" },
    layout: {
      density: "tight",
      header: "rail",
      hero: "card",
      list: "table",
      eyebrows: true,
      heroInverted: false,
    },
  },
};

export function theme(id: ThemeId): Theme {
  return THEMES[id];
}
