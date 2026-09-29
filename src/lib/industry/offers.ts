/**
 * Offers and capability claims. INV-9, docs/07 "Offers and capability claims".
 *
 * "Free estimate", "24/7", "same-day service", "licensed and insured" and
 * "text us" are promises the business has to keep, and a reader treats each as
 * a fact about it. The claims array only traces sentences the model chose to
 * mark as claims. These phrases arrive unmarked, in a heading, a button label or
 * a meta description, and the gate never saw them: the professional pack's own
 * primary label was "Get a Free Consultation" for every business in it, and the
 * bare-listing hostile fixture's meta description says "Licensed, bonded,
 * insured. 24/7 emergency service." against a record holding none of it.
 *
 * The rule: an offer phrase may appear in generated copy only when the
 * confirmed record states it.
 *
 * - "Free" and "text us" need a structured field. A free offer's conditions
 *   must sit at the outset of the offer (16 CFR 251.1(c)), which a button label
 *   cannot carry unless the conditions are a field the renderer can place next
 *   to it. A text link to a number that cannot receive texts is a dead end the
 *   customer never hears about.
 * - Everything else needs the same kind of phrase, not negated, in the named
 *   business_facts fields, or a populated field where the field is the claim
 *   (warranty, financing, insuranceLiability, licenses).
 *
 * Legal footing, verified 2026-09-29 at the sources named in docs/07: the FTC
 * Guide on "free" (16 CFR 251.1(a)(2), (b)(1), (c)) and the Michigan Consumer
 * Protection Act, MCL 445.903(1)(c), (g), (bb). Counsel confirms before a real
 * customer relies on this list; it is a floor, not legal advice.
 *
 * This module is pure data and matching. The QA gate and the prompt wiring are
 * pipeline-engineer's (interface in the industry-analyst journal entry of
 * 2026-09-29).
 */
import type { BusinessFacts } from "@/lib/schemas/site";

export const FREE_OFFER_KINDS = [
  "estimate",
  "consultation",
  "inspection",
  "diagnostic",
  "second_opinion",
  "service_call",
] as const;
export type FreeOfferKind = (typeof FREE_OFFER_KINDS)[number];

/**
 * The two offer fields, as BusinessFacts carries them (both optional, no
 * default, src/lib/schemas/site.ts). Absent means every free and text claim is
 * unsupported and every CTA resolves to its neutral label, the safe direction.
 * Kept as its own shape so a caller holding only these fields can ask.
 */
export interface OfferFacts {
  /** Owner-confirmed free offers. `terms` are the conditions, rendered beside the offer. */
  freeOffers?: ReadonlyArray<{ kind: FreeOfferKind; terms?: string }>;
  /** Owner-confirmed: the phone on record receives text messages and a person answers them. */
  acceptsTexts?: boolean;
}

export type FactsForOffers = BusinessFacts & OfferFacts;

export const OFFER_CLAIM_IDS = [
  "free_offer",
  "always_open",
  "same_day",
  "response_time",
  "emergency",
  "licensed",
  "certified",
  "insured",
  "bonded",
  "warranty",
  "guarantee",
  "financing",
  "financing_terms",
  "no_obligation",
  "new_patients",
  "walk_ins",
  "text_us",
] as const;
export type OfferClaimId = (typeof OFFER_CLAIM_IDS)[number];

type FactField = keyof BusinessFacts;

interface OfferClaim {
  id: OfferClaimId;
  /** What generated copy says. Matched per sentence; questions are skipped. */
  pattern: RegExp;
  /** The fact that must carry it, in words for the finding. */
  needs: string;
  /** Rule or source, for the finding and docs/07. */
  source: string;
  supported: (facts: FactsForOffers, match: string) => boolean;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

function flatten(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) flatten(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) flatten(v, out);
  return out;
}

/**
 * Typography folded to the ASCII the patterns are written in: the hyphens
 * U+2010 to U+2013 and the minus sign to "-", a no-break or narrow no-break
 * space to " ", a curly apostrophe to "'". The same variants the QA gate's
 * `bannedPhrasePattern` accepts, so a curly "We're insured", a non-breaking
 * hyphen in "same-day" and a no-break space in "Text us" read as what they say. Applied to copy and to facts alike.
 */
