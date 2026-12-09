import { z } from "zod";
import { THEME_IDS } from "@/lib/design/themes";
import { PACK_IDS } from "@/lib/industry/packs";
import { FREE_OFFER_KINDS } from "@/lib/industry/offers";
import { TOWN_EVIDENCE_LIMITS } from "./town-evidence-limits";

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
 * Where a review body came from. INV-22, review-body ruling of 2026-09-21.
 *
 * A proof feed may carry review text from exactly two places: text we invented
 * as a composite and label as invented, or text the owner supplied in writing
 * from their own records. The third member exists for the future consent-ledger
 * path and is structurally refused anywhere a fixture is loaded, because a
 * fixture is a development artifact with an indefinite life and Business Profile
 * Content may not have one.
 *
 * `platform` used to sit here and is gone. It was never a provenance claim and
 * it was standing in for one: three invented composites in the roofing fixture
 * were labelled `"platform": "google"`, which told the next reader that Google
 * held that text when we wrote it ourselves.
 */
export const REVIEW_PROVENANCE = ["invented_composite", "owner_supplied", "gbp_live"] as const;
export const ReviewProvenance = z.enum(REVIEW_PROVENANCE);
export type ReviewProvenance = z.infer<typeof ReviewProvenance>;

/**
 * Town and job type carry the weight here, because they are the difference
 * between wisdom of crowds and wisdom of neighbors. In a small town, "Dale R.,
 * St. Clair Shores, metal roof, March 2025" is functionally a personal
 * recommendation, and national templates never render it.
 *
 * Reviews are NOT part of business_facts. Live ones are Google-derived content
 * under a 30-day cache ceiling (INV-6), so they are passed to the renderer
 * separately and refreshed, never baked into a stored page version.
 */
const reviewBase = {
  author: z.string().min(1).max(60),
  town: z.string().max(60).optional(),
  jobType: z.string().max(60).optional(),
  rating: z.number().int().min(1).max(5),
  date: z.string().max(20).optional(),
  body: z.string().min(1).max(900),
  ownerResponse: z.string().max(600).optional(),
};

/**
 * Text we wrote. Every field in it is invented, including the author, the town,
 * the rating and the date, and nothing in it may be presented as measured.
 * Strict, so a stray `platform` or `fetchedAt` fails the parse rather than being
 * stripped in silence and re-appearing in the next hand edit.
 */
export const InventedReview = z
  .object({ provenance: z.literal("invented_composite"), ...reviewBase })
  .strict();
export type InventedReview = z.infer<typeof InventedReview>;

/** Text the owner supplied in writing from their own records. INV-22 case 2. */
export const OwnerSuppliedReview = z
  .object({
    provenance: z.literal("owner_supplied"),
    /** When the owner handed it over. The written supply is the artifact, per INV-14's pattern. */
    suppliedOn: z.string().max(20).optional(),
    ...reviewBase,
  })
  .strict();
export type OwnerSuppliedReview = z.infer<typeof OwnerSuppliedReview>;

/**
 * Live Business Profile content, reachable only through the consent ledger.
 *
 * `fetchedAt` survives on this variant alone, and is required on it, because it
 * is the only field the 30-day purge under INV-6 can key on. It asserts a
 * network event, so on text we invented or the owner typed there is nothing for
 * it to assert.
 */
export const GbpLiveReview = z
  .object({
    provenance: z.literal("gbp_live"),
    fetchedAt: z.string().min(4).max(30),
    ...reviewBase,
  })
  .strict();
export type GbpLiveReview = z.infer<typeof GbpLiveReview>;

export const Review = z.union([InventedReview, OwnerSuppliedReview, GbpLiveReview]);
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
  /**
   * Typed payloads follow. A section uses at most one, matching its kind.
   *
   * Retired. Ruling 2026-09-21b, backlog 10l: WRITE may not author review
   * content, an author, a town, a rating, a date, a body, on any surface, for
   * any business. A section of kind "reviews" survives as a placement marker
   * only, heading and eyebrow and nothing else; its content is filled at render
   * time from the `ProofFeed`, never from what the model returns here.
   *
   * The key stays in the shape, typed so only `undefined` parses, so a WRITE
   * response that still carries review-shaped content under it fails the parse
   * loudly instead of being silently stripped as an unrecognized field and
   * rediscovered, the way `platform` was, by the next person to look.
   */
  reviews: z.undefined(),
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

/**
 * The claims contract a generation was written and gated under (ADR-0026).
 * 1: today's contract, the model may state tenure and warranty terms and the
 * gate judges support. 2: those families are template-owned, rendered from the
 * record, and never stated in model copy. Absent means 1, in stored inputs and
 * in a fixture's handoff record, so every existing site parses and renders as
 * before. The API channel refuses to write 1.
 */
