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

import type { SectionKind } from "@/lib/schemas/site";
import type { ThemeId } from "@/lib/design/themes";

export const PACK_IDS = [
  "trades_emergency",
  "trades_replacement",
  "showroom_retail",
  "auto_marine",
  "professional_b2b",
  "medical_dental",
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
  /** Conversion actions, and label text this pack must never use. */
  cta: { primary: string; secondary: string[]; banned: string[] };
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
}

const UNIVERSAL_BANNED_CTA = ["Submit", "Contact Us", "Learn More", "Get Started", "Inquire"];

export const PACKS: Record<PackId, IndustryPack> = {
  /* ------------------------------------------------------------------ */
  trades_emergency: {
    id: "trades_emergency",
    label: "Trades, emergency and breakdown",
    coreFear: "Nobody will actually come out, and I am standing in water right now.",
    examples: ["Plumbing", "Drain cleaning", "Emergency HVAC", "Water damage", "Locksmith"],
    home: ["hero", "trust_bar", "availability", "services", "reviews", "service_area", "process", "faq", "cta"],
    cta: {
      primary: "Call Now",
      secondary: ["Text Us"],
      banned: [...UNIVERSAL_BANNED_CTA, "Request Information", "Schedule a Consultation"],
    },
    required: ["hero", "trust_bar", "availability", "reviews", "service_area"],
    words: { min: 275, target: 420, max: 745 },
    readingGrade: 7,
    themes: ["ironwood", "foundry"],
    imagery: "The real crew and real trucks at work. Never a model in a clean uniform.",
    rules: [
      "Availability is a stated promise from business_facts, never an implied 24/7 that is not true",
      "Response time claims come from the record, never invented",
    ],
    bannedCopy: ["fast, friendly service", "your satisfaction is our priority"],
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
      primary: "Get My Free Estimate",
      secondary: ["Call", "See Price Ranges"],
      banned: [...UNIVERSAL_BANNED_CTA, "Request Information"],
    },
    required: ["hero", "trust_bar", "gallery", "reviews", "pricing", "process", "service_area"],
    words: { min: 275, target: 500, max: 745 },
    readingGrade: 7,
    themes: ["ironwood", "heritage", "foundry"],
    imagery:
      "Before and after pairs from real local jobs, captioned with the town. This is the category's signature proof and stock cannot substitute for it.",
    rules: [
      "Michigan residential builders and M&A contractors render licensed name, license number, and a physical street address. R 338.1532(1)",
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
    themes: ["harbor", "foundry", "heritage"],
    imagery:
      "Wide interior photographs of the actual showroom, plus installed work in local homes. The showroom shot is the whole pitch.",
    rules: [
      "Hours, address, parking and what to bring are first-class content, not footer text",
      "Brand names carried appear prominently. These are the one logo type with a measured effect, because the buyer already recognizes them",
    ],
    bannedCopy: ["wide selection", "something for everyone", "unbeatable prices"],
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
    themes: ["ironwood", "foundry"],
    imagery: "Clean bays, named technicians, the actual shop. Clean bays signal competence and almost nobody shows them.",
    rules: [
      "The diagnostic fee is stated. Hiding it is the biggest call killer in this category",
      "Named technicians with credentials, because the fear is being lied to by an anonymous expert",
      "Advertised repair prices must reflect what will actually be charged",
    ],
    bannedCopy: ["honest mechanic", "we treat you like family", "guaranteed repair"],
  },

  /* ------------------------------------------------------------------ */
  professional_b2b: {
    id: "professional_b2b",
    label: "Professional services and B2B",
    coreFear:
      "I hire someone out of their depth for a high-stakes problem I cannot undo, and I do not know if I can afford them.",
    examples: ["Law", "Accounting", "Insurance", "Consulting", "Financial advice"],
    home: ["hero", "trust_bar", "services", "bios", "results", "reviews", "process", "fees", "faq", "cta"],
    cta: {
      primary: "Get a Free Consultation",
      secondary: ["Call", "See Our Fees"],
      banned: [...UNIVERSAL_BANNED_CTA, "Submit Inquiry"],
    },
    required: ["hero", "bios", "fees", "process"],
    words: { min: 400, target: 600, max: 900 },
    readingGrade: 8,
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
  },
};

export function pack(id: PackId): IndustryPack {
  return PACKS[id];
}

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
];