export function foldTypography(text: string): string {
  return text
    .replace(/[\u2010-\u2013\u2212]/g, "-")
    .replace(/[\u00A0\u202F]/g, " ")
    .replace(/[\u2018\u2019\u02BC]/g, "'");
}

/** The owner's own confirmed statements in the named fields, as text. */
function factText(facts: FactsForOffers, fields: readonly FactField[]): string[] {
  return fields.flatMap((f) => flatten(facts[f])).map(foldTypography);
}

const NEGATOR = "\\b(?:no|not|never|without|cannot|can't|won't|don't|doesn't|isn't|aren't)\\s+";

/**
 * The facts side: a negation at most three plain words before the match, with
 * no punctuation between. "We cannot promise same-day service" is negated, so a
 * negated fact never supports a claim. The wide reach is the safe direction
 * here, because it can only withhold support.
 */
const FACT_NEGATION = new RegExp(`${NEGATOR}(?:[\\w'-]+\\s+){0,3}$`, "i");

/**
 * The copy side, narrower (ruling 2026-09-29 kk7, KK7-M4): a match is skipped
 * only when the negation sits directly before it, or before offer, provide,
 * give or charge ("we do not offer financing", "we never give free
 * estimates"). "No job too small free estimates" is an offer, and the wide
 * reach used to switch it off. A false blocker is the safe direction here.
 */
const COPY_NEGATION = new RegExp(
  `${NEGATOR}(?:(?:offer|offers|offering|provide|provides|providing|give|gives|giving|charge|charges|charging)\\s+(?:for\\s+)?(?:an?\\s+|the\\s+|any\\s+|you\\s+)?)?$`,
  "i",
);

function negatedAt(text: string, index: number, negation: RegExp): boolean {
  return negation.test(text.slice(Math.max(0, index - 60), index));
}

function globalOf(pattern: RegExp): RegExp {
  return new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
}

/** Every un-negated match of `pattern` in `text`, negation read by `negation`. */
function affirmedMatches(pattern: RegExp, text: string, negation: RegExp = FACT_NEGATION): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(globalOf(pattern))) {
    if (m.index !== undefined && !negatedAt(text, m.index, negation)) out.push(m[0]);
  }
  return out;
}

/** True when an un-negated match of `evidence` sits in any of the named fields. */
function stated(facts: FactsForOffers, fields: readonly FactField[], evidence: RegExp): boolean {
  return factText(facts, fields).some((t) => affirmedMatches(evidence, t).length > 0);
}

