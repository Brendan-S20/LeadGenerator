/**
 * Stock search subjects, per pack. INV-29 placement bounds 2, 3 and 4, docs/03;
 * ADR-0020 decision 2.
 *
 * INV-29 bound 2 says search subjects come from a per-pack allowlist, and no
 * model ever picks the photo, the query or the position (ADR-0007). This is
 * that allowlist. The operator CLI (ADR-0020 decision 3) passes `query` to the
 * stock search verbatim: never concatenated with a town, a trade name or a
 * business name, because a place in the query makes the result read as the
 * business's location, and a business name is data a stock provider has no
 * reason to receive. Generation never searches.
 *
 * Every subject was vetted against INV-29's one test, applied per pack: would a
 * reasonable visitor read this image as showing this business's own work,
 * results, people, customers, premises, vehicles, equipment or location? If
 * plausibly yes, it is rejected. The test is per pack because "a finished
 * result of the trade the site sells" differs by pack: a concrete texture is
 * neutral on a dentist's site and a finished driveway on a concrete
 * contractor's. A subject must pass for every trade in the pack's examples,
 * because approval attests bound 3 for all of them (ADR-0020 decision 3).
 *
 * The rejected list travels with the approved one so a later editor sees what
 * was already refused and why, and `barredTerms` makes the per-pack refusals
 * mechanical: `stock-subjects.test.ts` fails any approved query or alt text
 * that contains one, or any of `UNIVERSAL_BARRED_TERMS`.
 *
 * Kinds. ADR-0020 has one live kind, `atmosphere`: a text-free full-bleed band
 * between sections, cropped to about 2.4:1 at 390 px and 4:1 at 1280 px from a
 * landscape source. `backdrop`, text over a photo, is named and deferred. A
 * subject is eligible for atmosphere only when it survives that crop and still
 * reads as a photograph: sky with cloud structure, water, light, or a material
 * with depth. A flat, featureless surface (plain paper, brushed metal, a bare
 * weave) shown as a band with no text on it is a fill, and fills are each
 * theme's CSS signature (docs/05 5.2, ADR-0007). Those subjects are kept here,
 * reserved for backdrop, where a quiet surface under text is the point, and
 * they carry the reason. So is anything that only works square or tall.
 *
 * Alt text. `alt` is template text written here, never by a model (INV-29
 * bound 4, ADR-0019 decision 5). It says only what any approved photo for the
 * subject shows: no business name, no "we" or "our", no place, no trade word,
 * no claim. Approving a photo attests the alt is true of that frame; a photo
 * the alt does not describe is rejected, not re-captioned.
 *
 * What this list is not: a reason to fill a position. Evidence, followed to the
 * origin: NN/g, "Photos as Web Content", Jakob Nielsen, 2010, eyetracking
 * studies: "big feel-good images that are purely decorative" are "completely
 * ignored", and "users ignore stock photos of generic people". [M] for
 * attention; it measures no conversion effect either way. No source found
 * measures texture or atmosphere imagery at all. So the mood fit below is [I],
 * a judgment, and a band earns its bytes only as visual rhythm. An empty
 * position map is a valid design (ADR-0020 decision 2).
 *
 * The operator review (INV-29 bound 7) is the last line, not the first. Each
 * subject carries `rejectIf`: what the reviewer still has to refuse in a
 * result, because a search for a clean subject still returns faces in the
 * background, lettering on a surface and houses on a horizon.
 *
 * Frame nouns (INV-29 bound 7, ruling 2026-09-25, the T1 tenant filter). Pack
 * approval attests "no finished result of the trade the site sells" only for
 * the pack's example trades, and the planner places tenants whose trade is not
 * among them. So each subject declares `frameNouns`, and DRESS skips a library
 * photo for a tenant when any confirmed service name contains one of them as a
 * whole word, case-insensitive; the position then renders without stock. The
 * pipeline owns that match; this file owns the words. How they were chosen:
 *
 * - Every noun for a physical thing named in the query or the alt, in the
 *   forms a service name uses: singular, plural where a service name would say
 *   it ("Replacement Windows", "Pools"), and the trade form where both occur
 *   ("roof" and "roofing"). Whole-word matching does not reach "hardwood" from
 *   "wood" or "skylight" from "sky", so compounds a service name uses are
 *   listed on their own. The test fails a query or alt noun missing here.
 * - Nouns for what could honestly be in an approved frame even if the query
 *   does not say it (frost forms on window glass; a walnut close-up can be a
 *   floor board or a desk), and the results this file's own rejected list
 *   already reasoned about (brushed metal reads as ductwork or an appliance;
 *   open water reads as a marina; a storm sky reads as a roofer's before).
 * - Not times or framing words: "night", "hour", "texture", "surface", "edge".
 *   They name no thing a trade sells, installs, makes or fixes.
 *
 * Inclusive on purpose: a noun too many costs one skipped band, a noun too few
 * is INV-9's harm. Some cost is known and accepted: "water" skips rain on glass
 * for a plumber listing water heaters, "cloud" skips a sky for an IT firm
 * selling cloud backup, "light" skips a sky for a lighting showroom.
 */

import type { PackId } from "./packs";
import type { StockOrientation } from "@/lib/providers/types";
import type { DeferredStockSlotKind, StockSlotKind } from "@/lib/photos/stock";

/**
 * The stock kinds a subject may fill: ADR-0020's `StockSlotKind`, imported
 * from `src/lib/photos/stock.ts` so the allowlist and the renderer cannot
 * drift. The name stays exported for existing callers.
 */
export type AllowlistStockKind = StockSlotKind;

/** Named in ADR-0020 and deferred. A subject reserved for it is kept, not dropped. */
export type DeferredStockKind = DeferredStockSlotKind;

