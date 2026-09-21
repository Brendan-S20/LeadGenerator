import { z } from "zod";
import { THEME_IDS } from "@/lib/design/themes";
import { PACK_IDS } from "@/lib/industry/packs";

/**
 * Structured output contracts for the generation pipeline.
 *
 * Models return zod-validated JSON, never free-form HTML. A parse failure is a
 * bug in the schema, not something to regex around. Most generated-quality
 * problems are schema problems: the model is filling a field we should not have
 * asked for, or we left room to invent where an enum belonged.
 */

/**
 * The section catalog. docs/06-conversion-standard.md.
 *
 * The model may only emit these kinds. It cannot invent a layout and it cannot
 * pass raw HTML. Which kinds appear, and in what order, comes from the industry
 * pack, because the ordering is driven by what the buyer is afraid of.
 */
export const SectionKind = z.enum([
  // universal
  "hero",
  "trust_bar",
  "services",
  "reviews",
  "process",
  "service_area",
  "faq",
  "cta",
  "about",
  "contact",
  "team",
  "summary",
  // trades
  "gallery",
  "pricing",
  "financing",
  "availability",
  "warranty",
  // showroom retail
  "catalog",
  "brands",
  "showroom",
  // auto and marine
  "specialties",
  "diagnostic_policy",
  "booking",
  // professional services
  "bios",
  "results",
  "fees",
  // medical and dental
  "insurance",
  "new_patient",
  "office",
]);
export type SectionKind = z.infer<typeof SectionKind>;

/**
 * Every claim carries the business_facts field it came from. The QA gate
 * rejects any claim whose source field is absent from the confirmed record.
 * This is the mechanism behind INV-9.
 */
export const Claim = z.object({
  text: z.string().min(1),
  sourceField: z.string().min(1),
});
export type Claim = z.infer<typeof Claim>;

/** A titled item. Services, process steps, and FAQ entries are all this shape. */
export const Item = z.object({
  title: z.string().min(1).max(90),
  text: z.string().max(400).optional(),
  /** Short qualifier rendered alongside: a price, a duration, a count. */
  meta: z.string().max(40).optional(),
  /**
   * Marks a question whose honest answer could send the reader to a competitor.
   *
   * From the teardowns: the two sites that separated from the pack in trades
   * both answer questions like "how many estimates should I get" and "how do I
   * hire a good contractor". That is the mechanism that makes every other claim
   * on the page credible, and it is what the other four are missing. Every
   * service page must carry at least one.
   */
  honest: z.boolean().default(false),
});
export type Item = z.infer<typeof Item>;

/**
 * A published review.
 *
 * Town and job type are required because they are the difference between
 * wisdom of crowds and wisdom of neighbors. In a small town, "Dale R.,
 * St. Clair Shores, metal roof, March 2025" is functionally a personal
 * recommendation, and national templates never render it.
 *
 * Reviews are NOT part of business_facts. They are Google-derived content under
 * a 30-day cache ceiling (INV-6), so they are passed to the renderer separately
 * and refreshed, never baked into a stored page version.
 */
export const Review = z.object({
  author: z.string().min(1).max(60),
  town: z.string().max(60).optional(),
  jobType: z.string().max(60).optional(),
  rating: z.number().int().min(1).max(5),
  date: z.string().max(20).optional(),
  body: z.string().min(1).max(900),
  platform: z.enum(["google", "yelp", "facebook", "owner_collected"]),
  ownerResponse: z.string().max(600).optional(),
});
export type Review = z.infer<typeof Review>;

/** A published price range. A bare number invites undercutting; a range with its drivers does not. */
export const PriceRange = z.object({
  label: z.string().min(1).max(70),
  low: z.number().int().positive(),
  high: z.number().int().positive(),
  unit: z.string().max(20).optional(),
  includes: z.string().max(200).optional(),
});
export type PriceRange = z.infer<typeof PriceRange>;

/** A before and after pair from a real job. Town caption is required. */
export const GalleryItem = z.object({
  caption: z.string().min(1).max(120),
  town: z.string().min(1).max(60),
  date: z.string().max(20).optional(),
  beforeSlot: z.string().optional(),
  afterSlot: z.string().optional(),
});
export type GalleryItem = z.infer<typeof GalleryItem>;

/** A person. The individual is the product in several packs. */
export const Person = z.object({
  name: z.string().min(1).max(70),
  role: z.string().max(70).optional(),
  credential: z.string().max(90).optional(),
  years: z.number().int().optional(),
  photoSlot: z.string().optional(),
  bio: z.string().max(500).optional(),
});
export type Person = z.infer<typeof Person>;

/** A single hard number for the trust bar. Verifiable or it does not belong. */
export const TrustSignal = z.object({
  value: z.string().min(1).max(40),
  label: z.string().min(1).max(50),
  sourceField: z.string().min(1),
});
export type TrustSignal = z.infer<typeof TrustSignal>;

export const Action = z.object({
  label: z.string().min(1).max(40),
  href: z.string(),
  kind: z.enum(["call", "text", "form", "booking", "anchor", "directions"]),
});
export type Action = z.infer<typeof Action>;