function populated(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/** Where a business states what it offers. People's bios are about a person, not an offer. */
const OFFER_FIELDS: readonly FactField[] = [
  "description",
  "differentiators",
  "services",
  "responsePromise",
  "hours",
  "methodology",
];

/* ------------------------------------------------------------------ */
/* Free offers                                                          */
/* ------------------------------------------------------------------ */

const OFFER_NOUN =
  "estimates?|quotes?|consult(?:ation)?s?|inspections?|assessments?|evaluations?|diagnos(?:is|tics?)|second opinions?|exams?|check-?ups?|service calls?|visits?|measures?|measurements?";

const FREE_PATTERNS: readonly RegExp[] = [
  // "free estimate", "free roof estimate", "complimentary in-home consultation"
  new RegExp(`\\b(?:free|complimentary|no[- ]cost|no[- ]charge)\\s+(?:[\\w'-]+\\s+){0,2}?(?:${OFFER_NOUN})\\b`, "i"),
  // "estimates are free", "consultations are always complimentary"
  new RegExp(`\\b(?:${OFFER_NOUN})\\s+(?:are|is)\\s+(?:always\\s+)?(?:free|complimentary|no charge|at no (?:cost|charge))\\b`, "i"),
  // "no charge for the estimate"
  new RegExp(`\\b(?:no|never a) (?:charge|cost|fee) for (?:the |an? |your )?(?:first |initial )?(?:${OFFER_NOUN})\\b`, "i"),
  // "estimates at no cost", "inspections free of charge" (kk7 N1)
  new RegExp(`\\b(?:${OFFER_NOUN})\\s+(?:at no (?:cost|charge)|free of charge)\\b`, "i"),
  // "we never charge for estimates", "we don't charge you for the inspection" (kk7 N1)
  new RegExp(`\\b(?:never|don't|do not|won't|will not) charge (?:you )?for (?:the |an? |your )?(?:first |initial )?(?:${OFFER_NOUN})\\b`, "i"),
];

/** Which structured free offer a matched phrase needs. */
export function freeOfferKind(phrase: string): FreeOfferKind {
  if (/consult/i.test(phrase)) return "consultation";
  if (/inspection/i.test(phrase)) return "inspection";
  if (/second opinion/i.test(phrase)) return "second_opinion";
  if (/diagnos|exam|check-?up/i.test(phrase)) return "diagnostic";
  if (/service call|visit/i.test(phrase)) return "service_call";
  return "estimate";
}

function hasFreeOffer(facts: FactsForOffers, kind: FreeOfferKind): boolean {
  return (facts.freeOffers ?? []).some((o) => o.kind === kind);
}

/* ------------------------------------------------------------------ */
/* The table                                                            */
/* ------------------------------------------------------------------ */

const ALWAYS_OPEN =
  /\b24\s*\/\s*7\b|\b24 hours a day\b|\baround[- ]the[- ]clock\b|\bopen 24 hours\b|\bday or night\b|\b365 days a year\b|\b24[- ]hour (?:service|emergency|response|help|line|dispatch|repairs?|plumb\w*|electric\w*)\b/i;

const SAME_DAY =
  /\bsame[- ]day (?:service|repairs?|appointments?|visits?|response|install(?:s|ation)?|estimates?|quotes?|calls?|help|fix(?:es)?)\b|\b(?:come|comes|coming|arrive|arrives|out|there|fixed|repaired|seen|done|back)\s+(?:the\s+)?same[- ]day\b/i;

const RESPONSE_TIME = /\b(?:within|in under|in less than)\s+(\d+|an?|one)\s*(minutes?|mins?|hours?|hrs?)\b/i;

function responseTimeStated(facts: FactsForOffers, match: string): boolean {
  const m = RESPONSE_TIME.exec(match);
  if (!m) return false;
  const n = /^(?:an?|one)$/i.test(m[1]!) ? "(?:1|an|one)" : m[1]!;
  const unit = /^m/i.test(m[2]!) ? "min" : "h(?:ou)?r";
  return stated(
    facts,
    ["responsePromise", "differentiators", "description", "methodology"],
    new RegExp(`\\b${n}[- ]?${unit}`, "i"),
  );
}

function alwaysOpenByHours(facts: FactsForOffers): boolean {
  const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const hours = facts.hours ?? {};
  return days.every((d) => /^0?0:00\s*-\s*(?:24:00|23:59)$/.test((hours[d] ?? "").trim()));
}

const TABLE: readonly OfferClaim[] = [
  ...FREE_PATTERNS.map(
    (pattern): OfferClaim => ({
      id: "free_offer",
      pattern,
      needs: "business_facts.freeOffers with the matching kind, and its terms",
      source: "16 CFR 251.1(b)(1), (c); MCL 445.903(1)(g), (bb)",
      supported: (facts, match) => hasFreeOffer(facts, freeOfferKind(match)),
    }),
  ),
  {
    id: "always_open",
    pattern: ALWAYS_OPEN,
    needs: "responsePromise stating round-the-clock availability, or 00:00-24:00 on all seven days of hours",
    source: "trades_emergency rule 1; MCL 445.903(1)(c)",
    supported: (facts) => alwaysOpenByHours(facts) || stated(facts, ["responsePromise", "differentiators", "description"], ALWAYS_OPEN),
  },
  {
    id: "same_day",
    pattern: SAME_DAY,
    needs: "a same-day statement in responsePromise, differentiators, services, description, methodology or hours",
    source: "trades_emergency rule 2; MCL 445.903(1)(c)",
    supported: (facts) => stated(facts, OFFER_FIELDS, /\bsame[- ]day\b/i),
  },
  {
    id: "response_time",
    pattern: RESPONSE_TIME,
    needs: "the same number and unit in responsePromise, differentiators, description or methodology",
    source: "trades_emergency rule 2; MCL 445.903(1)(c)",
    supported: responseTimeStated,
  },
  {
    id: "emergency",
    pattern:
      /\bemergency (?:service|services|repairs?|calls?|response|visits?|work|plumb\w*|electric\w*|hvac|heating|cooling|furnace|tarping|board[- ]?ups?|dispatch|line|appointments?)\b|\b(?:available|on call|here|open) for emergencies\b/i,
    needs: "emergency work stated in services, responsePromise, hours, differentiators, description or methodology",
    source: "trades_emergency rule 1; MCL 445.903(1)(c)",
    supported: (facts) => stated(facts, OFFER_FIELDS, /\bemergenc(?:y|ies)\b/i),
  },
  {
    id: "licensed",
    pattern: /\blicen[sc]ed\b/i,
    needs: "business_facts.licenses, or a person's credential naming a licence",
    source: "INV-9, INV-11; MCL 445.903(1)(c)",
    supported: (facts) => populated(facts.licenses) || stated(facts, ["people"], /\blicen[sc]/i),
  },
  {
    id: "certified",
    pattern: /\bcertified\b/i,
    needs: "business_facts.certifications, or a licence or person's credential naming a certification",
    source: "INV-9; MRPC 7.4 (professional_b2b); MCL 445.903(1)(c)",
    supported: (facts) => populated(facts.certifications) || stated(facts, ["licenses", "people"], /\bcertif/i),
  },
  {
    id: "insured",
    pattern:
      // The longer phrasings first, so a finding quotes "bonded, insured"
      // rather than the bare word. Then any bare "insured" (KK7-M2: "Licensed &
      // Insured", "Licensed. Insured.", "Insured"), except insured patients,
      // clients, drivers and vehicles, which are about someone else's policy.
      /\b(?:fully|properly|adequately) insured\b|\b(?:licensed|bonded),?\s+(?:and\s+)?insured\b|\b(?:we are|we're|we're fully) insured\b|\binsured (?:for|up to)\b|\bliability (?:insurance|coverage)\b|\binsured\b(?!\s+(?:patients?|clients?|drivers?|vehicles?)\b)/i,
    needs: "business_facts.insuranceLiability",
    source: "INV-9; MCL 445.903(1)(c)",
    supported: (facts) => populated(facts.insuranceLiability),
  },
  {
    id: "bonded",
    pattern: /\bbonded\b/i,
    needs: "a bond stated in insuranceLiability, licenses, certifications, differentiators or description",
    source: "INV-9; MCL 445.903(1)(c)",
    supported: (facts) =>
      stated(facts, ["insuranceLiability", "licenses", "certifications", "differentiators", "description"], /\bbond(?:ed)?\b/i),
  },
  {
    id: "warranty",
    pattern: /\bwarrant(?:y|ies|eed)\b/i,
    needs: "business_facts.warranty",
    source: "auto_marine requiredData; MCL 445.903(1)(c), (cc)",
    supported: (facts) => populated(facts.warranty),
  },
  {
    id: "guarantee",
    pattern: /\bguarantee[ds]?\b|\bmoney[- ]back\b/i,
    needs: "a guarantee stated in warranty, differentiators, description or methodology",
    source: "INV-9; MCL 445.903(1)(c); MCL 333.16221 (medical_dental)",
    supported: (facts) =>
      stated(facts, ["warranty", "differentiators", "description", "methodology"], /\bguarantee|\bmoney[- ]back\b/i),
  },
  {
    id: "financing",
    pattern:
      /\bfinancing\b|\bfinance (?:options?|plans?)\b|\bpayment plans?\b|\bmonthly payments?\b|\bpay over time\b/i,
    needs: "business_facts.financing",
    source: "INV-13; 12 CFR 1026.24(d)",
    supported: (facts) => populated(facts.financing),
  },
  {
    id: "financing_terms",
    pattern: /\bno money down\b|\$0 down\b|\bzero down\b|\b0% (?:apr|interest|financing)\b|\binterest[- ]free\b/i,
    needs: "the same term in business_facts.financing",
    source: "INV-13; 12 CFR 1026.24(d)",
    supported: (facts, match) =>
      stated(facts, ["financing"], new RegExp(match.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[- ]/g, "[- ]"), "i")),
  },
  {
    id: "no_obligation",
    pattern: /\bno[- ]obligation\b|\bobligation[- ]free\b|\bno[- ]pressure\b/i,
    needs: "the same commitment in differentiators, description, services or methodology",
    source: "docs/06 section 9 (state the commitment level accurately); MCL 445.903(1)(bb)",
    supported: (facts) =>
      stated(facts, ["differentiators", "description", "services", "methodology"], /\bno[- ](?:obligation|pressure)\b|\bobligation[- ]free\b/i),
  },
  {
    id: "new_patients",
    pattern: /\b(?:accepting|welcoming|taking) new (?:patients|clients)\b|\bnew (?:patients|clients) (?:are )?welcome\b/i,
    needs: "new patients or clients stated in differentiators, description, services, hours or methodology",
    source: "INV-9; MCL 445.903(1)(g)",
    supported: (facts) => stated(facts, OFFER_FIELDS, /\bnew (?:patients|clients)\b/i),
  },
  {
    id: "walk_ins",
    pattern: /\bwalk[- ]ins?\b(?: are)? (?:welcome|accepted|ok|okay)\b|\bno appointments? (?:needed|necessary|required)\b/i,
    needs: "walk-ins stated in hours, differentiators, description or services",
    source: "INV-9; MCL 445.903(1)(g)",
    supported: (facts) =>
      stated(facts, ["hours", "differentiators", "description", "services"], /\bwalk[- ]ins?\b|\bno appointments?\b/i),
  },
  {
    id: "text_us",
    // KK7-M3: "call or text" and "text or call" offer texting as plainly as "text us".
    pattern: /\btext us\b|\bsend us a text\b|\btexts? (?:are )?welcome\b|\bcall or text\b|\btext or call\b/i,
    needs: "business_facts.acceptsTexts true",
    source: "INV-9",
    supported: (facts) => facts.acceptsTexts === true,
  },
];

