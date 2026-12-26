/**
 * Industry packs. docs/07-industry-packs.md
 *
 * A generic local business template loses to a specialist one, because the
 * organizing variable is what the buyer is afraid of, and that differs
 * completely by category. Fear determines section order, the dominant
 * conversion action, and which proof elements are non-negotiable.
 *
 * Nothing in this file is a style preference. Every field traces to the
 * evidence in docs/06-conversion-standard.md or to a legal rule in
 * docs/03-compliance.md.
 */

import type { BusinessFacts, PracticeArea, SectionKind } from "@/lib/schemas/site";
import { LEAD_BASE_FIELDS, LEAD_INTAKE_HELD_AREAS, resolveLeadForm, type LeadForm, type LeadFormDecl } from "@/lib/schemas/lead";
import type { ThemeId } from "@/lib/design/themes";
import type { FactsForOffers, FreeOfferKind, OfferFacts } from "./offers";

export const PACK_IDS = [
  "trades_emergency",
  "trades_replacement",
  "showroom_retail",
  "auto_marine",
  "professional_b2b",
  "medical_dental",
  "apparel_print",
] as const;
export type PackId = (typeof PACK_IDS)[number];

export interface IndustryPack {
  id: PackId;
  label: string;
  /** What the buyer is afraid of. Everything else follows from this. */
  coreFear: string;
  examples: string[];
  /** Section order for the home page. Cut from the tail, never the head. */
  home: SectionKind[];
  /**
   * Conversion actions, and label text this pack must never use.
   *
   * `primary` and `secondary` are true of every business in the pack, so they
   * state no offer. An offer ("free") or a capability ("text us") is a fact
   * about one business and lives in `offer` or `gated`, chosen by `ctaFor`
   * only when the confirmed record carries it. INV-9, src/lib/industry/offers.ts.
   */
  cta: {
    primary: string;
    /** The offer variant of the primary, used only when facts.freeOffers carries `kind`. */
    offer?: { label: string; kind: FreeOfferKind };
    secondary: string[];
    /** Secondary actions that state a capability, used only when the named fact is true. */
    gated?: Array<{ label: string; requires: keyof Pick<OfferFacts, "acceptsTexts"> }>;
    banned: string[];
  };
  /** Sections that must be present, or the QA gate fails the build. */
  required: SectionKind[];
  /** Home page copy budget in words. Unbounce, roughly 41,000 landing pages. */
  words: { min: number; target: number; max: number };
  /** Flesch-Kincaid grade ceiling. Lower converts better in every vertical. */
  readingGrade: number;
  /** Themes that suit the category. The planner picks within this set. */
  themes: ThemeId[];
  /** Imagery direction, fed to the sourcing step. */
  imagery: string;
  /** Compliance rules that apply on top of the universal ones. */
  rules: string[];
  /** Phrases this pack must never emit, beyond the universal ban. */
  bannedCopy: string[];
  /**
   * business_facts fields that must carry data before this pack can publish.
   *
   * From the teardowns: the single largest separator between the leaders and
   * everyone else is publishing a number where the buyer hits the question.
   * Raising a subject and then refusing it ("Pricing Factors" with no price,
   * "flexible financing available" with no figure) is worse than silence, so
   * the gate requires the data rather than the section.
   *
   * `stateRule: true` marks a field a state's license display rule asks for,
   * not the pack itself (ADR-0033, `STATE_LICENSE_RULES`). It is required
   * only where the business's state has a rule for this pack, and while the
   * state is unknown. In a known state with no rule it is optional, and the
   * gate's INV-11 reminder stands in for it.
   */
  requiredData: Array<{ field: string; why: string; stateRule?: true }>;
  /**
   * The quote request form (ADR-0028 decision 1): the one extra field, where it
   * is drawn, and the button. Null means no form in any state. Never chosen by
   * a model (ADR-0007). Read it through `leadFormFor`, which also holds the
   * professional practice areas compliance has not ruled on (LF4).
   */
  leadForm: LeadFormDecl | null;
}

const UNIVERSAL_BANNED_CTA = ["Submit", "Contact Us", "Learn More", "Get Started", "Inquire"];

/**
 * The lead form's button on every pack: true of every business, offers
 * nothing, never "Submit". A draft until compliance pins it (LF9).
 */
const LEAD_BUTTON = "Send Request";