/** What is in the frame. A review aid and a filter, never a position. */
export type StockSubjectClass = "texture" | "sky" | "water" | "light" | "foliage";

export interface StockSubject {
  /** Stable within the pack, kebab case. `stock_photos.subject_id` (ADR-0020 decision 3). */
  readonly id: string;
  /** The exact search string. Lowercase English a stock API indexes, two to five words. */
  readonly query: string;
  /** ADR-0020 decision 1: sources are landscape. */
  readonly orientation: Extract<StockOrientation, "landscape">;
  readonly subjectClass: StockSubjectClass;
  /** Empty means reserved for a deferred kind; `deferred` then says which and why. */
  readonly eligibleKinds: readonly AllowlistStockKind[];
  readonly deferred?: { readonly kind: DeferredStockKind; readonly reason: string };
  /** Alt text, fixed, describing only what is in frame (INV-29 bound 4). */
  readonly alt: string;
  /** Why it passes INV-29's bars on this pack. One line. */
  readonly passes: string;
  /** What the operator must still refuse in a result for this subject (bound 7). */
  readonly rejectIf: string;
  /**
   * Nouns naming what is, or honestly could be, in this subject's frame: single
   * lowercase words, matched whole-word and case-insensitive against a tenant's
   * confirmed service names by DRESS's T1 filter (INV-29 bound 7 ruling). A
   * match skips the photo for that tenant. Never used as a search term.
   */
  readonly frameNouns: readonly string[];
}

export interface RejectedStockSubject {
  readonly query: string;
  readonly reason: string;
}

export interface PackStockAllowlist {
  /** The mood, derived from the pack's core fear. What the imagery may say. */
  readonly mood: string;
  readonly subjects: readonly StockSubject[];
  /**
   * Whole words that name this pack's own results, products, premises or
   * equipment. No approved query or alt may contain one. Test-enforced.
   */
  readonly barredTerms: readonly string[];
  /** Near misses considered and refused, with the reason. The review record. */
  readonly rejected: readonly RejectedStockSubject[];
}

const ATMOSPHERE: readonly AllowlistStockKind[] = ["atmosphere"];
const NONE: readonly AllowlistStockKind[] = [];

const FLAT_SURFACE =
  "A flat, featureless surface: as a text-free band it is a fill, and fills are the theme's own signature. Reserved for backdrop, where a quiet surface under text is the point.";

/** Every sky subject: the sky and its cloud. Harmless where no service says them. */
const SKY_NOUNS = ["sky", "cloud", "clouds"] as const;

/**
 * A close-up of wood grain can be a floor board, a deck plank, a desk top or a
 * cabinet door, so it carries the nouns for each (showroom's rejected
 * "hardwood floor texture": any wood surface is a product someone sells).
 */
const WOOD_SURFACE_NOUNS = [
  "wood", "grain", "hardwood", "lumber", "timber", "veneer", "plank", "planks", "board",
  "boards", "floor", "floors", "flooring", "deck", "decks", "decking", "desk", "desks",
  "table", "tables", "furniture", "cabinet", "cabinets", "cabinetry", "millwork",
  "woodwork", "woodworking", "carpentry",
] as const;

/**
 * Whole words no approved query or alt may contain on any pack. Each names
 * something on INV-29's barred list, or a query word that reliably returns it:
 * people, vehicles, buildings and premises, lettering and marks, works of art,
 * before and after states, named places, and first-person or claim words that
 * bound 4 keeps out of alt text. "abstract" is here because stock libraries
 * answer it with paintings and digital art, which are works of art.
 */
export const UNIVERSAL_BARRED_TERMS: readonly string[] = [
  // people, at any size
  "person", "people", "man", "men", "woman", "women", "hand", "hands", "face", "faces",
  "portrait", "worker", "workers", "team", "crew", "family", "child", "kid", "smile",
  "silhouette", "customer", "staff", "patient",
  // vehicles
  "truck", "van", "car", "cars", "vehicle", "boat", "fleet", "trailer", "aircraft",
  // buildings, homes, storefronts, premises, places
  "house", "home", "building", "storefront", "office", "shop", "store", "garage",
  "interior", "room", "skyline", "street", "workshop", "jobsite", "city", "town",
  "michigan", "detroit", "local",
  // marks and lettering
  "logo", "sign", "brand", "text", "label", "lettering", "letter", "letters", "number",
  // works of art
  "art", "abstract", "painting", "mural", "sculpture", "statue", "illustration", "watercolor",
  // anything that could pass for a before or an after
  "damage", "damaged", "rust", "rusty", "broken", "crack", "cracked", "mold", "leak",
  "before", "after", "repair", "renovation", "finished", "installed", "new",
  // first person and claims, kept out of alt by bound 4
  "we", "our", "ours", "us", "i", "my", "best", "quality", "professional", "expert",
  "trusted", "licensed", "certified", "guaranteed",
];

