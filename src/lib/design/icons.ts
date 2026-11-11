import type { PackId } from "@/lib/industry/packs";

/**
 * The trade icon set. docs/05-design-system.md section 5.4.
 *
 * A fixed set of line drawings, drawn by hand on a 24 unit grid for this
 * product, and a lookup table per industry pack that picks one from the words
 * of a confirmed service name. The model never picks an icon: it never sees
 * this file, the set is closed, and the pick is a regular expression over text
 * that is already on the page. Nothing here is fetched: every icon is inline
 * SVG, so the tenant CSP (`img-src 'self'`, `script-src 'none'`) and INV-30's
 * no third-party load rule hold without an exception.
 *
 * Every icon is decoration beside a text label that says the same thing, so
 * the markup is `aria-hidden` and `focusable="false"`. It is drawn in
 * `currentColor`, which the stylesheet sets to `accent` on the page surfaces
 * and to `surface` on an inverted band: both pairs are already held to AA by
 * `checkPresentation`, above the 3:1 that WCAG 1.4.11 asks of a graphic.
 */

export const ICON_IDS = [
  "roof",
  "gutter",
  "siding",
  "window",
  "hammer",
  "brush",
  "leaf",
  "house",
  "bolt",
  "faucet",
  "drain",
  "drop",
  "flame",
  "snow",
  "key",
  "garage",
  "truck",
  "wrench",
  "car",
  "tire",
  "boat",
  "sofa",
  "tile",
  "tag",
  "document",
  "scale",
  "calculator",
  "tooth",
  "eye",
  "cross",
] as const;
export type IconId = (typeof ICON_IDS)[number];

/**
 * The drawings. Stroke only, round caps and joins, 1.75 units, so an icon
 * scales from a 26px list mark to a 150px mark cut into the hero plate and
 * keeps its weight in proportion. Each is a handful of strokes a person could
 * redraw from memory, which is the test for whether it reads at 26px.
 */
const PATHS: Record<IconId, string> = {
  roof: "M2.5 12.5 12 4.5l9.5 8 M5 10.6V20h14v-9.4 M8 16h8 M9.5 12.8h5 M10 20v-3h4v3",
  gutter: "M2.5 5.5h15.5l-1.4 3.2H3.9z M15 8.7V19.5h4.5 M7 12v1.6 M10.5 13.5v1.6 M7 17v1.2",
  siding: "M4 4h16v16H4z M4 8h16 M4 12h16 M4 16h16 M9 4v4 M15 8v4 M9 12v4 M15 16v4",
  window: "M5 3.5h14v17H5z M12 3.5v17 M5 12h14 M3.5 20.5h17",
  hammer: "M13.5 3.5l6.5 6.5-2.7 2.7-6.5-6.5z M12 7.8l-8 8a2.1 2.1 0 0 0 3 3l8-8",
  brush: "M17.5 3.5l3 3-8.5 8.5-3-3z M9 11.5l-2.8 2.8c-1.6 1.6-.9 3.9-3.2 5.2 2.8 1.2 5.3.4 6.8-1.1l2.2-2.4",
  leaf: "M5 19C5 10.5 10.8 4.5 20 4.5 20 13.5 14 19 5 19z M5 19l8.5-8.5 M9.5 14.5h4 M12 12V8.5",
  house: "M3 11.2 12 4l9 7.2 M5.5 9.3V20h13V9.3 M10 20v-5.5h4V20",
  bolt: "M13.5 2.5 5 13.5h6.2L10 21.5l9-12.2h-6.4z",
  faucet: "M3.5 9.5h9a3.5 3.5 0 0 1 3.5 3.5v1.5 M3.5 7v5.5 M8.5 9.5V6 M6 6h5 M16 17.5v.5 M16 20.5v.5",
  drain: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 1 0 0-17z M8 9.5h8 M7 12.5h10 M8.5 15.5h7",
  drop: "M12 3s6.5 6.9 6.5 11.3a6.5 6.5 0 0 1-13 0C5.5 9.9 12 3 12 3z M9 14.5a3 3 0 0 0 3 3",
  flame: "M12 2.8c1.2 3.6 5.3 5.6 5.3 10.4a5.3 5.3 0 0 1-10.6 0c0-2.6 1.4-4.2 2.6-5.3.3 1.9 1.3 3 2.6 3.2.6-2.8-.6-5.4.1-8.3z",
  snow: "M12 2.5v19 M3.8 7.2l16.4 9.6 M3.8 16.8l16.4-9.6 M9.8 4.3 12 6.2l2.2-1.9 M9.8 19.7 12 17.8l2.2 1.9",
  key: "M8 11.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9z M11.3 13 20 4.3 M16.8 7.5l2.2 2.2 M14.6 9.7l1.7 1.7",
  garage: "M2.5 10 12 3.8l9.5 6.2V20.5h-19z M6 12h12v8.5H6z M6 15h12 M6 18h12",
  truck: "M2.5 6.5h11v10h-11z M13.5 9.5h4.2l3.3 3.6v3.4h-7.5z M6.5 16.5a2 2 0 1 0 0 4 2 2 0 1 0 0-4z M17 16.5a2 2 0 1 0 0 4 2 2 0 1 0 0-4z",
  wrench: "M14.8 3.6a4.8 4.8 0 0 0-4.6 6.4l-6.6 6.6a2.2 2.2 0 0 0 3.1 3.1l6.6-6.6a4.8 4.8 0 0 0 6.4-4.6l-2.9 2.9-2.9-.8-.8-2.9z",
  car: "M3 16.5v-4.2l2.4-5.1h13.2l2.4 5.1v4.2z M3 16.5v2.5h3v-2.5 M18 16.5v2.5h3v-2.5 M3 12.3h18 M7 14.4h1 M16 14.4h1",
  tire: "M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 1 0 0-19z M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7z M12 2.5v6 M12 15.5v6 M2.5 12h6 M15.5 12h6",
  boat: "M2.5 15h19l-3.2 5H5.7z M12 3v12 M12 4l6.5 9H12 M2.5 21.5c1.5 0 1.5-.8 3-.8s1.5.8 3 .8",
  sofa: "M4.5 10.5V8a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v2.5 M2.5 12.5a2 2 0 0 1 4 0V15h11v-2.5a2 2 0 0 1 4 0V18h-19z M5 18v2 M19 18v2",
  tile: "M3.5 3.5h17v17h-17z M3.5 9.2h17 M3.5 14.8h17 M9.2 3.5v5.7 M14.8 9.2v5.6 M9.2 14.8v5.7",
  tag: "M3.5 3.5h8.2l9 9-8.2 8.2-9-9z M7.8 6.6a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 1 0 0-2.4z",
  document: "M6 2.5h8.5L19 7v14.5H6z M14.5 2.5V7H19 M9 12h7 M9 15h7 M9 18h4.5",
  scale: "M12 3.5v16 M7 20.5h10 M4.5 7h15 M4.5 7 2 12.5a2.5 2.5 0 0 0 5 0z M19.5 7 17 12.5a2.5 2.5 0 0 0 5 0z",
  calculator: "M5.5 2.5h13v19h-13z M8.5 5.5h7v3.5h-7z M8.5 13h.5 M12 13h.5 M15.5 13h.5 M8.5 17h.5 M12 17h.5 M15.5 17h.5",
  tooth: "M8 3.2C5 3.2 3.6 5.6 4 8.5c.4 2.6 1.6 4 2 7 .4 2.6 1 5.3 2.4 5.3 1.4 0 1.4-2.8 2-4.8.4-1.4.9-2.2 1.6-2.2s1.2.8 1.6 2.2c.6 2 .6 4.8 2 4.8 1.4 0 2-2.7 2.4-5.3.4-3 1.6-4.4 2-7 .4-2.9-1-5.3-4-5.3-2 0-2.8.9-4 .9s-2-.9-4-.9z",
  eye: "M2 12s3.6-6.8 10-6.8S22 12 22 12s-3.6 6.8-10 6.8S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6z",
  cross: "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z",
};