/** Name, phone, email and "What do you need?": every form's fields, before the pack's one extra. */
const LEAD_BASE = LEAD_BASE_FIELDS;

export const PACKS: Record<PackId, IndustryPack> = {
  /* ------------------------------------------------------------------ */
  trades_emergency: {
    id: "trades_emergency",
    label: "Trades, emergency and breakdown",
    coreFear: "Nobody will actually come out, and I am standing in water right now.",
    examples: ["Plumbing", "Drain cleaning", "Emergency HVAC", "Water damage", "Locksmith"],
    home: ["hero", "trust_bar", "availability", "services", "gallery", "reviews", "service_area", "process", "faq", "cta"],
    cta: {
      primary: "Call Now",
      secondary: [],
      // A text link to a number that cannot take texts is a dead end the caller
      // never hears about, at the moment they are standing in water.
      gated: [{ label: "Text Us", requires: "acceptsTexts" }],
      banned: [...UNIVERSAL_BANNED_CTA, "Request Information", "Schedule a Consultation"],
    },
    required: ["hero", "trust_bar", "availability", "reviews", "service_area"],
    words: { min: 275, target: 420, max: 745 },
    readingGrade: 7,
    // dispatch leads here: a framed notice hero carries the response promise as a
    // posted notice, and the reference table puts the after-hours rate next to the
    // hour it starts. The caller is standing in water and reading one screen.
    // Issue #196: marquee (bold local, direction A) and bulletin (the offer
    // hero, direction C) are built for this pack's two demos.
    themes: ["dispatch", "ironwood", "foundry", "marquee", "bulletin"],
    imagery: "The real crew and real trucks at work. Never a model in a clean uniform.",
    rules: [
      "Availability is a stated promise from business_facts, never an implied 24/7 that is not true",
      "Response time claims come from the record, never invented",
    ],
    bannedCopy: ["fast, friendly service", "your satisfaction is our priority"],
    // The call stays primary (ADR-0028): on the home close the form sits below
    // the band's call action. Compliance ll4 item 4 added the home close, so a
    // one-page emergency site, which has no /contact, still carries a form.
    leadForm: { fields: [...LEAD_BASE, "town_or_zip"], placements: ["contact", "home_close"], button: LEAD_BUTTON },
    requiredData: [
      { field: "responsePromise", why: "Availability is the whole pitch in a breakdown. An implied 24/7 that is not true is worse than a stated window." },
    ],
  },

  /* ------------------------------------------------------------------ */
  trades_replacement: {
    id: "trades_replacement",
    label: "Trades, considered replacement",
    coreFear:
      "A stranger with heavy equipment gets onto my property, hides damage I cannot inspect, and triples the price mid-job.",
    examples: ["Roofing", "Siding", "Concrete", "Windows", "Remodeling", "HVAC replacement"],
    home: [
      "hero",
      "trust_bar",
      "services",
      "gallery",
      "reviews",
      "pricing",
      "financing",
      "process",
      "service_area",
      "team",
      "faq",
      "cta",
    ],
    cta: {
      // docs/06 section 9: "Free" carried the gain [C], and the rule that holds is
      // to state the commitment accurately. Free only when the record says so.
      primary: "Get My Estimate",
      offer: { label: "Get My Free Estimate", kind: "estimate" },
      secondary: ["Call", "See Price Ranges"],
      banned: [...UNIVERSAL_BANNED_CTA, "Request Information"],
    },
    required: ["hero", "trust_bar", "gallery", "reviews", "pricing", "process", "service_area"],
    words: { min: 275, target: 500, max: 745 },
    readingGrade: 7,
    // dispatch is the only theme whose lists are reference tables, and this is the
    // pack that must publish price ranges. A page that reads as a quote sheet with
    // the licence number in the hero card's footer answers the escalation fear
    // directly. The gallery renders at 4/3 in every theme, so the before and after
    // proof is not demoted by dispatch's short hero image strip.
    // Issue #196: manor (premium, trust led, direction B) is built for this pack's demo.
    themes: ["ironwood", "heritage", "foundry", "dispatch", "manor"],
    imagery:
      "Before and after pairs from real local jobs, captioned with the town. This is the category's signature proof and stock cannot substitute for it.",
    rules: [
      "Show the licensed name, license number and street address wherever the state requires it. Michigan: R 338.1532(1).",
      "No contingent bonus or model home referral offers. R 338.1532(2)",
      "Never offer to pay or absorb an insurance deductible",
      "Any monthly payment figure triggers full Regulation Z terms. 12 CFR 1026.24(d)",
    ],
    bannedCopy: [
      "quality workmanship",
      "competitive pricing",
      "years of experience",
      "fully licensed and insured",
      "thousands of satisfied customers",
      "we'll pay your deductible",
    ],
    leadForm: { fields: [...LEAD_BASE, "town_or_zip"], placements: ["contact", "home_close"], button: LEAD_BUTTON },
    requiredData: [
      { field: "priceRanges", why: "Published ranges are the biggest separator between the leaders and the rest, and almost no roofer in our teardown publishes one." },
      {
        field: "licenses",
        why: "This state requires the licence number in advertising for this trade. Michigan: Mich. Admin. Code R 338.1532(1).",
        stateRule: true,
      },
      { field: "gallery", why: "Before and after with the town is the category's signature proof and the thing storm-chaser-scarred buyers actually check." },
    ],
  },

  /* ------------------------------------------------------------------ */
  showroom_retail: {
    id: "showroom_retail",
    label: "Specialty retail and showrooms",
    coreFear: "I waste a Saturday driving there and they do not have what I want.",
    examples: ["Flooring", "Furniture", "Kitchen and bath", "Marine dealers", "Lighting", "Appliances"],
    home: ["hero", "catalog", "brands", "showroom", "services", "gallery", "reviews", "financing", "faq", "cta"],
    cta: {
      primary: "Book a Showroom Visit",
      secondary: ["Browse Inventory", "Call", "Get Directions"],
      banned: [...UNIVERSAL_BANNED_CTA],
    },
    required: ["hero", "catalog", "showroom", "brands"],
    words: { min: 275, target: 480, max: 745 },
    readingGrade: 7,
    // No dispatch. Its hero image is a 90px strip and this pack's whole pitch is a
    // wide photograph of the room the buyer is deciding whether to drive to. A
    // trade parts counter would suit it; a flooring or furniture showroom does not.
    themes: ["harbor", "foundry", "heritage"],
    imagery:
      "Wide interior photographs of the actual showroom, plus installed work in local homes. The showroom shot is the whole pitch.",
    rules: [
      "Hours, address, parking and what to bring are first-class content, not footer text",
      "Brand names carried appear prominently. These are the one logo type with a measured effect, because the buyer already recognizes them",
    ],
    bannedCopy: ["wide selection", "something for everyone", "unbeatable prices"],
    leadForm: { fields: LEAD_BASE, placements: ["contact", "home_close"], button: LEAD_BUTTON },
    requiredData: [
      { field: "brands", why: "Authorized dealer status is the strongest credential this category has, and the buyer's shortlist is often brand first." },
      { field: "hours", why: "The conversion action is a physical visit. Hours and address belong above the fold, and five of six leaders fail this." },
    ],
  },

  /* ------------------------------------------------------------------ */
  auto_marine: {
    id: "auto_marine",
    label: "Auto and marine service",
    coreFear: "They will sell me repairs I do not need and I have no way to check.",
    examples: ["Independent auto repair", "Transmission", "Collision", "Marine service", "Fleet"],
    home: [
      "hero",
      "trust_bar",
      "specialties",
      "services",
      "diagnostic_policy",
      "team",
      "gallery",
      "reviews",
      "warranty",
      "pricing",
      "booking",
      "faq",
      "cta",
    ],
    cta: {
      primary: "Book Appointment",
      secondary: ["Call", "Get a Quote"],
      banned: [...UNIVERSAL_BANNED_CTA, "Schedule Service Online Today!"],
    },
    required: ["hero", "specialties", "diagnostic_policy", "team", "warranty", "pricing"],
    words: { min: 275, target: 460, max: 745 },
    readingGrade: 7,
    // The antidote to being sold repairs you cannot check is a posted price sheet:
    // diagnostic fee, warranty months and miles, labour scope, each number next to
    // the thing it prices. That is dispatch's table list and a service counter is
    // the room it was drawn from.
    themes: ["ironwood", "foundry", "dispatch"],
    imagery: "Clean bays, named technicians, the actual shop. Clean bays signal competence and almost nobody shows them.",
    rules: [
      "The diagnostic fee is stated. Hiding it is the biggest call killer in this category",
      "Named technicians with credentials, because the fear is being lied to by an anonymous expert",
      "Advertised repair prices must reflect what will actually be charged",
    ],
    bannedCopy: ["honest mechanic", "we treat you like family", "guaranteed repair"],
    leadForm: { fields: [...LEAD_BASE, "vehicle"], placements: ["contact", "home_close"], button: LEAD_BUTTON },
    requiredData: [
      { field: "diagnosticFee", why: "Zero of six leaders publish it. It is the biggest unclaimed advantage in the category and the first thing callers ask." },
      { field: "specialties", why: "Do you work on my vehicle is a qualification gate, and it has to be answerable in the first viewport." },
      { field: "warranty", why: "A warranty badge is not a warranty. Months, miles, parts and labour scope, or it does not render." },
      { field: "people", why: "Named, certified technicians are the direct antidote to the category's core fear. Zero of six leaders do it." },
    ],
  },

  /* ------------------------------------------------------------------ */
  professional_b2b: {
    id: "professional_b2b",
    label: "Professional services and B2B",
    coreFear:
      "I hire someone out of their depth for a high-stakes problem I cannot undo, and I do not know if I can afford them.",
    examples: ["Law", "Accounting", "Insurance", "Consulting", "Financial advice"],
    home: ["hero", "trust_bar", "services", "bios", "results", "gallery", "reviews", "process", "fees", "faq", "cta"],
    cta: {
      primary: "Book a Consultation",
      offer: { label: "Get a Free Consultation", kind: "consultation" },
      secondary: ["Call", "See Our Fees"],
      banned: [...UNIVERSAL_BANNED_CTA, "Submit Inquiry"],
    },
    required: ["hero", "bios", "fees", "process"],
    words: { min: 400, target: 600, max: 900 },
    readingGrade: 8,
    // No dispatch. The product is a person and the fear is depth of judgment, so a
    // utility rate sheet reads as commodity work at the moment the buyer is judging
    // competence. Fees still get published, in a theme that can carry a bio.
    themes: ["harbor", "heritage"],
    imagery:
      "Real practitioners, photographed properly. The individual is the product, so a stock boardroom is worse than nothing.",
    rules: [
      "A Michigan law firm site under a trade name names a responsible attorney plus office address and phone. MRPC 7.2(d)",
      "Block best, number one, top, leading, specialist, expert, and certified without a certifying body. MRPC 7.1(c) and 7.4",
      "Any dollar figure, verdict or win rate carries an equally prominent disclaimer. MRPC 7.1(b)",
      "Investment adviser testimonials require client status, compensation and conflicts disclosure. SEC 206(4)-1(b)",
      "Insurance producer pages name the insurer. R 500.1379",
      "Published versions and dissemination dates are archived for two years. MRPC 7.2",
    ],
    bannedCopy: [
      "best lawyer",
      "number one",
      "leading firm",
      "aggressive representation",
      "we fight for you",
      "no case too big",
    ],
    // Law, insurance and financial advice draw none until ruled (LF4): `leadFormFor`.
    leadForm: { fields: LEAD_BASE, placements: ["contact", "home_close"], button: LEAD_BUTTON },
    requiredData: [
      { field: "people", why: "The individual practitioner is the product. Nobody hires a firm, they hire a person." },
      { field: "priceRanges", why: "Not knowing whether they can afford it is the biggest reason people do not call a lawyer or an accountant." },
    ],
  },

  /* ------------------------------------------------------------------ */
  medical_dental: {
    id: "medical_dental",
    label: "Medical and dental practices",
    coreFear: "It will hurt, it will be embarrassing, and I do not know what it costs or whether you take my plan.",
    examples: ["Dental", "Orthodontics", "Family medicine", "Physical therapy", "Optometry", "Dermatology"],
    home: [
      "hero",
      "insurance",
      "trust_bar",
      "services",
      "team",
      "office",
      "gallery",
      "reviews",
      "new_patient",
      "financing",
      "booking",
      "faq",
      "cta",
    ],
    cta: {
      primary: "Request an Appointment",
      secondary: ["Call", "Check My Insurance"],
      banned: [...UNIVERSAL_BANNED_CTA, "Sign Up"],
    },
    required: ["hero", "insurance", "team", "office", "new_patient"],
    words: { min: 355, target: 620, max: 1020 },
    readingGrade: 7,
    // No dispatch. This category is chosen on comfort, and a dispatch rail, a
    // ticket edge and a notice card are the vocabulary of an emergency, which is
    // what the patient is already afraid of. If a walk-in or urgent care pack is
    // ever split out of this one, that pack is dispatch's, not this one.
    themes: ["harbor", "foundry"],
    imagery:
      "The real office interior and the real team. This category is chosen on comfort, and models in scrubs are the opposite of the signal the buyer wants.",
    rules: [
      "Insurance accepted is listed explicitly and placed near the top. It is a hard qualification gate",
      "Patient testimonials and before and after clinical photos require a recorded signed HIPAA authorization. 45 CFR 164.508(a)(3)",
      "Reviews default to first name and last initial, no clinical detail, no photo, until authorization is on file",
      "Never auto-import owner responses to reviews. A reply confirming someone is a patient is a disclosure",
      "No third-party ad or analytics tags on any page carrying a condition, symptom or appointment form",
      "Intake forms collect name, phone, preferred time and a reason dropdown only, unless the backend is BAA covered",
      "No urgency or scarcity components at all in this pack",
      "No cure, guarantee, or unjustified expectation of beneficial treatment. MCL 333.16221",
    ],
    bannedCopy: ["pain-free guaranteed", "results guaranteed", "cure", "painless", "best dentist", "state-of-the-art"],
    // LF4: no form until an INV-12 ruling on whether a stored request is PHI and on the BAA chain.
    leadForm: null,
    requiredData: [
      { field: "insuranceAccepted", why: "A hard qualification gate. Five of six leaders fail to answer it on the homepage and a patient whose plan is not taken is not a lead at any price." },
      { field: "people", why: "This category is chosen on comfort, and the comfort decision is made on the doctor's face and credentials." },
    ],
  },

  /* ------------------------------------------------------------------ */
  // Issue #176, Shop 3 of 8. The one pack whose site sells online: the home
  // page leads with the shop's own products, filled per request from the
  // catalog (the `catalog` band, `src/app/_lib/shop/storefront.ts`), never
  // from model copy. Custom order intake (#178, ADR-0059) is its own page,
  // /shop/custom-order, served per request while the shop is on; until intake
  // is approved and live, its form is drawn inert with the phone.
  apparel_print: {
    id: "apparel_print",
    label: "Apparel and custom print shops",
    coreFear: "I pay for shirts that show up late, in the wrong size, or with my logo printed badly.",
    examples: ["Screen printing", "Embroidery", "Custom apparel", "Team and club wear", "Sign and vinyl shops"],
    home: ["hero", "catalog", "services", "about", "gallery", "reviews", "faq", "cta"],
    cta: {
      // A link to the shop is true of every business in the pack, and states no offer.
      primary: "Shop Now",
      secondary: ["Call", "See Custom Orders"],
      banned: [...UNIVERSAL_BANNED_CTA, "Request Information", "Request a Quote"],
    },
    required: ["hero", "catalog", "services", "reviews"],
    words: { min: 275, target: 420, max: 745 },
    readingGrade: 7,
    // harbor and heritage carry a wide hero photograph, which is where the shop's
    // own work belongs; foundry's plain plates suit a print counter. No dispatch:
    // its hero is a 90px strip and a reference table is the wrong frame for a shirt.
    themes: ["harbor", "heritage", "foundry"],
    imagery:
      "The shop's own products, photographed flat or worn, and the press or the embroidery machine at work. Never a stock model in a blank tee.",
    rules: [
      "A product shows as buyable only while it is visible, not sold out, and at least one size and color combination is in stock",
      "Turnaround times come from the record, never invented",
      "No trademarked team or brand logos in product photos without the owner's written statement that they are licensed",
    ],
    bannedCopy: ["premium quality", "high quality", "best prices", "fast turnaround"],
    // No quote form in the site's bands. Custom orders are their own form on
    // /shop/custom-order (#178, ADR-0059), stored as site_leads rows with this
    // pack once migration 0063 widens the CHECK.
    leadForm: null,
    requiredData: [
      { field: "hours", why: "Local pickup and custom order drop-off are how most of these shops hand over an order. When to come in is the first question after the price." },
    ],
  },
};