const BY_PACK: Record<Exclude<PackId, "apparel_print">, PackStockAllowlist> = {
  /* ------------------------------------------------------------------ */
  trades_emergency: {
    mood: "Steady and awake at any hour. The weather outside, never the damage inside.",
    subjects: [
      {
        id: "storm-clouds",
        query: "storm clouds",
        orientation: "landscape",
        subjectClass: "sky",
        eligibleKinds: ATMOSPHERE,
        alt: "Dark storm clouds across the sky.",
        passes: "Sky only: the storm is the cause the caller already knows, with no water, fixture, home or person in frame.",
        rejectIf: "A horizon with houses, buildings or streetlights, flood water on the ground, a person or vehicle anywhere, lightning over a recognizable skyline.",
        // Roof, siding and tarp: replacement's rejected "storm clouds" reasons a
        // storm sky is the roofer's damage before, the storm-chaser register.
        frameNouns: [
          ...SKY_NOUNS, "storm", "storms", "weather", "rain", "lightning", "hail", "wind", "tornado",
          "roof", "roofs", "roofing", "siding", "tarp", "tarping",
        ],
      },
      {
        id: "night-sky-clouds",
        query: "night sky clouds",
        orientation: "landscape",
        subjectClass: "sky",
        eligibleKinds: ATMOSPHERE,
        alt: "Clouds in a night sky.",
        passes: "The after-hours promise as a sky; nothing in it can be read as this business's truck, crew or premises.",
        rejectIf: "Any building, skyline, lit sign or window, a person's silhouette, a landmark under the moon.",
        // Not "night": a time, not a thing in frame, and it is this pack's own
        // availability word, so it would strip the band from the tenants it suits.
        frameNouns: [...SKY_NOUNS, "moon", "star", "stars"],
      },
      {
        id: "rain-on-glass",
        query: "rain drops on glass",
        orientation: "landscape",
        subjectClass: "water",
        eligibleKinds: ATMOSPHERE,
        alt: "Raindrops on a pane of glass.",
        passes: "Weather on a pane. No trade in this pack sells windows, and rain on the outside of glass is not a leak. Uniform, so it survives a 4:1 crop.",
        rejectIf: "Water inside a room or on a sill, floor or ceiling (reads as a leak, a before), a visible window frame or room, a face or figure behind the glass, lettering seen through it.",
        // Window: replacement's rejected "rain drops on glass" (windows are that
        // pack's product). Windshield: auto's (the glass reads as a windshield).
        frameNouns: [
          "rain", "raindrop", "raindrops", "drop", "drops", "water", "moisture", "condensation",
          "glass", "pane", "panes", "window", "windows", "glazing", "windshield", "windshields",
        ],
      },
      {
        id: "frost-pattern",
        query: "frost pattern macro",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: ATMOSPHERE,
        alt: "Frost crystals in close-up.",
        passes: "Ice crystals as texture for the furnace-out night, with no pipe, vent or unit in frame to make it a frozen-pipe before. Has depth and light, so it reads as a photograph at band scale.",
        rejectIf: "Frost on a pipe, faucet, vent, meter or any equipment (a frozen pipe is a before), frost on a windshield (a vehicle), any lettering, a single centered crystal the band crop would cut.",
        // Frost macros are mostly shot on window glass; ice dams and freeze
        // protection are services this pack's tenants sell.
        frameNouns: [
          "frost", "crystal", "crystals", "ice", "freeze", "snow", "snowflake", "snowflakes",
          "glass", "pane", "panes", "window", "windows", "windshield", "windshields",
        ],
      },
      {
        id: "warm-bokeh",
        query: "warm bokeh lights",
        orientation: "landscape",
        subjectClass: "light",
        eligibleKinds: ATMOSPHERE,
        alt: "Out-of-focus warm lights at night.",
        passes: "Out-of-focus light at night; nothing resolves into a vehicle, a building or a person.",
        rejectIf: "Any shape that resolves: headlights or a van body, a lit sign, a window, a figure, holiday decorations on a house.",
        // Out-of-focus light sources can be lamps or light fixtures, an
        // electrician's or a lighting installer's work.
        frameNouns: [
          "bokeh", "light", "lights", "lighting", "lamp", "lamps", "bulb", "bulbs", "fixture",
          "fixtures", "candle", "candles",
        ],
      },
      {
        id: "brushed-steel",
        query: "brushed steel texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: NONE,
        deferred: { kind: "backdrop", reason: FLAT_SURFACE },
        alt: "Brushed steel surface in close-up.",
        passes: "A flat material with no object in it; it says sturdy without showing a fixture the trade installed.",
        rejectIf: "An edge, drain, rim or bowl shape (a stainless sink is an installed fixture), scratches, corrosion or water marks, any stamped mark, a reflection containing a person.",
        // Replacement's rejected "corrugated metal texture" (brushed metal reads
        // as ductwork, flashing, an HVAC cabinet) and showroom's "brushed steel
        // texture" (the finish of an appliance).
        frameNouns: [
          "steel", "stainless", "metal", "metals", "sink", "sinks", "countertop", "countertops",
          "appliance", "appliances", "hood", "hoods", "duct", "ducts", "ductwork", "flashing", "hvac",
        ],
      },
    ],
    barredTerms: [
      "pipe", "pipes", "copper", "faucet", "drain", "sink", "toilet", "fixture", "plumbing",
      "heater", "furnace", "boiler", "thermostat", "hvac", "vent", "lock", "locks", "key", "keys",
      "door", "flood", "flooded", "puddle", "basement", "ripples", "drip", "dripping", "wrench",
      "tools", "concrete", "emergency",
    ],
    rejected: [
      { query: "copper pipe macro", reason: "Soldered runs read as this plumber's own installation, and green copper reads as the before. Any copper on a plumbing site reads as pipe work." },
      { query: "dripping faucet", reason: "A leak is a before, and the faucet is a fixture the trade installs." },
      { query: "flooded basement", reason: "The customer's premises in the before state, the exact scene the caller is standing in." },
      { query: "water ripples", reason: "Standing water with nothing else in frame can pass for flood water on a water damage site." },
      { query: "van silhouette at night", reason: "A van reads as this business's vehicle and carries livery risk even in silhouette." },
      { query: "door lock macro", reason: "A locksmith's product and work; key bows and lock faces carry stamped maker lettering." },
      { query: "thermostat closeup", reason: "Reads as the installed unit, and the dial numbers and brand are lettering." },
      { query: "hands holding wrench", reason: "Hands are a person, and on a small business's site every person reads as staff." },
      { query: "cracked concrete wall", reason: "A foundation crack is a water damage before." },
      { query: "storm drain grate", reason: "A drain the trade clears, and grates carry cast foundry lettering." },
    ],
  },

  /* ------------------------------------------------------------------ */
  trades_replacement: {
    mood: "Daylight, measured, nothing hidden. The planning before the job, never the job.",
    subjects: [
      {
        id: "cumulus-sky",
        query: "cumulus clouds blue sky",
        orientation: "landscape",
        subjectClass: "sky",
        eligibleKinds: ATMOSPHERE,
        alt: "White clouds in a blue sky.",
        passes: "A fair-weather working day as a sky, with no roofline, wall or window to make it a finished job.",
        rejectIf: "Any roof edge, gutter, chimney, house, crane or ladder, a treeline with rooftops, a person or vehicle.",
        // Skylight: whole-word "sky" does not reach it, and sky is what a
        // skylight installer's finished work frames.
        frameNouns: [...SKY_NOUNS, "skylight", "skylights", "weather"],
      },
      {
        id: "sunrise-clouds",
        query: "sunrise sky clouds",
        orientation: "landscape",
        subjectClass: "sky",
        eligibleKinds: ATMOSPHERE,
        alt: "Clouds lit by a sunrise.",
        passes: "An early start as a sky; nothing built is in frame.",
        rejectIf: "Rooftops or a house against the sunrise (a roof line at dawn reads as a finished roof), a horizon with buildings, a person's silhouette.",
        frameNouns: [...SKY_NOUNS, "sunrise", "sun", "sunlight", "dawn", "skylight", "skylights"],
      },
      {
        id: "tree-canopy",
        query: "tree canopy from below",
        orientation: "landscape",
        subjectClass: "foliage",
        eligibleKinds: ATMOSPHERE,
        alt: "Tree branches against the sky, seen from below.",
        passes: "Looking straight up, so no roof, wall or yard is in frame; outdoor daylight with nothing built.",
        rejectIf: "A roof edge, gutter, house or wall at the frame's edge, leaves in a gutter (a cleaning before), a person, a sign.",
        // A healthy canopy reads as a tree service's or a landscaper's result.
        // "leaf" reaches leaf guard installs (the rejected "autumn leaves").
        frameNouns: [
          ...SKY_NOUNS, "tree", "trees", "branch", "branches", "limb", "limbs", "leaf", "leaves",
          "foliage", "canopy", "landscape", "landscaping",
        ],
      },
      {
        id: "wood-shavings",
        query: "wood shavings closeup",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: ATMOSPHERE,
        alt: "Curled wood shavings in close-up.",
        passes: "A by-product, not a surface: no finished floor, trim or cabinet the pack's remodelers sell. The curls give it depth at band scale.",
        rejectIf: "A floor, room, board, plane or saw in frame, shavings lying on a finished surface, any mess that reads as a job in progress.",
        // Shavings are a wood shop's work in progress: carpentry, millwork,
        // cabinetry and furniture making all make them.
        frameNouns: [
          "wood", "shaving", "shavings", "sawdust", "hardwood", "lumber", "timber", "woodwork",
          "woodworking", "carpentry", "carpenter", "millwork", "cabinetry", "furniture",
        ],
      },
      {
        id: "graph-paper",
        query: "graph paper texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: NONE,
        deferred: { kind: "backdrop", reason: FLAT_SURFACE },
        alt: "Plain graph paper grid.",
        passes: "A plain grid, the measuring that comes before a written price; no drawing and no lettering.",
        rejectIf: "Any drawing, sketch, plan or handwriting (reads as this job's plan, and handwriting is lettering), printed margin text or brand, a pencil or hand.",
        // A plain grid can pass for a wallcovering pattern.
        frameNouns: ["paper", "graph", "grid", "wallpaper", "wallcovering", "paperhanging"],
      },
      {
        id: "kraft-paper",
        query: "kraft paper texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: NONE,
        deferred: { kind: "backdrop", reason: FLAT_SURFACE },
        alt: "Plain brown paper surface.",
        passes: "Plain brown paper, the register of a written estimate; material only.",
        rejectIf: "Printing, stamps, labels, handwriting, a package or shipping label.",
        // Kraft is packing material and a wallcovering; a mover's or a
        // shipper's site would read it as their own packing.
        frameNouns: [
          "paper", "kraft", "wallpaper", "wallcovering", "paperhanging", "packing", "packaging",
          "wrapping", "shipping",
        ],
      },
    ],
    barredTerms: [
      "shingle", "shingles", "roof", "roofing", "brick", "stone", "stucco", "siding", "concrete",
      "driveway", "window", "windows", "glass", "grain", "plank", "planks", "deck", "floor",
      "flooring", "metal", "steel", "aluminum", "corrugated", "storm", "hail", "blueprint",
      "tape", "paint", "ladder", "cabinet", "tile", "hvac", "gravel", "drywall", "gutter",
      "gutters", "level",
    ],
    rejected: [
      { query: "asphalt shingle texture", reason: "Even cropped to a detail, new shingles read as a finished roof on a roofer's site and worn ones as a before. The crop does not change which." },
      { query: "roof line at dusk", reason: "A finished roof, and the house under it is identifiable." },
      { query: "brick wall texture", reason: "Finished masonry, and a wall is part of a building. Stone, stucco and vinyl siding fail the same way." },
      { query: "concrete texture", reason: "Finished flatwork for a concrete contractor; cracked concrete is a before." },
      { query: "wood grain planks", reason: "A finished floor, deck or trim for the pack's remodelers." },
      { query: "rain drops on glass", reason: "Windows are this pack's product, so the pane reads as an install." },
      { query: "corrugated metal texture", reason: "Reads as metal roofing or siding panel, a finished result. Brushed metal fails too: ductwork, flashing, an HVAC cabinet." },
      { query: "storm clouds", reason: "Hail and wind are the storm-chaser pitch this pack's buyers are scarred by, and a storm sky implies the damage before." },
      { query: "spirit level bubble macro", reason: "At full bleed a single tool is 1280 px wide and reads as the crew's equipment, and most results carry a printed brand or scale." },
      { query: "blueprint", reason: "Drawings carry dimensions and lettering, and read as this job's plans." },
      { query: "tape measure", reason: "Printed numbers are lettering and the case carries a brand; it is the crew's equipment." },
      { query: "paint swatches", reason: "Color names printed on every chip." },
      { query: "autumn leaves", reason: "Fallen leaves read as a clogged gutter, a before for the gutter and roofing trades." },
      { query: "workshop light", reason: "A workshop is premises; a lit interior reads as the business's own shop or a job inside a home." },
    ],
  },

  /* ------------------------------------------------------------------ */
  showroom_retail: {
    mood: "A clear Saturday worth the drive. The trip, never the merchandise.",
    subjects: [
      {
        id: "golden-hour-sky",
        query: "golden hour sky",
        orientation: "landscape",
        subjectClass: "sky",
        eligibleKinds: ATMOSPHERE,
        alt: "Sky in late afternoon light.",
        passes: "An afternoon sky; nothing this pack sells is in frame, and no room is shown.",
        rejectIf: "Silhouettes, a skyline, storefronts, a parking lot, boats on the water (marine dealers sell them), a person or car.",
        // Golden hour is often shot over water, which the reviewer admits if no
        // boat is on it; the rejected "calm lake water" reads it as a marina.
        frameNouns: [...SKY_NOUNS, "sun", "sunset", "sunlight", "light", "water", "lake", "lakes"],
      },
      {
        id: "white-clouds",
        query: "white clouds blue sky",
        orientation: "landscape",
        subjectClass: "sky",
        eligibleKinds: ATMOSPHERE,
        alt: "White clouds in a blue sky.",
        passes: "A good-weather sky with cloud structure and no product, premises or location in it.",
        rejectIf: "Rooftops, a building, a store sign, a horizon with a recognizable place, any vehicle, a cloudless flat blue (a fill, not a photograph).",
        frameNouns: [...SKY_NOUNS, "skylight", "skylights", "weather"],
      },
      {
        id: "cardboard-edge",
        query: "corrugated cardboard texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: ATMOSPHERE,
        alt: "Edge of corrugated cardboard in close-up.",
        passes: "The flute edge of plain board, the take-it-home register; not merchandise and not a stockroom. The flutes run across the frame and survive a wide crop.",
        rejectIf: "A printed box, shipping label, tape with lettering, a stack of boxes (reads as the store's stockroom), a product inside, a flat face with no flute edge.",
        // Board is the product of a box or packaging supplier and the working
        // material of a mover, a shipper and a recycler.
        frameNouns: [
          "cardboard", "box", "boxes", "carton", "cartons", "paper", "packing", "packaging",
          "shipping", "moving", "recycling",
        ],
      },
      {
        id: "leaves-sunlight",
        query: "green leaves sunlight",
        orientation: "landscape",
        subjectClass: "foliage",
        eligibleKinds: ATMOSPHERE,
        alt: "Green leaves in sunlight.",
        passes: "Leaves outdoors in sun; no interior, no furniture, no product.",
        rejectIf: "A potted plant in a room (premises or a customer's home), outdoor furniture, a patio, a house or fence, a person.",
        // Leaves are a garden center's or a nursery's merchandise and a
        // landscaper's result.
        frameNouns: [
          "leaf", "leaves", "sunlight", "plant", "plants", "foliage", "greenery", "tree", "trees",
          "shrub", "shrubs", "garden", "gardens", "nursery", "greenhouse", "landscape", "landscaping",
        ],
      },
    ],
    barredTerms: [
      "wood", "floor", "flooring", "hardwood", "marble", "granite", "quartz", "tile", "fabric",
      "linen", "leather", "velvet", "steel", "stainless", "brass", "chrome", "lamp", "lights",
      "bokeh", "chandelier", "window", "sofa", "chair", "furniture", "cabinet", "faucet",
      "appliance", "kitchen", "bath", "water", "lake", "rug", "carpet", "showroom", "bags",
    ],
    rejected: [
      { query: "hardwood floor texture", reason: "Flooring and furniture are the merchandise; any wood surface is a product the store sells." },
      { query: "marble texture", reason: "A countertop, which is kitchen and bath merchandise." },
      { query: "ceramic tile texture", reason: "Flooring and bath merchandise." },
      { query: "linen fabric texture", reason: "Upholstery is furniture merchandise. Leather and velvet fail the same way." },
      { query: "brushed steel texture", reason: "The finish of the appliances the store sells." },
      { query: "warm bokeh lights", reason: "A lighting showroom's product, and the lit room it hangs in." },
      { query: "sunlight through window", reason: "The room it falls into is either the showroom or a customer's home." },
      { query: "calm lake water", reason: "On a marine dealer's site open water reads as their lake or marina; off-mood for the rest of the pack." },
      { query: "shopping bags", reason: "Bags carry store branding and a person is usually holding them." },
      { query: "empty parking lot", reason: "Reads as the store's own lot, which is premises." },
    ],
  },

  /* ------------------------------------------------------------------ */
  auto_marine: {
    mood: "Plain light, nothing hidden, exact. The road and the water, never the machine.",
    subjects: [
      {
        id: "overcast-sky",
        query: "overcast sky clouds",
        orientation: "landscape",
        subjectClass: "sky",
        eligibleKinds: ATMOSPHERE,
        alt: "An overcast sky.",
        passes: "Even, undramatic light with cloud structure; nothing mechanical in frame.",
        rejectIf: "Any vehicle including aircraft and boats, a horizon with buildings, a road with signs.",
        frameNouns: [...SKY_NOUNS, "weather"],
      },
      {
        id: "wet-asphalt",
        query: "wet asphalt texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: ATMOSPHERE,
        alt: "Wet asphalt in close-up.",
        passes: "A road surface macro: what the customer drives on, not the car and not the shop. Wet grain carries light, so it reads as a photograph at band scale.",
        rejectIf: "Lane or bay markings with numbers, a tire, a car, an oil sheen (reads as a leak, a before), parking stall layout (premises), a manhole cover (cast lettering).",
        // New wet blacktop is a paving or sealcoating contractor's finished
        // result, and a crack or pothole in it is their before.
        frameNouns: [
          "asphalt", "blacktop", "tarmac", "pavement", "paving", "flatwork", "road", "roads",
          "street", "streets", "driveway", "driveways", "parking", "sealcoat", "sealcoating",
          "crack", "cracks", "pothole", "potholes", "puddle", "puddles", "water", "rain",
        ],
      },
      {
        id: "calm-lake",
        query: "calm lake water surface",
        orientation: "landscape",
        subjectClass: "water",
        eligibleKinds: ATMOSPHERE,
        alt: "Calm open water.",
        passes: "Open water for the marine side, with no hull, dock or shore to make it a vessel or a location.",
        rejectIf: "A boat, a wake, a dock, a buoy with numbers, a shoreline with homes, a reflected building or structure (a reflected facade is still a building), a fuel sheen.",
        // Clear still water is a pool or pond service's finished result, and
        // showroom's rejected "calm lake water" reads open water as a marina.
        frameNouns: [
          "water", "lake", "lakes", "pond", "ponds", "river", "pool", "pools", "marina", "marinas",
        ],
      },
      {
        id: "hex-nuts",
        query: "steel hex nuts macro",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: ATMOSPHERE,
        alt: "Steel hex nuts in close-up.",
        passes: "Loose hardware filling the frame as texture: consumables, not an assembly, a vehicle or the shop's tools.",
        rejectIf: "Rust or grime (a before), stamped marks or lettering on any nut face or bolt head (grade, size or maker marks; check every face, not only the bolts), a wrench or socket, a hand, a part they are threaded onto, a single nut centered in empty space.",
        // Loose hardware is a fastener supplier's product and a machine shop's
        // output; nut piles usually hold washers and bolts too.
        frameNouns: [
          "nut", "nuts", "bolt", "bolts", "screw", "screws", "washer", "washers", "fastener",
          "fasteners", "hardware", "steel", "metal", "machining",
        ],
      },
      {
        id: "brushed-aluminum",
        query: "brushed aluminum texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: NONE,
        deferred: { kind: "backdrop", reason: FLAT_SURFACE },
        alt: "Brushed aluminum surface in close-up.",
        passes: "A machined surface as precision; flat, with no shape that reads as a part.",
        rejectIf: "Curvature or an edge that reads as a wheel, body panel, trim or engine part, any stamp, part number or logo, dents or scratches (a collision before).",
        // A polished flat can still be a panel, a rim face or a pontoon skin: a
        // wheel shop's or a pontoon polisher's finished result.
        frameNouns: [
          "aluminum", "aluminium", "metal", "metals", "panel", "panels", "trim", "wheel", "wheels",
          "rim", "rims", "hull", "hulls", "pontoon", "pontoons",
        ],
      },
    ],
    barredTerms: [
      "paint", "tire", "tires", "wheel", "engine", "motor", "gear", "gears", "shavings", "dent",
      "glass", "windshield", "frost", "wrench", "socket", "tools", "oil", "diamond", "carbon",
      "hull", "propeller", "chrome", "brake", "transmission", "bay", "lift", "highway",
    ],
    rejected: [
      { query: "metallic car paint macro", reason: "A collision shop's finished result; a flawless panel is the after." },
      { query: "tire tread closeup", reason: "Part of a vehicle, and sidewalls carry molded brand lettering." },
      { query: "gears macro", reason: "On a transmission shop's site a gear reads as the part they rebuilt, the job itself." },
      { query: "metal shavings macro", reason: "The evidence a transmission shop pulls from a pan; stock would pose as an inspection finding, and the inspection photo is an owner slot." },
      { query: "rusty metal texture", reason: "An undercarriage before." },
      { query: "rain drops on glass", reason: "On an auto site the glass reads as a windshield. Frost on glass fails the same way." },
      { query: "socket wrench set", reason: "Stamped sizes and maker marks are lettering, and the set reads as the shop's own equipment." },
      { query: "motor oil pour", reason: "Bottles are labelled, and oil on a surface can pass for a leak." },
      { query: "diamond plate steel", reason: "Truck beds, toolboxes and shop floors: a vehicle, equipment or premises." },
      { query: "highway light trails", reason: "Long exposures of traffic carry road signs and read as vehicles." },
      { query: "clear blue sky", reason: "Not barred. A cloudless sky is flat blue, a fill rather than a photograph at band scale, so overcast with structure replaced it." },
      { query: "garage workshop light", reason: "The bays are this pack's required owner photo; a stock bay would stand in for the proof." },
      { query: "boat propeller", reason: "A vessel part, and a clean prop is a marine service after." },
    ],
  },

  /* ------------------------------------------------------------------ */
  professional_b2b: {
    mood: "Sober and considered. The paper and the desk surface, never the people or the building.",
    subjects: [
      {
        id: "grey-clouds",
        query: "soft grey clouds",
        orientation: "landscape",
        subjectClass: "sky",
        eligibleKinds: ATMOSPHERE,
        alt: "Soft grey clouds.",
        passes: "A quiet sky with no place in it.",
        rejectIf: "A skyline (reads as the firm's city), a building, a person.",
        frameNouns: [...SKY_NOUNS, "weather"],
      },
      {
        id: "walnut-wood",
        query: "dark walnut wood texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: ATMOSPHERE,
        alt: "Dark walnut wood grain in close-up.",
        passes: "A surface too close to be a particular desk or office; no trade in this pack sells wood. The grain carries the band.",
        rejectIf: "A desk edge with objects on it, a room, books, a nameplate, laid flooring or planks shot as a finished floor even with no room in frame (seams in a row read as an installed product).",
        frameNouns: ["walnut", ...WOOD_SURFACE_NOUNS],
      },
      {
        id: "white-marble",
        query: "white marble texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: ATMOSPHERE,
        alt: "White marble with grey veining.",
        passes: "Stone as a flat surface, not a courthouse, column or lobby at this crop. The veining carries the band.",
        rejectIf: "Columns, steps, carved lettering, a statue (a work of art), a facade or lobby, a countertop with a room behind it, veinless white (a fill).",
        // Showroom's rejected "marble texture": a countertop, kitchen and bath
        // merchandise. Veined quartz answers the same search; polished stone is
        // a monument maker's product.
        frameNouns: [
          "marble", "stone", "vein", "veining", "quartz", "countertop", "countertops", "tile",
          "tiles", "floor", "floors", "flooring", "kitchen", "kitchens", "bath", "bathroom",
          "bathrooms", "vanity", "vanities", "monument", "monuments",
        ],
      },
      {
        id: "brown-leather",
        query: "brown leather texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: ATMOSPHERE,
        alt: "Brown leather surface in close-up.",
        passes: "A material close-up, not a chair or a bag, so it cannot read as the firm's office.",
        rejectIf: "A chair, briefcase or binder, an embossed maker's mark, a recognizable brand pattern, stitching that outlines an object.",
        // Showroom's rejected "linen fabric texture": upholstery is furniture
        // merchandise, and leather fails the same way. A close-up can be a
        // seat, a sofa arm, a bag or a shoe.
        frameNouns: [
          "leather", "hide", "upholstery", "furniture", "sofa", "sofas", "couch", "chair", "chairs",
          "seat", "seats", "bag", "bags", "shoe", "shoes",
        ],
      },
      {
        id: "linen-paper",
        query: "linen paper texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: NONE,
        deferred: { kind: "backdrop", reason: FLAT_SURFACE },
        alt: "Plain linen paper surface.",
        passes: "Stationery surface: considered correspondence with no text, so nothing to read as a client's document or a result.",
        rejectIf: "Letterhead, writing, a signature, an envelope with an address, a pen with engraving.",
        // Linen stock is a print shop's and a stationer's product.
        frameNouns: [
          "linen", "paper", "stationery", "letterhead", "envelope", "envelopes", "cardstock",
          "invitation", "invitations", "printing",
        ],
      },
    ],
    barredTerms: [
      "handshake", "desk", "courthouse", "court", "column", "columns", "gavel", "scales",
      "justice", "books", "library", "pen", "nib", "calculator", "chart", "graph", "coins",
      "money", "dollar", "cash", "chess", "contract", "document", "boardroom", "meeting",
      "law", "legal", "financial",
    ],
    rejected: [
      { query: "handshake", reason: "Two people, read as the practitioner and a client." },
      { query: "conference room", reason: "Premises, and the pack's own rule: a stock boardroom is worse than nothing." },
      { query: "courthouse columns", reason: "An identifiable building, often a real local courthouse." },
      { query: "scales of justice statue", reason: "A work of art and a figure of a person." },
      { query: "gavel", reason: "Implies a verdict, which is a result; results carry MRPC 7.1(b) disclaimer duties the image cannot." },
      { query: "law books shelf", reason: "Spine lettering, and a shelf reads as the firm's office." },
      { query: "fountain pen nib macro", reason: "Nibs are almost always engraved with the maker's mark." },
      { query: "financial chart", reason: "Numbers are lettering, and on an adviser's site a rising line reads as performance, SEC 206(4)-1 territory." },
      { query: "stack of coins", reason: "A dollar result by implication, and coins carry lettering." },
      { query: "chess pieces", reason: "Not barred, rejected on fit: a strategy cliche with no evidence behind it. [X]" },
      { query: "city skyline", reason: "Identifiable buildings, read as the firm's location." },
    ],
  },

  /* ------------------------------------------------------------------ */
  medical_dental: {
    mood: "Soft, calm, unhurried. Nothing clinical, nothing urgent.",
    subjects: [
      {
        id: "pastel-sky",
        query: "pastel sky clouds",
        orientation: "landscape",
        subjectClass: "sky",
        eligibleKinds: ATMOSPHERE,
        alt: "Pale clouds in a pastel sky.",
        passes: "A calm sky; nothing clinical, no person, no building.",
        rejectIf: "A person or silhouette, a building, dramatic or stormy light (the pack bars urgency).",
        frameNouns: [...SKY_NOUNS],
      },
      {
        id: "water-ripples",
        query: "calm water ripples",
        orientation: "landscape",
        subjectClass: "water",
        eligibleKinds: ATMOSPHERE,
        alt: "Gentle ripples on calm water.",
        passes: "Calm as a texture; no trade in this pack treats water damage, so standing water is not a before here.",
        rejectIf: "A pool with a building or person, a spa setting, a reflection with a figure, a reflected building or structure (a reflected facade is still a building), stacked stones.",
        // Still water is a therapy pool or a med spa's own on a site that sells
        // aquatic therapy or spa services.
        frameNouns: [
          "water", "ripple", "ripples", "pool", "pools", "pond", "lake", "spa", "hydrotherapy",
        ],
      },
      {
        id: "oak-wood",
        query: "light oak wood texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: ATMOSPHERE,
        alt: "Light oak wood grain in close-up.",
        passes: "A warm natural surface too close to be a reception desk or floor. The grain carries the band.",
        rejectIf: "A desk edge, a floor with a room, laid flooring or planks shot as a finished floor even with no room in frame (seams in a row read as an installed product), furniture, anything on the surface.",
        frameNouns: ["oak", ...WOOD_SURFACE_NOUNS],
      },
      {
        id: "sunlight-trees",
        query: "sunlight through trees",
        orientation: "landscape",
        subjectClass: "light",
        eligibleKinds: ATMOSPHERE,
        alt: "Sunlight through tree leaves.",
        passes: "Soft outdoor light, no interior and nothing clinical.",
        rejectIf: "A path with a person on it, a building, a bench or sign, a view that reads as a named park.",
        // "light" costs the band on a site selling light therapy; accepted.
        frameNouns: [
          "sunlight", "sun", "light", "tree", "trees", "leaf", "leaves", "branch", "branches",
          "foliage", "canopy", "forest", "landscape", "landscaping",
        ],
      },
      {
        id: "white-linen",
        query: "white linen texture",
        orientation: "landscape",
        subjectClass: "texture",
        eligibleKinds: NONE,
        deferred: { kind: "backdrop", reason: FLAT_SURFACE },
        alt: "White linen fabric in close-up.",
        passes: "A soft textile close-up, not a gown, sheet or treatment chair, so it cannot read as the practice's rooms.",
        rejectIf: "A bed, gown, treatment chair or pillow, folded towels on a counter (premises), a brand tag.",
        // A white linen close-up can be a sheet, a towel, a drape or upholstery:
        // a laundry's clean result or a furniture maker's.
        frameNouns: [
          "linen", "linens", "fabric", "fabrics", "textile", "textiles", "cloth", "sheet", "sheets",
          "towel", "towels", "bedding", "gown", "gowns", "drapery", "curtain", "curtains",
          "upholstery", "furniture", "laundry",
        ],
      },
      {
        id: "green-leaf",
        query: "green leaf macro",
        orientation: "landscape",
        subjectClass: "foliage",
        eligibleKinds: NONE,
        deferred: {
          kind: "backdrop",
          reason: "Single-leaf macros are mostly square or tall with the subject centered, and a 4:1 crop cuts it to a strip of edge. Its vein texture suits a quiet backdrop.",
        },
        alt: "A green leaf in close-up.",
        passes: "Living texture close up, not a waiting room plant.",
        rejectIf: "A potted plant in a room (premises), a leaf on skin, a hand, a product or bottle.",
        // A leaf macro can be an herb or a cannabis or hemp leaf, a product on
        // an herbal or medical cannabis practice's site.
        frameNouns: [
          "leaf", "leaves", "plant", "plants", "foliage", "greenery", "herb", "herbs", "cannabis",
          "marijuana", "hemp",
        ],
      },
    ],
    barredTerms: [
      "teeth", "tooth", "toothbrush", "dental", "dentist", "instrument", "instruments", "mirror",
      "skin", "eye", "eyes", "stethoscope", "pill", "pills", "capsule", "medicine", "scrubs",
      "tile", "chair", "clinic", "hospital", "storm", "needle", "syringe", "glasses", "spa",
      "painless", "healing",
    ],
    rejected: [
      { query: "smile closeup", reason: "A person, and on a dental site a smile is a cosmetic after." },
      { query: "toothbrush", reason: "Product lettering, and a prop that says what the practice sells." },
      { query: "dental instruments", reason: "The practice's equipment, the operatory is an owner slot, and it shows the pain the patient fears." },
      { query: "skin texture macro", reason: "A person, and on a dermatology site it passes for a before or an after." },
      { query: "eye macro", reason: "A person, and it reads as an optometry result." },
      { query: "stethoscope", reason: "Reads as the clinician's own equipment." },
      { query: "pills", reason: "Implies a treatment outcome; MCL 333.16221 bars unjustified expectation of benefit." },
      { query: "waiting room chairs", reason: "Premises; the office interior is a required section and must be the real room." },
      { query: "white tile texture", reason: "A clinical interior surface, read as the practice's operatory." },
      { query: "storm clouds", reason: "Urgency; the pack bars urgency components outright." },
      { query: "watercolor texture", reason: "Returns paintings, which are works of art." },
    ],
  },
};