export const ClaimsContract = z.union([z.literal(1), z.literal(2)]);
export type ClaimsContract = z.infer<typeof ClaimsContract>;

/**
 * The owner-confirmed practice area of a professional business (PB1 option B,
 * docs/03 rulings kk22 PB1 and kk23 PB1b). It routes the sale and nothing
 * else: the sale hold refuses the areas in PRACTICE_AREAS_HELD_FROM_SALE and
 * releases the rest. It is not copy. The model never sees it (both prompts
 * omit ROUTING_ONLY_FACT_KEYS), no claim or trust signal may cite it, and it
 * supports no claim word or number in the gate. The values cover the
 * professional_b2b pack's examples (Law, Accounting, Insurance, Consulting,
 * Financial advice) plus bookkeeping, which the pack serves (the tallypine
 * sample) and which the counsel hold does not reach.
 */
export const PRACTICE_AREAS = ["law", "accounting", "bookkeeping", "insurance", "financial_advice", "consulting"] as const;
export const PracticeArea = z.enum(PRACTICE_AREAS);
export type PracticeArea = z.infer<typeof PracticeArea>;

/**
 * The practice areas the sale hold refuses until counsel confirms the MRPC item
 * and compliance registers the insurer and SEC 206(4)-1 rules (ruling kk22,
 * PB1). Every other area is released. A professional record with no practice
 * area confirmed is the platform's to hold, failing closed.
 */
export const PRACTICE_AREAS_HELD_FROM_SALE = ["law", "insurance", "financial_advice"] as const satisfies readonly PracticeArea[];

/**
 * Record keys that route a sale and are never a fact the site states: omitted
 * from the PLAN and WRITE prompts, never a claim source, never claim support.
 */
export const ROUTING_ONLY_FACT_KEYS = ["practiceArea"] as const;

/**
 * Issue #487: what the owner states about one town in the service area. It is
 * the only material a town page is built from (INV-15). The review is a
 * customer's words as the owner supplies them, never Google content (INV-6).
 */
export { TOWN_EVIDENCE_LIMITS };

export const TownEvidence = z.object({
  town: z.string().min(1).max(TOWN_EVIDENCE_LIMITS.town),
  job: z.string().min(1).max(TOWN_EVIDENCE_LIMITS.job),
  detail: z.string().min(1).max(TOWN_EVIDENCE_LIMITS.detail),
  review: z.object({
    author: z.string().min(1).max(TOWN_EVIDENCE_LIMITS.author),
    body: z.string().min(1).max(TOWN_EVIDENCE_LIMITS.review),
    rating: z.number().int().min(1).max(5),
  }),
  /**
   * Issue #487: one of the owner's own approved photos, from this town. Only
   * the id is kept; the photo is drawn when the page is served, and only while
   * it is approved, under a live grant and not held. `alt` is the photo's own
   * description at save time, kept only so the confirm step can name the photo
   * in words; it is never printed on the page.
   */
  photo: z.object({ mediaId: z.string().min(1).max(64), alt: z.string().min(1).max(300).optional() }).optional(),
});
export type TownEvidence = z.infer<typeof TownEvidence>;

/** The confirmed record. The only legitimate input to generation. ADR-0003. */
export const BusinessFacts = z.object({
  tenantId: z.string().uuid(),
  /**
   * SG1: this business is made up, for the public sample gallery. docs/03
   * INV-10, ruling 2026-09-29 (sprint kk). Every claim, checkout, billing,
   * publish, photo link, transactional and outbound path refuses a record
   * carrying it (`refuseSample` in ./sample), and the renderer draws the SG4
   * label from it rather than from copy. Absent on every real record, so a real
   * record's prompts and digests are unchanged by the field existing. It is
   * not a fact about the business, so no claim may cite it.
   */
  sample: z.boolean().optional(),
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

  /**
   * Offers and capabilities. INV-9, docs/07 "Offers and capability claims",
   * src/lib/industry/offers.ts.
   *
   * "Free" and "text us" are promises the business has to keep, so copy may
   * state one only when the owner confirmed it here. A free offer's `terms` are
   * its conditions, placed beside the offer (16 CFR 251.1(c)). `acceptsTexts`
   * says the phone on record takes texts and a person answers them.
   *
   * Both are optional with no default, on purpose, like `sample`: absent on a
   * record means no offer and no texts, and a record stored before the fields
   * existed parses to the same value it had. A `.default([])` here would add a
   * key to every parsed record, change `factsDigest` for every stored site and
   * make promote and the stock takedown refuse them as changed since
   * generation. Read them as `facts.freeOffers ?? []` and `=== true`.
   */
  freeOffers: z
    .array(z.object({ kind: z.enum(FREE_OFFER_KINDS), terms: z.string().max(160).optional() }))
    .optional(),
  acceptsTexts: z.boolean().optional(),

  /**
   * PB1 option B: the owner-confirmed practice area, for the sale hold only.
   * See PRACTICE_AREAS. Optional with no default, like `sample` and
   * `freeOffers`, so a stored record parses to the value it had and its
   * `factsDigest` is unchanged.
   */
  practiceArea: PracticeArea.optional(),

  /** Issue #487. Optional with no default, so a stored record's `factsDigest` is unchanged. */
  townEvidence: z.array(TownEvidence).max(30).optional(),
});
export type BusinessFacts = z.infer<typeof BusinessFacts>;