export function pack(id: PackId): IndustryPack {
  return PACKS[id];
}

/**
 * The quote request form a site of this pack draws, resolved, or null for
 * none (ADR-0028 decision 1). The renderer and the rendered gate both read
 * this, so they cannot disagree.
 *
 * `professional_b2b` draws a form only for a practice area outside
 * LEAD_INTAKE_HELD_AREAS: law, insurance and financial advice wait for
 * compliance's intake ruling (LF4), which is separate from the sale hold, and
 * a record with no practice area draws none, failing closed. The area
 * routes here and is never stated (ROUTING_ONLY_FACT_KEYS).
 */
export function leadFormFor(id: PackId, options: { practiceArea?: PracticeArea } = {}): LeadForm | null {
  const decl = PACKS[id].leadForm;
  if (decl === null) return null;
  if (id === "professional_b2b") {
    const area = options.practiceArea;
    if (area === undefined || (LEAD_INTAKE_HELD_AREAS as readonly string[]).includes(area)) return null;
  }
  return resolveLeadForm(decl);
}

export interface ResolvedCta {
  primary: string;
  /** The free offer's conditions, placed beside the primary action. 16 CFR 251.1(c). */
  primaryTerms?: string;
  secondary: string[];
  /** The pack's bans plus every offer or capability label this record does not support. */
  banned: string[];
}