export const Section = z.object({
  kind: SectionKind,
  /**
   * Key takeaways, rendered as a card. Answers the page's question in the first
   * viewport for a reader who will not scroll, and is the shape that gets
   * quoted when a model summarizes the page.
   */
  takeaways: z.array(z.string().max(200)).max(5).default([]),
  /** Small uppercase label above the heading. Themes that use eyebrows render it. */
  eyebrow: z.string().max(24).optional(),
  heading: z.string().min(1).max(120),
  body: z.string().max(1200).optional(),
  claims: z.array(Claim).default([]),
  items: z.array(Item).max(8).default([]),
  bullets: z.array(z.string().max(200)).max(14).default([]),
  /** Typed payloads. A section uses at most one, matching its kind. */
  reviews: z.array(Review).max(6).default([]),
  prices: z.array(PriceRange).max(6).default([]),
  gallery: z.array(GalleryItem).max(8).default([]),
  people: z.array(Person).max(8).default([]),
  signals: z.array(TrustSignal).max(6).default([]),
  priceDrivers: z.array(z.string().max(120)).max(4).default([]),
  imageSlot: z.string().optional(),
  actions: z.array(Action).max(2).default([]),
});
export type Section = z.infer<typeof Section>;

export const SitePage = z.object({
  path: z.string().regex(/^\/[a-z0-9\-\/]*$/),
  title: z.string().min(1).max(70),
  metaDescription: z.string().min(50).max(160),
  sections: z.array(Section).min(1).max(14),
});
export type SitePage = z.infer<typeof SitePage>;

export const SitePlan = z.object({
  tone: z.enum(["plainspoken", "established", "premium", "technical"]),
  /**
   * The model's entire design authority: pick one theme, constrained to the set
   * the industry pack allows. It does not choose colors, type, or layout.
   * See docs/05-design-system.md section 1.
   */
  theme: z.enum(THEME_IDS),
  /** Which industry pack governs section order, required proof, and compliance. */
  pack: z.enum(PACK_IDS),
  pages: z
    .array(
      z.object({
        path: z.string(),
        title: z.string(),
        /** Short label for the menu. The page title is written for a search result. */
        navLabel: z.string().min(1).max(20),
        purpose: z.string(),
        sections: z.array(SectionKind).min(1),
      }),
    )
    // One page is a legitimate answer. A business we know four facts about gets
    // a short honest site, and forcing a three page minimum is an instruction to
    // invent two pages of material. Found by the bare-listing fixture.
    .min(1)
    .max(12),
});
export type SitePlan = z.infer<typeof SitePlan>;

/** The confirmed record. The only legitimate input to generation. ADR-0003. */
export const BusinessFacts = z.object({
  tenantId: z.string().uuid(),
  legalName: z.string(),
  displayName: z.string(),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  street: z.string().optional(),
  city: z.string().optional(),
  region: z.string().optional(),
  postalCode: z.string().optional(),
  serviceArea: z.array(z.string()).default([]),
  hours: z.record(z.string()).optional(),
  services: z.array(z.object({ name: z.string(), description: z.string().optional() })).default([]),
  description: z.string().optional(),
  differentiators: z.array(z.string()).default([]),
  yearFounded: z.number().int().optional(),
  licenses: z.array(z.object({ kind: z.string(), number: z.string().optional() })).default([]),

  /**
   * The named process.
   *
   * The strongest single idea found on any Michigan site in the teardown was a
   * named estimate process, and its own author failed to carry it onto their
   * service page. A name that appears in one place is a slogan. A name that
   * appears in the hero, the process section and every service page is a method,
   * and the QA gate enforces the difference.
   */
  methodology: z
    .object({
      name: z.string().min(2).max(40),
      promise: z.string().max(160).optional(),
      steps: z.array(z.object({ title: z.string().max(70), text: z.string().max(240).optional() })).min(3).max(6),
    })
    .optional(),

  /* Confirmed proof material. Everything here is owner-stated and verifiable. */
  insuranceLiability: z.string().optional(),
  certifications: z.array(z.string()).default([]),
  warranty: z.string().optional(),
  financing: z.string().optional(),
  responsePromise: z.string().optional(),
  diagnosticFee: z.string().optional(),
  jobsCompleted: z.number().int().optional(),
  priceRanges: z.array(PriceRange).default([]),
  priceDrivers: z.array(z.string()).default([]),
  people: z.array(Person).default([]),
  brands: z.array(z.string()).default([]),
  insuranceAccepted: z.array(z.string()).default([]),
  specialties: z.array(z.string()).default([]),
  gallery: z.array(GalleryItem).default([]),
});
export type BusinessFacts = z.infer<typeof BusinessFacts>;

/**
 * Live proof, kept separate from business_facts on purpose.
 *
 * Google-derived content may not be cached beyond 30 days (INV-6), so it is
 * never baked into a stored site version. The renderer receives it fresh.
 */
export const ProofFeed = z.object({
  averageRating: z.number().min(0).max(5).optional(),
  reviewCount: z.number().int().min(0).optional(),
  /** Displayed reviews. The FTC bars filtering by rating while implying representativeness. */
  reviews: z.array(Review).default([]),
  /**
   * Set at render time from the live fetch and never written to a file. A Maps
   * URI in a committed fixture is Google Maps Content at rest, which INV-21
   * forbids and `fixture-provenance.test.ts` fails the build over.
   */
  profileUrl: z.string().optional(),
  fetchedAt: z.string().optional(),
});
export type ProofFeed = z.infer<typeof ProofFeed>;