/** One icon as inline SVG. Decoration only: a text label beside it always says the same thing. */
export function iconSvg(id: IconId, className = "ico"): string {
  return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${PATHS[id]}"/></svg>`;
}

/**
 * The lookup tables. Per pack, because the same word means a different job in
 * a different trade, and because a pack's set is the set its buyers expect to
 * see: a dental practice never draws a wrench. Whole words, in the forms a
 * service name uses, first match wins; `fallback` is the pack's own mark when
 * no word matches. The trade noun beside a match is what the hero's type plate
 * sets large; it is a category of the confirmed service, never a claim about
 * scope, and a service with no noun sets its own confirmed name instead.
 */
interface Rule {
  words: RegExp;
  icon: IconId;
  /** The trade, as a sign painter would letter it on the truck. */
  noun?: string;
}

const ROOF: Rule = { words: /\b(?:roof(?:s|ing|er|ers)?|re-?roof(?:ing)?|shingles?|tear-?off)\b/, icon: "roof", noun: "Roofing" };
const GUTTER: Rule = { words: /\b(?:gutters?|downspouts?|fascia|soffits?)\b/, icon: "gutter", noun: "Gutters" };
const SIDING: Rule = { words: /\bsiding\b/, icon: "siding", noun: "Siding" };
const WINDOW: Rule = { words: /\b(?:windows?|doors?|glass|glazing)\b/, icon: "window", noun: "Windows" };
const HEAT: Rule = { words: /\b(?:hvac|heating|furnaces?|boilers?|heat|water heaters?)\b/, icon: "flame", noun: "Heating" };
const COOL: Rule = { words: /\b(?:cooling|air conditioning|ac|a\/c|heat pumps?)\b/, icon: "snow", noun: "Cooling" };
const PAINT: Rule = { words: /\b(?:paint(?:ing|er|ers)?|stain(?:ing)?)\b/, icon: "brush", noun: "Painting" };
const LAWN: Rule = { words: /\b(?:lawn|landscap(?:e|ing)|yard|tree|trees|snow removal)\b/, icon: "leaf", noun: "Landscaping" };
const BUILD: Rule = { words: /\b(?:concrete|masonry|brick|decks?|remodel(?:ing)?|carpentry|framing|drywall|basements?|waterproofing|kitchens?|bath(?:room)?s?)\b/, icon: "hammer" };
const ELECTRIC: Rule = { words: /\b(?:electric(?:al|ian|ians)?|wiring|panels?|outlets?|generators?|lighting)\b/, icon: "bolt", noun: "Electrical" };
const PLUMB: Rule = { words: /\b(?:plumb(?:er|ers|ing)?|pipes?|leaks?|faucets?|toilets?|fixtures?)\b/, icon: "faucet", noun: "Plumbing" };
const DRAIN: Rule = { words: /\b(?:drains?|sewers?|septic|clogs?|rooter)\b/, icon: "drain", noun: "Drains" };
const WATER: Rule = { words: /\b(?:water damage|flood(?:ing)?|restoration|mold|sump pumps?)\b/, icon: "drop", noun: "Water damage" };
const LOCK: Rule = { words: /\b(?:locks?|locksmith(?:s|ing)?|keys?|rekey(?:ing)?|lockouts?)\b/, icon: "key", noun: "Locksmith" };
const GARAGE: Rule = { words: /\bgarage doors?\b/, icon: "garage", noun: "Garage doors" };
const BOAT: Rule = { words: /\b(?:boats?|marine|outboards?|inboards?|hulls?|pontoons?|docks?)\b/, icon: "boat", noun: "Marine" };
const TIRE: Rule = { words: /\b(?:tires?|tyres?|wheels?|alignments?)\b/, icon: "tire", noun: "Tires" };
const AUTO: Rule = { words: /\b(?:brakes?|engines?|transmissions?|diagnostics?|oil|repairs?|mechanic(?:al|s)?|auto|collision|body)\b/, icon: "wrench", noun: "Auto repair" };