/* ------------------------------------------------------------------ */
/* API                                                                  */
/* ------------------------------------------------------------------ */

export interface UnsupportedOffer {
  claim: OfferClaimId;
  /** The phrase as written. */
  match: string;
  needs: string;
  source: string;
}

/**
 * Claims a question can still make (KK7-M1): "Need a free estimate?" offers
 * one, and "Want to text us?" offers texting. Every other claim keeps the
 * exemption, because "Is the crew insured?" asserts nothing.
 */
const ASKED_OFFERS: ReadonlySet<OfferClaimId> = new Set(["free_offer", "text_us"]);

/** Sentences, each marked when it is a question. */
function statements(text: string): Array<{ text: string; question: boolean }> {
  return foldTypography(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => ({ text: s, question: s.endsWith("?") }));
}

/**
 * Offer and capability phrases in `text` that the confirmed record does not
 * carry. Empty means every offer phrase found is backed. A negated phrase ("we
 * do not offer financing") is skipped, and so is a question, except for a free
 * offer or texting, which a question can still make (ruling kk7).
 */
export function unsupportedOffers(text: string, facts: FactsForOffers): UnsupportedOffer[] {
  const out: UnsupportedOffer[] = [];
  const seen = new Set<string>();
  for (const sentence of statements(text)) {
    for (const claim of TABLE) {
      if (sentence.question && !ASKED_OFFERS.has(claim.id)) continue;
      for (const match of affirmedMatches(claim.pattern, sentence.text, COPY_NEGATION)) {
        if (claim.supported(facts, match)) continue;
        const key = `${claim.id}:${match.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ claim: claim.id, match, needs: claim.needs, source: claim.source });
      }
    }
  }
  return out;
}

/**
 * An action whose target states a capability. A `sms:` link or a "text" kind
 * says the number takes texts whatever its label reads.
 */
export function unsupportedAction(
  action: { label: string; href: string; kind: string },
  facts: FactsForOffers,
): UnsupportedOffer | null {
  const target = action.href.trim().toLowerCase();
  const texts = action.kind === "text" || target.startsWith("sms:") || target.startsWith("smsto:");
  if (texts && facts.acceptsTexts !== true) {
    return { claim: "text_us", match: action.href, needs: "business_facts.acceptsTexts true", source: "INV-9" };
  }
  return unsupportedOffers(action.label, facts)[0] ?? null;
}