/**
 * The conversion actions for one business. The prompt, the gate and the
 * renderer read this, never `cta.primary` alone, so an offer label reaches a
 * page only when the confirmed record carries the offer. With no record of an
 * offer this returns the neutral label, which is true of everyone in the pack.
 */
export function ctaFor(id: PackId, facts: FactsForOffers): ResolvedCta {
  const { cta } = PACKS[id];
  const want = cta.offer;
  const offer = want ? (facts.freeOffers ?? []).find((o) => o.kind === want.kind) : undefined;
  const gated = cta.gated ?? [];
  const allowed = gated.filter((g) => facts[g.requires] === true).map((g) => g.label);
  const refused = [
    ...(want && !offer ? [want.label] : []),
    ...gated.filter((g) => facts[g.requires] !== true).map((g) => g.label),
  ];
  const terms = offer?.terms?.trim();
  return {
    primary: want && offer ? want.label : cta.primary,
    ...(terms ? { primaryTerms: terms } : {}),
    secondary: [...cta.secondary, ...allowed],
    banned: [...cta.banned, ...refused],
  };
}

/**
 * The packs whose phone call bar carries a Text link: those of the trades
 * /start offers. Kept apart from `cta.gated`, which also feeds the build prompt
 * and the quality check, so this changes what is drawn and nothing else.
 */