/**
 * The apparel and print pack (issue #176) shares the showroom allowlist: a sky,
 * clouds, a cardboard edge and leaves name nothing a print shop sells, and the
 * showroom's barred terms already refuse fabric, linen and leather, the frames
 * that would pass for the shop's own goods.
 */
export const STOCK_SUBJECTS: Record<PackId, PackStockAllowlist> = { ...BY_PACK, apparel_print: BY_PACK.showroom_retail };

export function stockSubjectsFor(id: PackId): readonly StockSubject[] {
  return STOCK_SUBJECTS[id].subjects;
}

/** Subjects a live stock kind may draw from today. Deferred subjects are excluded. */
export function eligibleStockSubjects(id: PackId, kind: AllowlistStockKind): readonly StockSubject[] {
  return STOCK_SUBJECTS[id].subjects.filter((s) => s.eligibleKinds.includes(kind));
}

/** The allowlisted subject for a pack and subject id, or undefined. */
export function stockSubject(id: PackId, subjectId: string): StockSubject | undefined {
  return STOCK_SUBJECTS[id].subjects.find((s) => s.id === subjectId);
}

/**
 * True only for a query that is on this pack's allowlist exactly. The seam the
 * stock CLI asserts before a search, so a query built any other way
 * (interpolated, model-written, or copied from another pack) is refused.
 */
export function isAllowlistedStockQuery(id: PackId, query: string): boolean {
  return STOCK_SUBJECTS[id].subjects.some((s) => s.query === query);
}