const TABLES: Record<PackId, { rules: readonly Rule[]; fallback: IconId }> = {
  trades_replacement: {
    rules: [GARAGE, GUTTER, ROOF, SIDING, WINDOW, COOL, HEAT, PAINT, LAWN, BUILD, ELECTRIC, PLUMB],
    fallback: "house",
  },
  trades_emergency: {
    rules: [WATER, GARAGE, DRAIN, ELECTRIC, PLUMB, COOL, HEAT, LOCK, ROOF, { words: /\bappliances?\b/, icon: "wrench", noun: "Appliance repair" }],
    fallback: "truck",
  },
  auto_marine: {
    rules: [BOAT, TIRE, AUTO],
    fallback: "car",
  },
  showroom_retail: {
    rules: [
      BOAT,
      { words: /\b(?:furniture|sofas?|couch(?:es)?|mattress(?:es)?|beds?|chairs?)\b/, icon: "sofa" },
      { words: /\b(?:floor(?:s|ing)?|tiles?|carpets?|rugs?|hardwood|countertops?|stone)\b/, icon: "tile" },
    ],
    fallback: "tag",
  },
  professional_b2b: {
    rules: [
      { words: /\b(?:law|legal|attorneys?|lawyers?|estate planning|wills?|probate|litigation)\b/, icon: "scale" },
      { words: /\b(?:tax(?:es)?|accounting|accountants?|bookkeeping|payroll|cpa|audits?)\b/, icon: "calculator" },
    ],
    fallback: "document",
  },
  medical_dental: {
    rules: [
      { words: /\b(?:dent(?:al|ist|ists|istry)|teeth|tooth|orthodont(?:ic|ics|ist)|implants?|crowns?|cleanings?|hygiene)\b/, icon: "tooth" },
      { words: /\b(?:eyes?|vision|optometr(?:y|ist)|glasses|contacts)\b/, icon: "eye" },
    ],
    fallback: "cross",
  },
  apparel_print: {
    rules: [],
    fallback: "tag",
  },
};

function firstRule(pack: PackId, text: string): Rule | undefined {
  const s = text.toLowerCase();
  return TABLES[pack].rules.find((r) => r.words.test(s));
}

/** The icon for a service name in a pack: the first table row whose words it uses, else the pack's own mark. */
export function iconFor(pack: PackId, text: string): IconId {
  return firstRule(pack, text)?.icon ?? TABLES[pack].fallback;
}

/** The pack's own mark, for a surface with no service name to read. */
export function packIcon(pack: PackId): IconId {
  return TABLES[pack].fallback;
}

/**
 * What the hero's type plate sets large, and its icon, read from the confirmed
 * services in order: the first service whose words name a trade gives the
 * trade noun ("Roofing" for "Roof replacement"); failing that, the first
 * service's own confirmed name, as long as it fits a sign (24 characters);
 * failing that, nothing, and the plate sets the town alone.
 */
export function tradeMark(pack: PackId, services: readonly { name: string }[]): { word?: string; icon: IconId } {
  for (const s of services) {
    const rule = firstRule(pack, s.name);
    if (rule?.noun) return { word: rule.noun, icon: rule.icon };
  }
  const first = services[0]?.name.trim();
  const icon = first ? iconFor(pack, first) : packIcon(pack);
  return first && first.length <= 24 ? { word: first, icon } : { icon };
}