const CALL_BAR_TEXT_PACKS: ReadonlySet<PackId> = new Set(["trades_emergency", "trades_replacement", "auto_marine"]);

/** True when the call bar draws a Text link. Only on a recorded yes: INV-9. */
export function callBarTexts(id: PackId, facts: FactsForOffers): boolean {
  return CALL_BAR_TEXT_PACKS.has(id) && facts.acceptsTexts === true;
}

/**
 * The business_facts fields a section kind is written from. A section of a
 * listed kind has nothing true to say when none of its fields is populated, so
 * the planner drops it and the gate refuses it (pipeline-engineer wires both).
 * Kinds not listed are structural or written from the universal fields.
 *
 * `results` maps to nothing on purpose: no field records outcomes, verdicts or
 * recoveries, so a results section today can only be invented, and in law any
 * dollar figure also needs the MRPC 7.1 disclaimer. It stays out of every site
 * until a sourced field exists.
 */
export const SECTION_FACTS: Partial<Record<SectionKind, readonly (keyof BusinessFacts)[]>> = {
  availability: ["responsePromise"],
  pricing: ["priceRanges", "diagnosticFee"],
  fees: ["priceRanges"],
  financing: ["financing"],
  warranty: ["warranty"],
  gallery: ["gallery"],
  brands: ["brands"],
  showroom: ["hours"],
  specialties: ["specialties"],
  diagnostic_policy: ["diagnosticFee"],
  bios: ["people"],
  team: ["people"],
  insurance: ["insuranceAccepted"],
  results: [],
};