/** The record with every routing-only key removed: what a model may read. */
export function withoutRoutingFacts(facts: BusinessFacts): BusinessFacts {
  const out: Record<string, unknown> = { ...facts };
  for (const key of ROUTING_ONLY_FACT_KEYS) delete out[key];
  return out as BusinessFacts;
}

/**
 * What PLAN and WRITE may read: no routing keys, and no town evidence. Town
 * pages are composed from it directly, so the model never rewrites a job or
 * moves one town's story onto another page.
 */
export function forModel(facts: BusinessFacts): BusinessFacts {
  const out = withoutRoutingFacts(facts);
  delete out.townEvidence;
  return out;
}

/**
 * Live proof, kept separate from business_facts on purpose.
 *
 * Google-derived content may not be cached beyond 30 days (INV-6), so it is
 * never baked into a stored site version. The renderer receives it fresh.
 */
export const ProofFeed = z
  .object({
    averageRating: z.number().min(0).max(5).optional(),
    reviewCount: z.number().int().min(0).optional(),
    /**
     * Where the two aggregates came from. They follow the review bodies: when
     * real they are Google-authored aggregates under the 30-day rule and a
     * factual claim under INV-9, and in a fixture they are invented and marked.
     * Required whenever either aggregate is present, because a bare number on a
     * page is read as a measurement.
     */
    aggregateProvenance: ReviewProvenance.optional(),
    /** Displayed reviews. The FTC bars filtering by rating while implying representativeness. */
    reviews: z.array(Review).default([]),
    /**
     * Set at render time from the live fetch and never written to a file. A Maps
     * URI in a committed fixture is Google Maps Content at rest, which INV-21
     * forbids and `fixture-provenance.test.ts` fails the build over.
     */
    profileUrl: z.string().optional(),
    /** The fetch clock the 30-day purge keys on. Live content only. */
    fetchedAt: z.string().optional(),
  })
  .strict()
  .superRefine((feed, ctx) => {
    if ((feed.averageRating !== undefined || feed.reviewCount !== undefined) && !feed.aggregateProvenance) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["aggregateProvenance"],
        message:
          "A rating or a review count is a claim about the business and carries its own provenance. " +
          "Aggregates follow the review bodies: invented in a fixture and marked as invented, Business Profile Content when live. INV-22.",
      });
    }

    const live =
      feed.aggregateProvenance === "gbp_live" || feed.reviews.some((r) => r.provenance === "gbp_live");

    if (feed.fetchedAt !== undefined && !live) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fetchedAt"],
        message:
          "fetchedAt asserts a network fetch. Nothing in this feed is live, so no fetch happened. " +
          "Remove it rather than dating invented text.",
      });
    }

    if (feed.profileUrl !== undefined && !live) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["profileUrl"],
        message:
          "profileUrl points at a Business Profile surface and is set at render time from a live fetch. " +
          "A feed with no live content has nothing to link to. INV-21.",
      });
    }
  });
export type ProofFeed = z.infer<typeof ProofFeed>;

/**
 * The same feed, loaded in a fixture context, where live content is refused.
 *
 * A fixture is committed and has an indefinite life. Business Profile Content
 * may not: it is purged at 30 days, is never pinned, and never lands in a file
 * under `__fixtures__/`, `out/handoff/` or anything else on disk. So the
 * `gbp_live` path parses in production and cannot parse here, and the refusal
 * is structural rather than a convention someone has to remember. INV-21,
 * INV-22.
 */
export const FIXTURE_GBP_REFUSAL =
  "gbp_live content may not be loaded from a fixture. Live Business Profile content is purged at 30 days " +
  "and a committed fixture has an indefinite life, so this path exists only for the consent-ledger flow. INV-21, INV-22.";

export const FixtureProofFeed = ProofFeed.superRefine((feed, ctx) => {
  if (feed.aggregateProvenance === "gbp_live") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["aggregateProvenance"],
      message: FIXTURE_GBP_REFUSAL,
    });
  }
  feed.reviews.forEach((review, index) => {
    if (review.provenance === "gbp_live") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reviews", index, "provenance"],
        message: FIXTURE_GBP_REFUSAL,
      });
    }
  });
});