/**
 * Issue #307 follow-up: the packs whose home page has a place for the one
 * owner before and after pair (Foundation's pair, placed by the operator
 * promote) without a confirmed gallery job behind it. Each lists "gallery" in
 * its home order, just before reviews. The renderer adds that band to "/" only
 * when the pair is drawable (`pairPlaceFor`, `src/lib/render/html.ts`), so an
 * absent pair leaves no empty band. "gallery" stays out of each `required`
 * list: an optional pair never blocks photo readiness or publish.
 * trades_replacement is not here: its gallery band is planned from confirmed
 * jobs, as before. showroom_retail is (Sentry on #308): without a confirmed
 * job its plan has no gallery band, so an owner pair would otherwise have
 * nowhere to show.
 */
export const HOME_PAIR_PLACE_PACKS: ReadonlySet<PackId> = new Set<PackId>([
  "trades_emergency",
  "auto_marine",
  "professional_b2b",
  "medical_dental",
  "apparel_print",
  "showroom_retail",
]);

/**
 * Universal banned copy.
 *
 * Superlatives are unfalsifiable, therefore uninformative, therefore ignored by
 * a skeptical buyer. Specifics are falsifiable, therefore costly to fake,
 * therefore credible. Every one of these is a phrase that every competitor also
 * uses, which is what makes it worthless.
 */
export const UNIVERSAL_BANNED_COPY = [
  "quality workmanship",
  "competitive pricing",
  "fast, friendly service",
  "fully licensed and insured",
  "thousands of satisfied customers",
  "years of experience",
  "second to none",
  "one-stop shop",
  "attention to detail",
  "customer satisfaction is our",
  "we go above and beyond",
  "award-winning",
  "state-of-the-art",
  "industry-leading",
  "unbeatable",
  "peace of mind",
  "cutting edge",
  "top notch",
  "top-notch",
  "premier",
  "world-class",
  "world class",
  "trusted destination",
  "your trusted",
  "wide range of",
  "look no further",
  "we pride ourselves",
  "dedicated to providing",
  "committed to excellence",
];

/**
 * Section headings the generator may never emit.
 *
 * From the teardowns: the leaders write headings as the reader's question or
 * problem ("How much does it cost to hire a car accident attorney in Austin?",
 * "The pressure starts before you know your rights"). The nouns below are the
 * default set every template ships, they carry no information, and they are the
 * clearest single tell that a site came out of a builder.
 */
export const BANNED_HEADINGS = [
  "our services",
  "about us",
  "why choose us",
  "our process",
  "testimonials",
  "what we offer",
  "our work",
  "our team",
  "welcome",
  "contact us",
  "service areas",
  "faqs",
  "frequently asked questions",
];

/**
 * Offers that are prohibited or legally dangerous in home improvement.
 *
 * The floor everywhere is FTC Act section 5 (15 U.S.C. 45): a deceptive offer
 * is barred in every state. Michigan adds the rule below. A new state's
 * consumer protection and home improvement rules get reviewed by Brendan
 * before the first site there.
 *
 * R 338.1532(2) bars soliciting a contract by promising a bonus contingent on
 * the buyer displaying the dwelling or producing referrals, which makes yard
 * sign discounts and referral bounties, both extremely common roofing offers,
 * prohibited solicitations. Deductible absorption is a misrepresentation to the
 * insurer. Negotiating a claim on the homeowner's behalf for compensation is
 * unlicensed public adjusting.
 */
export const PROHIBITED_OFFERS: Array<{ pattern: RegExp; rule: string }> = [
  { pattern: /(pay|waive|cover|absorb)\s+(your\s+)?deductible/i, rule: "deductible absorption is a misrepresentation to the insurer" },
  { pattern: /no (money )?out of pocket/i, rule: "reads as deductible absorption" },
  { pattern: /(sign in your yard|yard sign discount|display your home|model home)/i, rule: "R 338.1532(2) prohibits bonuses contingent on displaying the dwelling" },
  { pattern: /refer a (friend|neighbor).{0,40}(\$|cash|bonus|credit)/i, rule: "R 338.1532(2) prohibits referral bonuses" },
  { pattern: /(we|our team) (will )?(handle|manage|negotiate|fight).{0,30}(insurance )?claim/i, rule: "negotiating a claim for compensation is unlicensed public adjusting" },
  { pattern: /meet (with )?(the |your )?adjuster/i, rule: "edges toward unlicensed public adjusting" },
];
