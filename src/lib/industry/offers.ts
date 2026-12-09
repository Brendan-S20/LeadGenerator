import type { BusinessFacts, ClaimsContract } from "@/lib/schemas/site";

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
 * - Heritage, tenure and ownership (KK7-H, 2026-09-30): "since 1987", "25
 *   years in business", "family owned", "three generations", "veteran-owned",
 *   "award-winning". A year or a span needs `yearFounded` (the same year, or a
 *   span no longer than the years since it). Family, generations, ownership
 *   status and awards need the statement in description or differentiators
 *   (awards also in certifications). BusinessFacts has no structured field for
 *   any of them, so an owner who never wrote one has none of these claims.
 * - KK7-H's five open gaps (ruling 2026-09-30 kk11): bare spans ("for over 30
 *   years", "30+ years", "our 38th year", "since '87") are tenure; "Best of
 *   Warren 2024" is an award; generations of customers are not generations of
 *   the business and never support family ownership; a named award needs its
 *   name on record; an "owned" claim needs "owned" in the evidence.
 * - KK7-H close (ruling 2026-09-30 kk12): the bare span exemptions narrowed
 *   (F1 to F3); a finalist or nominee on record supports no win (F4); "30
 *   years of service", "in business 30 years", "Acme's 38th year" and "for
 *   generations" (H6); honors without the word award (A1); a lowercase award
 *   name after an award verb (A2); "since 87" (H7).
 * - KK7-H re-check (ruling 2026-09-30 kk13): a win anywhere in the sentence
 *   ends a nomination reading (F4b); a warranty participle holds only a plain
 *   count on record (F2b); spans before "in" or "on", opening a statement or
 *   closing one after serving or trusted (H6S); our, we and maintain before a
 *   named thing (H9); warranty work (H10); honors with winner and no year,
 *   platform honors, "voted Warren's favorite" (A3); a lowercase name before
 *   "award winner" (A4); warranty and guarantee terms held to the record (W1).
 * - KK14 backlog (ruling 2026-09-30 kk14): "yrs" and "yr" read as years
 *   everywhere (S1); nothing but punctuation or a year may follow a copy
 *   nomination (F4c); lifetime, a decade and the like are terms (W1b); a span
 *   closing after an -ing word, and the business's name as "our" (H11); of
 *   the Year, rated or ranked #1, platform honors, BBB grades, and a bare
 *   winner held to any award (A5).
 *
 * Legal footing, verified 2026-09-29 and 2026-09-30 at the sources named in
 * docs/07. The floor in every state is federal: FTC Act section 5 (15 U.S.C.
 * 45), the FTC Guide on "free" (16 CFR 251.1(a)(2), (b)(1), (c)), and the FTC
 * Endorsement Guides on an organization's name or seal (16 CFR 255.0(b)).
 * Michigan adds the Michigan Consumer Protection Act, MCL 445.903(1)(a), (c),
 * (g), (bb). A new state's consumer protection and home improvement rules get
 * reviewed by Brendan before the first site there. This list is a floor.
 *
 * This module is pure data and matching. The QA gate and the prompt wiring are
 * pipeline-engineer's (interface in the industry-analyst journal entry of
 * 2026-09-29).
 */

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
  // Accountancy titles (ruling 2026-10-01 kk27, KK27-T1, MCL 339.723).
  "licensed_title",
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
  // Heritage, tenure and ownership (ruling 2026-09-29 kk7, KK7-H).
  "tenure",
  "family_owned",
  "generations",
  "locally_owned",
  "independently_owned",
  "veteran_owned",
  "woman_owned",
  "minority_owned",
  "award",
  // Rank and honor words (ruling 2026-09-30 kk15, KK15-P2).
  "rank",
] as const;
export type OfferClaimId = (typeof OFFER_CLAIM_IDS)[number];

type FactField = keyof BusinessFacts;

interface OfferClaim {
  id: OfferClaimId;
  /** What generated copy says. Matched per sentence; questions are skipped unless `ASKED_CLAIMS` names the id. */
  pattern: RegExp;
  /** The fact that must carry it, in words for the finding. */
  needs: string;
  /** Rule or source, for the finding and docs/07. */
  source: string;
  /** `year` is the current calendar year, for tenure arithmetic; `context` is the sentence around the match. */
  supported: (facts: FactsForOffers, match: string, year: number, context: ClaimContext) => boolean;
}

/** The rest of the sentence a match sits in: a nomination word before or after an award name reads from it (KK12-F4). */
interface ClaimContext {
  before: string;
  after: string;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

/**
 * schemas/site.ts ROUTING_ONLY_FACT_KEYS, restated here because schemas/site.ts
 * imports this module's FREE_OFFER_KINDS at load, so a value import back would
 * be a cycle. `site-offers.test.ts` pins the two equal.
 */
export const ROUTING_ONLY_KEYS: readonly string[] = ["practiceArea"];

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
  return (
    text
      .replace(/[\u2010-\u2013\u2212]/g, "-")
      .replace(/[\u00A0\u202F]/g, " ")
      .replace(/[\u2018\u2019\u02BC]/g, "'")
      // KK14-S1: "yr", "yrs", "yr." and "yrs." read as year and years, once,
      // here, so every span, tenure and term pattern reads them. The period
      // goes with the abbreviation unless it also ends the sentence (the end
      // of the text, or a capital next), so "30 yrs. of service" stays one
      // statement and "1 yr. Call us" stays two.
      .replace(/\b(y)(r)(s?)\b(\.(?!\s*$|\s+[A-Z]))?/gi, (_m, y: string, r: string, s: string) =>
        `${y}${r === "R" ? "EAR" : "ear"}${s}`,
      )
      // KK19-F1c: "mos" and "mos." read as months, folded the same way.
      .replace(/\b(m)(os)\b(\.(?!\s*$|\s+[A-Z]))?/gi, (_m, m: string, os: string) => `${m}${os === "OS" ? "ONTHS" : "onths"}`)
  );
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

/** The same, with where each match starts, for the copy side's overlap check. */
function affirmedMatchesAt(pattern: RegExp, text: string, negation: RegExp): Array<{ text: string; index: number }> {
  const out: Array<{ text: string; index: number }> = [];
  for (const m of text.matchAll(globalOf(pattern))) {
    if (m.index !== undefined && !negatedAt(text, m.index, negation)) out.push({ text: m[0], index: m.index });
  }
  return out;
}

/** A regex source for a literal string. */
function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

/* ------------------------------------------------------------------ */
/* Heritage, tenure and ownership (KK7-H)                               */
/* ------------------------------------------------------------------ */

/**
 * Where an owner states heritage or ownership. The ruling names description and
 * differentiators only: a person's bio is about the person, and a service line
 * is not a statement about who owns the business.
 */
const HERITAGE_FIELDS: readonly FactField[] = ["description", "differentiators"];

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
  eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30, fortieth: 40, fiftieth: 50, sixtieth: 60,
  seventieth: 70, eightieth: 80, ninetieth: 90, hundredth: 100,
};

/** "25", "25+", "3rd", "twenty-five", "third" as a number; null when it is not one. */
function numberOf(word: string): number | null {
  const w = word.toLowerCase().trim();
  const digits = /^\d+/.exec(w);
  if (digits) return Number(digits[0]);
  const parts = w.split(/[- ]+/).filter((p) => p.length > 0);
  if (parts.length === 0) return null;
  let total = 0;
  for (const p of parts) {
    const n = NUMBER_WORDS[p];
    if (n === undefined) return null;
    total += n;
  }
  return total;
}

/** A count written in digits or words, one to ninety-nine. Longer words first. */
const CARDINAL =
  "\\d{1,3}|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|one|two|three|four|five|six|seven|eight|nine|ten";

/** "+" or "plus" after a count: "25+ years", "30-plus years". Read as "at least", like the bare count. */
const PLUS = "(?:\\s*\\+|\\s*-?\\s*plus)";

/** A span without its qualifier: "25 years", "25+ years", "three decades", "half a century". */
const SPAN_CORE = `(?:(?:${CARDINAL})${PLUS}?\\s*-?\\s*years?|(?:(?:${CARDINAL}|a)\\s+)?decades?|half a century|a quarter[- ]century|a quarter of a century|a century)`;

/** A span of time a business claims to have operated: "over 25 years", "25+ years", "three decades", "half a century". */
const SPAN = `(?:(?:over|more than|upwards of|nearly|almost|about|close to)\\s+)?${SPAN_CORE}`;

/** The same span, with its parts captured, to read a match back. */
const SPAN_PARSE = new RegExp(
  `(?:\\b(over|more than|upwards of|nearly|almost|about|close to)\\s+)?(?:\\b(${CARDINAL})${PLUS}?\\s*-?\\s*years?\\b|(?:\\b(${CARDINAL}|a)\\s+)?\\b(decades?)\\b|\\b(half a century|a quarter[- ]century|a quarter of a century|a century)\\b)`,
  "i",
);

/** Years claimed and whether the claim is "more than" (strict). Null when no span reads. */
function spanOf(match: string): { years: number; strict: boolean } | null {
  const m = SPAN_PARSE.exec(match);
  if (!m) return null;
  const [, qualifier, yearCount, decadeCount, decadeWord, century] = m as unknown as Array<string | undefined>;
  const strict = qualifier !== undefined && /^(?:over|more than|upwards of)$/i.test(qualifier);
  if (yearCount !== undefined) {
    const n = numberOf(yearCount);
    return n === null ? null : { years: n, strict };
  }
  if (decadeWord !== undefined) {
    // "decades" with no count is at least two of them.
    const n = decadeCount !== undefined ? numberOf(decadeCount) : /s$/i.test(decadeWord) ? 2 : 1;
    return n === null ? null : { years: n * 10, strict };
  }
  if (century !== undefined) {
    const phrase = century.toLowerCase();
    return { years: phrase.startsWith("half") ? 50 : phrase.includes("quarter") ? 25 : 100, strict };
  }
  return null;
}

/**
 * A stated founding year: "since 1987", "Est. 1987", "established in 1987",
 * "founded 1987", "opened our doors in 1987", "started in 1987". Not "homes
 * built since 1950", which dates the houses, not the business.
 */
const TENURE_YEAR =
  /(?<!\b(?:built|constructed|manufactured)\s)\b(?:since|est\.?|estd\.?|estab\.?|established|founded|opened(?: (?:our|its|the) doors)?|started)(?:\s+(?:in|back in))?\s+((?:19|20)\d{2})\b/i;

/** A stated founding decade: "since the 1980s", "since the '80s". */
const TENURE_DECADE = /\b(?:since|established in|founded in|opened in|started in)\s+the\s+(?:(19|20)(\d)0'?s|'?(\d)0s)\b/i;

/** "25 years in business", "over 25 years of experience", "three decades serving", "30 years and counting". */
const TENURE_SPAN_AFTER = new RegExp(
  `\\b${SPAN}\\s+(?:(?:of\\s+)?(?:combined\\s+|hands-on\\s+)?experience|in (?:business|the (?:business|trade|industry|field))|of (?:business|history|serving)|serving|and counting|strong)\\b`,
  "i",
);

/** "serving Macomb County for over 25 years", "in business for three decades", "been around for decades". */
const TENURE_SPAN_FOR = new RegExp(
  // Not "operating" or a bare "around": "a furnace operating for 15 years" is about the furnace.
  `\\b(?:serving|served|in business|been around|family[- ](?:owned|run|operated))\\b(?:\\s+[\\w.,'&-]+){0,6}?\\s+for\\s+${SPAN}\\b`,
  "i",
);

/** "our 25-year history", "a 30 year track record". */
const TENURE_SPAN_ADJ = new RegExp(
  `\\b(?:${CARDINAL})[- ]years?[- ](?:old (?:company|business|firm|shop)|history|track record|tradition|legacy)\\b`,
  "i",
);

/*
 * Bare spans (KK11-H1). "For over 30 years, Acme has fixed roofs", "Trusted
 * by Warren homeowners for 30 years", "30+ Years": no "in business" or
 * "serving" follows, and the reader still hears the business's age. The ruling:
 * match for, or over, more than or nearly, plus a span; N+ years; and bare
 * decades; unless old, life or a warranty noun follows, as kk12 narrowed it
 * (SPAN_EXEMPT_AFTER: "over 20 years old", "decades-old", "30 years of life").
 *
 * Three exemptions stand before the match, each narrower than any tenure
 * phrasing. A warranty participle directly before "for" ("labor is warrantied
 * for 2 years") holds only a plain count the warranty on record states
 * (KK13-F2b: the warranty rows did not hold "warrantied", "over" or
 * "decades" to the record, so the participle alone cannot). A named thing
 * with an age verb ("a furnace operating for
 * 15 years", "shingles rated for 50 years", "roofs that have lasted for
 * decades") is about the thing, which kk7's furnace case already pinned,
 * unless keep or help sits just before the thing (KK12-F3). Papers
 * with a keeping verb ("we keep your records for seven years") are a retention
 * period. The verb alone exempts nothing: "Operating for 30 years" and "we
 * have been running for 30 years" are the business, and they block.
 */

/** Things whose age a sentence states. Not people, not the business. */
const EQUIPMENT =
  "furnaces?|boilers?|heaters?|roofs?|shingles?|panels?|systems?|units?|engines?|motors?|outboards?|pumps?|appliances?|cars?|vehicles?|trucks?|boats?|cabinets?|windows?|gutters?|siding|pipes?|tanks?|batter(?:y|ies)|fixtures?|compressors?|condensers?|parts|equipment";

/** Papers a business keeps, and how long it keeps them: "records are kept for seven years". */
const RECORDS = "records?|receipts?|files?|returns?|documents?|copies|statements?|versions?";

/**
 * Rulings kk12 and kk13 narrowed the exemptions before a span.
 *
 * A warranty participle directly before "for" ("labor is warrantied for 2
 * years", "fully guaranteed for 5 years") is no longer in the pattern: the
 * bare row's support reads it (KK13-F2b), and it holds only for a plain count
 * that the warranty on record carries. "Guaranteed for over 30 years" and
 * "guaranteed for decades" are not warranty terms, and the warranty rows never
 * held "warrantied" to the record before kk13.
 *
 * A named thing with an age verb exempts nothing when keep, help or maintain
 * sits within four words before it (KK12-F3, KK13-H9): "keeping Macomb
 * furnaces running for 30 years" is the business keeping them. With a perfect
 * or past verb (has, have, had, was, were, lasted), our, we or us in the same
 * window cancels it too: "our roofs have lasted for decades" is the business,
 * "we install roofs that last for decades" is the roofs.
 */
const WARRANTY_PARTICIPLE = "warrantied|warranted|guaranteed";

const KEEPING_VERB = "keep|keeps|keeping|kept|help|helps|helping|maintain|maintains|maintaining|maintained";

const EQUIPMENT_AGE_NOW = "operating|running|lasts?|lasting|rated|installed|in use|in service";

const EQUIPMENT_AGE_PAST = "operating|running|lasting|rated|installed|in use|in service";

const SPAN_EXEMPT_BEFORE =
  `(?<!(?<!\\b(?:${KEEPING_VERB})(?:\\s+[\\w'-]+){0,3}\\s+)\\b(?:${EQUIPMENT})\\s+(?:that\\s+)?(?:(?:is|are)\\s+)?(?:${EQUIPMENT_AGE_NOW})\\s+(?:for\\s+)?)` +
  `(?<!(?<!\\b(?:${KEEPING_VERB}|our|we|us)(?:\\s+[\\w'-]+){0,3}\\s+)\\b(?:${EQUIPMENT})\\s+(?:that\\s+)?(?:(?:has|have|had|was|were)\\s+(?:been\\s+)?(?:${EQUIPMENT_AGE_PAST}|lasted)|lasted)\\s+(?:for\\s+)?)` +
  `(?<!\\b(?:${RECORDS})\\s+(?:(?:are|is|were|was|get|gets)\\s+)?(?:kept|retained|stored|archived|held|saved)\\s+(?:for\\s+)?)` +
  `(?<!\\b(?:keep|keeps|retain|retains|store|stores|archive|archives|save|saves)\\s+(?:(?:your|the|all|our|every|each)\\s+)?(?:${RECORDS})\\s+(?:for\\s+)?)`;

/**
 * What may follow a span and make it something other than the business's age
 * (ruling kk12, KK12-F1). "Old" only as the next word and not "old-" ("20
 * years old", "decades-old wiring"; not "old-fashioned"). "Life" or "lifespan"
 * and the nouns warranty, warranties, guarantee and guarantees within the next
 * three words, never across a comma and never as the start of a hyphenated
 * word ("30 years of life", "30 years of warranty coverage"; not "lifetime",
 * "lifelong", "life-long", "guaranteed", "warrantied"). "Last" exempts nothing:
 * "the last word in roofing" and "lasting quality" are the business. A
 * warranty noun followed by work, repair, service, jobs or claims is the
 * business's work, not a term (KK13-H10): "over 20 years of warranty work".
 */
const WARRANTY_WORK = "work|works|repair|repairs|service|services|jobs|claims";

const WARRANTY_NOUN = `(?:warranty|warranties|guarantee|guarantees)\\b(?!-)(?!\\s+(?:${WARRANTY_WORK})\\b)`;

const SPAN_EXEMPT_AFTER =
  "(?!(?:\\s+|\\s*-\\s*)old\\b(?!-))" +
  `(?!(?:[\\s-]+[\\w']+){0,2}[\\s-]+(?:${WARRANTY_NOUN}|(?:life|lifespan)\\b(?!-)))`;

const TENURE_SPAN_BARE = new RegExp(
  `${SPAN_EXEMPT_BEFORE}(?:\\bfor\\s+${SPAN}|\\b(?:over|more than|nearly|almost|upwards of|close to)\\s+${SPAN_CORE}|\\bcelebrating\\s+${SPAN}|\\b(?:${CARDINAL})${PLUS}\\s*-?\\s*years?|\\b(?:(?:${CARDINAL})\\s+)?decades)\\b${SPAN_EXEMPT_AFTER}`,
  "i",
);

const ORDINAL =
  "\\d{1,3}(?:st|nd|rd|th)|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ](?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|twentieth|thirtieth|fortieth|fiftieth|sixtieth|seventieth|eightieth|ninetieth|hundredth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth";

/*
 * Tenure wordings kk12 found unread (KK12-H6). A span followed by "of" is
 * tenure ("30 Years of Quality Roofing", "30 years of service", "a quarter
 * century of roofing") unless the noun after "of" is age, life, use, coverage,
 * warranty, guarantee or a records noun ("20 years of age", "30 years of
 * life", "3 years of books"). "In business" before a span is tenure too.
 * The four forms of KK13-H6S follow below.
 */
const SPAN_OF_EXEMPT = `age|life|lifespan|use|coverage|${WARRANTY_NOUN}|books|${RECORDS}`;

const TENURE_SPAN_OF = new RegExp(
  `${SPAN_EXEMPT_BEFORE}\\b${SPAN}\\s+of\\s+(?!(?:${SPAN_OF_EXEMPT})\\b(?!-))[\\w'-]+`,
  "i",
);

const TENURE_IN_BUSINESS = new RegExp(`\\bin business\\s+${SPAN}\\b`, "i");

/*
 * KK13-H6S, ruling 2026-09-30 (sprint kk13). qa.ts reads a trust signal as
 * one statement, value then label, so "30 years" / "in Warren" reads as "30
 * years in Warren". Four forms, each held to yearFounded as the span row is:
 * (a) a span followed by "in", not after last, lasts, lasted, lasting, every
 *     or rated within three words ("most roofs last 20 to 25 years in
 *     Michigan", "every 3 years in hard water"), nor where SPAN_EXEMPT_BEFORE
 *     holds;
 * (b) a span followed by "on";
 * (c) a span that opens a statement, after at most one of a, an, the or our,
 *     not where SPAN_EXEMPT_AFTER holds or "of" comes before an exempt noun;
 * (d) serving, served or trusted, up to four words, and a span that ends the
 *     statement ("Serving Warren 30 Years", "Trusted 30 years").
 * (b) and (c) are also held by a warranty count: a plain count of years that
 * the warranty on record states ("1 year on parts and labor" against a
 * warranty of "1 year on parts and labor for every repair we make").
 * Accepted false blocker, per the ruling: "15 years is a long life for a
 * furnace."
 */
const TENURE_SPAN_IN = new RegExp(
  `(?<!\\b(?:last|lasts|lasted|lasting|every|rated)(?:\\s+[\\w'-]+){0,2}\\s+)${SPAN_EXEMPT_BEFORE}\\b${SPAN}\\s+in\\b`,
  "i",
);

const TENURE_SPAN_ON = new RegExp(`\\b${SPAN}\\s+on\\b`, "i");

const TENURE_SPAN_OPENS = new RegExp(
  `^[\\s"'(*-]*(?:(?:a|an|the|our)\\s+)?${SPAN}\\b${SPAN_EXEMPT_AFTER}(?!\\s+of\\s+(?:${SPAN_OF_EXEMPT})\\b(?!-))`,
  "i",
);

const TENURE_SPAN_CLOSES = new RegExp(
  `\\b(?:serving|served|trusted)\\b(?:\\s+[\\w.,'&-]+){0,4}?\\s+${SPAN}\\s*[.!]?\\s*$`,
  "i",
);

/*
 * KK14-H11, two spans kk13's forms missed.
 * First, a span that ends the statement within four words of a word ending
 * in -ing: "Roofing Warren 30 years", "Fixing furnaces across Macomb 30
 * years". Not read after for (the bare row reads "for N years" with its own
 * warranty rule), after, within, in, under, each, per or than, nor within
 * three words of last, lasting, every or rated, nor where the named-thing
 * exemptions hold: "shingles lasting 30 years", "replacing filters every 3
 * years" and "replacing after 20 years" are not the business's age.
 * Second, the business's own name stands for "our" in the H9 window: "Acme
 * roofs have lasted for over 30 years" is the business when Acme is its name.
 * The name is the displayName's first word after a leading article, read by
 * the row's support, since a pattern cannot know it.
 */
const TENURE_SPAN_CLOSES_ING = new RegExp(
  `\\b[a-z]+ing\\b(?:\\s+[\\w.,'&-]+){0,4}?\\s+(?<!\\b(?:for|after|within|in|under|each|per|than)\\s+)(?<!\\b(?:last|lasts|lasted|lasting|every|rated)(?:\\s+[\\w'-]+){0,2}\\s+)${SPAN_EXEMPT_BEFORE}${SPAN}\\s*[.!]?\\s*$`,
  "i",
);

const TENURE_NAMED_THING = new RegExp(
  `\\b[\\w&.'-]+(?:\\s+[\\w'-]+){0,3}?\\s+(?:${EQUIPMENT})\\s+(?:that\\s+)?(?:(?:has|have|had|was|were)\\s+(?:been\\s+)?(?:${EQUIPMENT_AGE_PAST}|lasted)|lasted)\\s+(?:for\\s+)?${SPAN}\\b`,
  "i",
);

/** The business's name word: the displayName's first word after a leading article, lowercased. */
function nameWord(facts: FactsForOffers): string | null {
  const words = tokensOf(foldTypography(facts.displayName ?? "")).map((w) => w.toLowerCase());
  const rest = words.length > 1 && /^(?:the|a|an)$/.test(words[0]!) ? words.slice(1) : words;
  return rest[0] ?? null;
}

/**
 * The named-thing row (KK14-H11): blocks only when the business's name sits
 * in the four words before the thing, otherwise the thing's own age is read
 * as before; the span row supports it as usual.
 */
function namedThingSupported(facts: FactsForOffers, match: string, year: number): boolean {
  if (spanSupported(facts, match, year)) return true;
  const name = nameWord(facts);
  if (name === null) return true;
  const noun = new RegExp(`\\b(?:${EQUIPMENT})\\s+(?:that\\s+)?(?:has|have|had|was|were|lasted)\\b`, "i").exec(match);
  const window = tokensOf(match.slice(0, noun ? noun.index : 0)).slice(-4);
  return !window.some((w) => w.toLowerCase().replace(/'s?$/, "") === name);
}

/* ------------------------------------------------------------------ */
/* Warranty counts (KK13-H6S, F2b, W1)                                  */
/* ------------------------------------------------------------------ */

/** A term with a count: "1 year", "one year", "10-year", "12 months", "30-day". */
const TERM = new RegExp(`\\b(${CARDINAL})(?:\\s*-\\s*|\\s+)(years?|yrs?|months?|days?)\\b`, "gi");

/**
 * Terms with no count (KK14-W1b). "A decade", "decade-long" and "two decades"
 * read as years; a bare "decades" is its own term; "half a century" and "a
 * century" as years. "Lifetime", "lifelong", "for life" and "for the life
 * of" read as lifetime; "forever" and "permanent" as forever. Each needs the
 * same term on record: "lifetime warranty" against "1 year on parts and labor"
 * blocks.
 */
const DECADE_TERM = new RegExp(`\\b(?:(${CARDINAL}|a|one)\\s+)?decade(s?)(?:[- ]long)?\\b`, "gi");
const CENTURY_TERM = /\b(half a|a quarter(?:[- ]| of a )|a)\s*-?\s*century\b/gi;
const LIFETIME_TERM = /\b(?:lifetime|life-?long|for life|for the life of)\b/i;
const FOREVER_TERM = /\b(?:forever|permanent(?:ly)?)\b/i;

function termsOf(text: string): string[] {
  const out: string[] = [];
  const folded = foldTypography(text);
  for (const m of folded.matchAll(TERM)) {
    const n = numberOf(m[1]!);
    if (n !== null) out.push(`${n} ${m[2]!.toLowerCase().charAt(0)}`);
  }
  for (const m of folded.matchAll(DECADE_TERM)) {
    const n = m[1] !== undefined ? numberOf(m[1]) : m[2] ? null : 1;
    out.push(n === null ? "decades" : `${n * 10} y`);
  }
  for (const m of folded.matchAll(CENTURY_TERM)) {
    const w = m[1]!.toLowerCase();
    out.push(`${w.startsWith("half") ? 50 : w.includes("quarter") ? 25 : 100} y`);
  }
  if (LIFETIME_TERM.test(folded)) out.push("lifetime");
  if (FOREVER_TERM.test(folded)) out.push("forever");
  return out;
}

/**
 * The terms the warranty on record states: the `warranty` field, and any
 * description or differentiators string that says warrant or guarante.
 */
function warrantyTerms(facts: FactsForOffers): Set<string> {
  const sources = [
    ...factText(facts, ["warranty"]),
    ...factText(facts, ["description", "differentiators"]).filter((t) => /warrant|guarante/i.test(t)),
  ];
  return new Set(sources.flatMap(termsOf));
}

/**
 * A plain count of years, as F2b defines it: no over, more than, nearly,
 * almost, about, upwards of or close to, no + or plus, and not decades,
 * generations or a century. Null for anything else.
 */
function plainYears(match: string): number | null {
  const m = SPAN_PARSE.exec(match);
  if (!m || m[1] !== undefined || m[2] === undefined) return null;
  if (/\+|\bplus\b/i.test(m[0])) return null;
  return numberOf(m[2]);
}

/** A plain count of years in the copy that the warranty on record states. */
function warrantyCount(facts: FactsForOffers, match: string): boolean {
  const n = plainYears(match);
  return n !== null && warrantyTerms(facts).has(`${n} y`);
}

/** Every term a warranty or guarantee sentence states is on record (KK13-W1). */
function termsHeld(facts: FactsForOffers, sentence: string): boolean {
  const held = warrantyTerms(facts);
  return termsOf(sentence).every((t) => held.has(t));
}

/** "Now in our 38th year", "our twenty-fifth anniversary" (KK11-H1). */
const TENURE_ORDINAL = new RegExp(`\\bour\\s+(${ORDINAL})\\s+(?:year|anniversary)\\b${SPAN_EXEMPT_AFTER}`, "i");

/**
 * "Acme's 38th year", "the company's 25th anniversary" (KK12-H6): a possessive
 * before an ordinal year. Not a named thing's: "your furnace's 15th year" is
 * the furnace's age.
 */
const TENURE_ORDINAL_POSSESSIVE = new RegExp(
  `\\b(?!(?:${EQUIPMENT})(?:'s|')(?:\\s|$))[\\w&.-]+(?:'s|s')\\s+(${ORDINAL})\\s+(?:year|anniversary)\\b`,
  "i",
);

/** Time and unit words that make "since 45" a count, not a year (KK12-H7). */
const NOT_A_YEAR_AFTER =
  "minutes?|mins?|hours?|hrs?|seconds?|secs?|days?|weeks?|months?|years?|yrs?|am|pm|a\\.m\\.?|p\\.m\\.?|o'clock|degrees?|percent|%|miles?|mph|feet|foot|ft|inches|sq|square|dollars?|cents?|people|customers|homes|houses|jobs|units|times|psi|lbs?|pounds?|gallons?|of";

/**
 * A two-digit year (KK11-H1): "since '87", "est. '87", "Est. 87". After since,
 * established, founded, opened or started the apostrophe is required, except
 * after "since" or "founded in" with two digits from 30 to 99 and no time or
 * unit word after them (KK12-H7): "since 87" is a year, "since 10 this
 * morning" and "since 45 minutes ago" are not. After est. it is optional.
 */
const TENURE_YEAR_SHORT = new RegExp(
  `(?<!\\b(?:built|constructed|manufactured)\\s)\\b(?:(?:since|established|founded|opened|started)(?:\\s+(?:in|back in))?\\s+'|(?:est|estd|estab)\\.?\\s*'?|(?:since|founded in)\\s+(?=[3-9]\\d\\b(?![.:,]?\\d)(?!\\s*(?:${NOT_A_YEAR_AFTER})(?![\\w']))))(\\d{2})\\b(?!\\s*(?:%|percent))`,
  "i",
);

const ORDINAL_YEAR = new RegExp(`\\b(${ORDINAL})\\s+(?:year|anniversary)\\b`, "i");

/** "Our Nth year" or "Nth anniversary" needs N at most the current year minus yearFounded, which never overstates. */
function ordinalSupported(facts: FactsForOffers, match: string, year: number): boolean {
  const m = ORDINAL_YEAR.exec(match);
  const n = m ? numberOf(m[1]!) : null;
  return n !== null && facts.yearFounded !== undefined && n <= year - facts.yearFounded;
}

/** "Since '87" needs a yearFounded ending in 87. */
function shortYearSupported(facts: FactsForOffers, match: string): boolean {
  const m = TENURE_YEAR_SHORT.exec(match);
  return m !== null && facts.yearFounded !== undefined && facts.yearFounded % 100 === Number(m[1]);
}

/** A stated year must be the year on record. */
function yearSupported(facts: FactsForOffers, match: string): boolean {
  const m = TENURE_YEAR.exec(match);
  return m !== null && facts.yearFounded !== undefined && Number(m[1]) === facts.yearFounded;
}

/** A stated decade must contain the year on record. */
function decadeSupported(facts: FactsForOffers, match: string): boolean {
  const m = TENURE_DECADE.exec(match);
  if (!m || facts.yearFounded === undefined) return false;
  // "1980s" reads as 19 and 8; "'80s" as 8 alone, in the 1900s from '30s up and the 2000s below.
  const start =
    m[1] !== undefined ? Number(m[1]) * 100 + Number(m[2]) * 10 : (Number(m[3]) >= 3 ? 1900 : 2000) + Number(m[3]) * 10;
  return facts.yearFounded >= start && facts.yearFounded <= start + 9;
}

/**
 * A span may not exceed the current year minus the year on record. "Over N"
 * and "more than N" must be strictly less. "Nearly" and "about" are read as N,
 * so they block where the round number runs ahead of the record: a false
 * blocker is the safe direction.
 */
function spanSupported(facts: FactsForOffers, match: string, year: number): boolean {
  if (facts.yearFounded === undefined) return false;
  const span = spanOf(match);
  if (!span) return false;
  const held = year - facts.yearFounded;
  return span.strict ? span.years < held : span.years <= held;
}

/** The span row, or a plain count of years the warranty on record states (KK13-H6S (b), (c)). */
function spanOrWarranty(facts: FactsForOffers, match: string, year: number): boolean {
  return spanSupported(facts, match, year) || warrantyCount(facts, match);
}

const PARTICIPLE_BEFORE = new RegExp(`\\b(?:${WARRANTY_PARTICIPLE})\\s+$`, "i");

/**
 * The bare row. A warranty participle directly before "for" ("labor is
 * warrantied for 2 years", "fully guaranteed for 5 years") holds only a plain
 * count that the warranty on record states (KK13-F2b, H6S): "guaranteed for
 * over 30 years" and "guaranteed for decades" are the business's age.
 */
function bareSupported(facts: FactsForOffers, match: string, year: number, context: ClaimContext): boolean {
  if (spanSupported(facts, match, year)) return true;
  return /^for\s/i.test(match) && PARTICIPLE_BEFORE.test(context.before) && warrantyCount(facts, match);
}

const FAMILY =
  /\bfamily[- ](?:owned|run|operated)\b|\bfamily (?:business|company|firm|shop|operation)\b|\bowned (?:and (?:operated|run) )?by (?:(?:the|one|a|our) )?(?:[\w'-]+ ){0,2}?family\b/i;

const RELATION =
  /\b(?:father|dad|mother|mom)[- ](?:and|&|n)[- ](?:sons?|daughters?)\b|\b(?:husband|wife)[- ](?:and|&)[- ](?:wife|husband)\b|\bmom[- ](?:and|&|n)[- ]pop\b/i;

const GENERATION_COUNT =
  "\\d{1,2}(?:st|nd|rd|th)?|two|three|four|five|six|seven|second|third|fourth|fifth|sixth|seventh";

/**
 * The people a business serves (KK11-H3). "Three generations of Warren
 * families" is how long the customers have come, not who owns the shop. Not
 * "family" or a bare "owners": "three generations of the Dobry family" and
 * "three generations of owners" are the business.
 */
const CUSTOMER_NOUNS =
  "customers|families|homeowners|home owners|boat owners|car owners|pet owners|clients|patients|residents|neighbou?rs|households|homes|drivers|boaters|businesses|patrons";

/** " of Warren families": up to three words, none a verb or joiner that would start a new clause. */
const CUSTOMER_TAIL = `(?:\\s+(?:the\\s+)?(?:(?!(?:serving|served|who|that|and|for|in|to|with|since)\\b)[\\w.'&-]+\\s+){0,3}?(?:${CUSTOMER_NOUNS})\\b)`;

/**
 * "For generations" is a generations claim (KK12-H6): "a trusted name for
 * generations" says the business has lasted that long. "For generations of
 * homeowners" is about the customers, like "generations of homeowners".
 */
const GENERATIONS = new RegExp(
  `\\b(?:(?:${GENERATION_COUNT}|multiple|several|many)[- ]generations?(?:\\s+of${CUSTOMER_TAIL})?|multi-?generational)\\b|\\bfor generations\\b(?:\\s+of${CUSTOMER_TAIL})?|\\bgenerations of\\b${CUSTOMER_TAIL}?`,
  "i",
);

/** A generation phrase about customers: "generations of homeowners", "three generations of Warren families". */
function customerGenerations(phrase: string): boolean {
  return new RegExp(`\\bof\\b.*\\b(?:${CUSTOMER_NOUNS})\\b`, "i").test(phrase);
}

/** The count a generation phrase states, or null for "several", "multi-generational", "generations of". */
function generationCount(phrase: string): number | null {
  const m = new RegExp(`\\b(${GENERATION_COUNT})[- ]generation`, "i").exec(phrase);
  return m ? numberOf(m[1]!) : null;
}

/**
 * A counted claim needs the same count on record; an uncounted one needs any
 * generation statement. A claim about the business ("third-generation",
 * "three generations of roofers") never takes customer generations as
 * evidence (KK11-H3). A claim about customers takes either: a third-generation
 * business has served generations of homeowners, and the owner's own "served
 * three generations of Warren families" supports the same line in copy.
 */
function generationsSupported(facts: FactsForOffers, match: string): boolean {
  const all = factText(facts, HERITAGE_FIELDS).flatMap((t) => affirmedMatches(GENERATIONS, t));
  const evidence = customerGenerations(match) ? all : all.filter((e) => !customerGenerations(e));
  if (evidence.length === 0) return false;
  const n = generationCount(match);
  return n === null || evidence.some((e) => generationCount(e) === n);
}

const LOCALLY_OWNED = /\blocally[- ](?:owned|operated)\b|\bowned (?:and (?:operated|run) )?locally\b/i;

const INDEPENDENTLY_OWNED = /\bindependently[- ](?:owned|operated)\b/i;

const VETERAN_OWNED =
  /\b(?:(?:service[- ])?disabled[- ])?veteran[- ](?:owned|run|operated|led)\b|\bowned (?:and (?:operated|run) )?by (?:(?:a|an|two|three) )?(?:[\w.'-]+ ){0,3}?veterans?\b/i;

const WOMAN_OWNED =
  /\b(?:wom[ae]n|female)[- ](?:owned|run|operated|led)\b|\bowned (?:and (?:operated|run) )?by (?:(?:a|an|two|three) )?(?:[\w.'-]+ ){0,2}?(?:wom[ae]n|female)\b/i;

const MINORITY_OWNED =
  /\b(?:minority|black|african[- ]american|latin[aox]|latinx|hispanic|asian(?:[- ]american)?|native(?:[- ]american)?|indigenous|tribal(?:ly)?|arab(?:[- ]american)?|immigrant|lgbtq?\+?|lgbt|queer)[- ](?:owned|run|operated|led)\b/i;

/**
 * An ownership or status statement on record supports the claim, with one
 * condition (KK11-H5): a claim that says "owned" needs "owned" in the evidence.
 * "Veteran-led" or "woman-led" is who runs the work, not who holds the
 * business, and "family run" is not "family owned". A claim that says run,
 * operated or led takes any statement of the status, "owned" included.
 */
function statusSupported(
  facts: FactsForOffers,
  match: string,
  evidence: RegExp,
  also: (e: string) => boolean = () => true,
): boolean {
  const owned = /\bowned\b/i.test(match);
  return factText(facts, HERITAGE_FIELDS).some((t) =>
    affirmedMatches(evidence, t).some((e) => (!owned || /\bowned\b/i.test(e)) && also(e)),
  );
}

/** "Veteran-owned" needs a veteran ownership statement; "service-disabled" needs "disabled" on record too. */
function veteranSupported(facts: FactsForOffers, match: string): boolean {
  const disabled = /\bdisabled\b/i.test(match);
  return statusSupported(facts, match, VETERAN_OWNED, (e) => !disabled || /\bdisabled\b/i.test(e));
}

/** The matched phrase itself, with hyphens and spaces interchangeable, as evidence. */
function phraseOf(match: string): RegExp {
  const body = match
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\band\b|&/gi, "(?:and|&)")
    .replace(/[- ]+/g, "[- ]+");
  return new RegExp(`(?<!\\w)${body}(?!\\w)`, "i");
}

const AWARD_VERB =
  "won|wins|received|receiving|earned|recipients? of|winners? of|awarded|hono(?:u)?red with|recogni[sz]ed with|presented with";

/**
 * Any claim to an award: "award-winning", "won the 2023 Super Service Award",
 * "2023 Angi Super Service Award winner", "Angi Super Service Award", and any
 * other "award", longest phrasing first so a finding quotes the phrase rather
 * than the bare word. The words before a bare "award" never include a
 * negator, so "we have no awards" still reads as negated (kk7).
 */
/** A year after the award: "Super Service Award, 2023", "Award winner (2023)", "the award in 2023". */
const AWARD_YEAR_AFTER = "(?:,?\\s+(?:in\\s+)?\\(?(?:19|20)\\d{2}\\b\\)?)?";

const AWARD = new RegExp(
  `\\baward[- ]winning\\b|\\b(?:${AWARD_VERB})\\s+(?:[\\w'&.,-]+\\s+){0,6}?awards?\\b${AWARD_YEAR_AFTER}|\\b(?:(?!(?:no|not|never|without|cannot|can't|won't|don't|doesn't|isn't|aren't)\\b)[\\w'&.-]+\\s+){0,6}?awards?(?![- ]winning)(?:[- ](?:winners?|recipients?))?\\b${AWARD_YEAR_AFTER}`,
  "i",
);

/** Poll and list honors, which are awards without the word. */
const VOTED =
  /\bvoted (?:the )?(?:[\w.&-]+(?:'s|s')\s+)?(?:#\s?1|number one|best|top|favou?rite|most)\b|\b(?:reader|people|viewer|consumer|community)(?:'?s'?)? choice\b|\bbest of houzz\b|\bhall of fame\b/i;

/**
 * "Best of" a place and a year (KK11-H2): "Recognized as Best of Warren 2024",
 * "Best of Macomb County, 2024", "2024 Best of Warren". A local honor names who
 * gave it and when, like any award. With no year, "Best of Warren winner"
 * (KK12-A1): the winner word makes it the honor and not a phrase.
 */
const BEST_OF =
  /\bbest of\s+(?:the\s+)?(?:(?!(?:since|for|from|through|until)\b)[\w.'&-]+,?\s+){1,4}?\(?(?:19|20)\d{2}\b|\b(?:19|20)\d{2}\s+best of\s+(?:the\s+)?[\w.'&-]+(?:\s+(?:county|township|city|area|shores|heights|hills|park|woods|farms))?\b|\bbest of\s+(?:the\s+)?(?:(?!(?:since|for|from|through|until)\b)[\w.'&-]+\s+){1,4}?(?:winners?|recipients?|honorees?)\b/i;

/*
 * Honors without the word award (KK12-A1): "Warren's Best Roofer 2024", "Top
 * Rated Roofer in Warren 2024", "Named Best in Warren 2024", "#1 Roofer
 * 2024", and a capitalized name with a winner word and a year, "2023 Angi Super
 * Service winner". A lead word (best, top rated, #1) and a year a few words on
 * make a dated honor; plain copy with a year ("our best work in 2024", "best
 * for homes built after 1990", "our best season was 2024") is not one, because
 * a clause word stops the run and the year may not follow in, since, after and
 * the like. The year has to end the phrase or come before winner, award, by or
 * from, so "best price under 2000 dollars" is not one either.
 */
const HONOR_LEAD = "best|top[- ]rated|highest[- ]rated|top|number one|favou?rite|most trusted";
const HONOR_STOP =
  "we|our|you|your|us|it|is|are|was|were|be|been|has|have|had|will|would|can|could|since|before|after|until|till|through|during|from|by|when|if|than|because|so|but";
const HONOR_YEAR_NOT_AFTER = "in|since|before|after|by|until|till|from|through|during|to|around|circa|about|than|under|over";
const HONOR_BEST = new RegExp(
  `(?:\\b[\\w.&-]+(?:'s|s')\\s+)?(?:\\b(?:${HONOR_LEAD})|#\\s?1)\\s+(?:(?!(?:${HONOR_STOP})\\b)[\\w.'&-]+,?\\s+){0,4}?(?<!\\b(?:${HONOR_YEAR_NOT_AFTER})\\s+)\\(?(?:19|20)\\d{2}\\)?(?=\\s*(?:$|[.,;:!?)\\]&]|(?:winners?|recipients?|honorees?|awards?|by|from|and)\\b))`,
  "i",
);

/**
 * A capitalized name, one to five words, then winner, recipient or honoree,
 * with or without a year (KK12-A1, KK13-A3): "2023 Angi Super Service winner",
 * "Five-time Angi Super Service winner", "Proud Angi Super Service recipient".
 * And the word first: "Winner, Angi Super Service 2023". Case-sensitive on
 * purpose, so a lowercase "winner" in plain copy is not a name.
 */
const CAP_WORD = "[A-Z0-9][\\w'&.-]*";
const WINNER_WORD = "(?:[Ww]inners?|WINNERS?|[Rr]ecipients?|RECIPIENTS?|[Hh]onorees?|HONOREES?)";
const HONOR_WINNER = new RegExp(
  `\\b(?:(?:19|20)\\d{2}\\s+)?(?:${CAP_WORD}\\s+){1,5}?${WINNER_WORD}\\b(?:,?\\s+\\(?(?:19|20)\\d{2}\\b\\)?)?|\\b(?:[Ww]inner|WINNER|[Rr]ecipient|RECIPIENT|[Hh]onoree|HONOREE)(?:[,:]|\\s+of(?:\\s+the)?)\\s+${CAP_WORD}(?:\\s+${CAP_WORD}){0,5}`,
);

/**
 * Platform honors a business can only hold by being given them, named without
 * "award" or "winner" (KK13-A3, past the ruling's two fixes, which do not reach
 * them): "HomeAdvisor Elite Service 2024", "Thumbtack Top Pro", "Angi Super
 * Service 2023". A listing on the platform is not read: "find us on
 * HomeAdvisor" names no honor.
 */
const PLATFORM_HONOR =
  /\b(?:home ?advisor)\s+(?:elite service|top rated|most trusted)\b(?:,?\s+\(?(?:19|20)\d{2}\b\)?)?|\bthumbtack\s+top\s+pro\b(?:,?\s+\(?(?:19|20)\d{2}\b\)?)?|\bangi(?:e'?s list)?\s+super\s+service\b(?!\s+awards?\b)(?:,?\s+\(?(?:19|20)\d{2}\b\)?)?|\bnextdoor\s+(?:neighborhood\s+)?fave\b(?:,?\s+\(?(?:19|20)\d{2}\b\)?)?/i;

/*
 * KK14-A5, rankings and honors without award words. Structural rules where
 * one fits, rather than more list entries:
 * - "<role> of the Year" is an award, with or without a place or a year:
 *   "Warren Chamber Business of the Year", "Macomb Business of the Year
 *   2023", "Contractor of the Year". The role noun keeps "time of the year"
 *   and "the busiest season of the year" out. The name is the capitalized run
 *   before the role, read by the row's support from the sentence.
 * - Rated, ranked or voted, then #1, number one, best or top, with a
 *   possessive of up to three words between: "Rated #1 roofer in Warren",
 *   "Voted Macomb County's best". Held to the same words on record, stricter
 *   than the poll row, which takes any poll honor.
 * - A platform honor: an honor word (top-rated, highest-rated, elite,
 *   preferred, premier, most trusted, top pro, super service, #1) within three
 *   words before "on" a review or listing platform ("Top-rated on Angi",
 *   "Elite Service Provider on HomeAdvisor"), or the platform's own "Top N"
 *   ("Yelp Top 100"). "Find us on HomeAdvisor" names no honor.
 * - A BBB letter grade needs the same grade on record: "BBB A+ rated".
 * - A winner word with no name left ("Proud Winner", "Named Winner", "Voted
 *   Winner") is held to any award on record, as "award-winning" is; "Every
 *   Winner Gets A Free Hat" is not a claim about the business.
 */
const HONOR_ROLE =
  "small business|family business|business|company|contractor|roofer|plumber|electrician|remodell?er|builder|dealer|shop|firm|provider|pro|technician|installer|mechanic|dentist|agent|employer|vendor|supplier";

const OF_THE_YEAR = new RegExp(`\\b(?:${HONOR_ROLE})\\s+of\\s+the\\s+year\\b(?:,?\\s+\\(?(?:19|20)\\d{2}\\b\\)?)?`, "i");

const RANK_WORD = "#\\s?1\\b|number one\\b|no\\.\\s?1\\b|best\\b|top\\b";

const RANKED = new RegExp(
  `\\b(?:rated|ranked|voted)\\s+(?:the\\s+)?(?:(?:[\\w.&-]+\\s+){0,2}[\\w.&-]+(?:'s|s')\\s+)?(?:${RANK_WORD})(?:\\s+(?!(?:${HONOR_STOP})\\b)[\\w'&.-]+){0,4}`,
  "i",
);

const PLATFORM = "angi|angie'?s list|home ?advisor|thumbtack|yelp|google|houzz|nextdoor|porch|bark|facebook|bbb|better business bureau";

/** The review platforms, as a regex source: A5's list and Trustpilot (KK16-P3b reads it in qa.ts). */
export const REVIEW_PLATFORM_SOURCE = `${PLATFORM}|trustpilot`;

const PLATFORM_RANK = new RegExp(
  `(?:\\b(?:top[- ]rated|highest[- ]rated|best[- ]rated|elite|preferred|premier|most trusted|top pro|super service)|#\\s?1)(?:\\s+[\\w&'-]+){0,2}?\\s+on\\s+(?:${PLATFORM})\\b|\\b(?:${PLATFORM})(?:'s)?\\s+top\\s+\\d{1,3}\\b`,
  "i",
);

/**
 * KK16-P2a: a BBB grade in either order anywhere in a sentence that names the
 * BBB ("A+ BBB rating", "Rated A+ by the BBB", "BBB A+ rated"). A grade is a
 * letter with + or -, or a bare letter after rated, rating, grade, graded, of,
 * an or BBB, or before rating, grade or rated, so the article in "A BBB
 * accredited business" is not a grade.
 */
const BBB_NAME = "(?:BBB|Better Business Bureau)";
const BBB_LETTER =
  "(?:(?<![\\w])[A-F][+-](?![\\w+-])|(?<=\\b(?:[Rr]ated|[Rr]ating|[Gg]rade|[Gg]raded|of|an|BBB)\\s)[A-F](?![\\w+-])|(?<![\\w])[A-F](?=\\s+(?:[Rr]ating|[Gg]rade|[Rr]ated)\\b))";
const BBB_GRADE = new RegExp(`\\b${BBB_NAME}[^.!?]*?(${BBB_LETTER})|(${BBB_LETTER})[^.!?]*?\\b${BBB_NAME}\\b`);

const AWARD_FIELDS: readonly FactField[] = ["description", "differentiators", "certifications"];

const YEAR_TOKEN = /^(?:19|20)\d{2}$/;

/** Words that open an award phrase without naming it: "the", "our", "proud", "see". */
const AWARD_LEAD = new Set([
  "a", "an", "the", "our", "my", "your", "their", "its", "his", "her", "this", "that", "these", "those",
  "see", "view", "proud", "proudly", "every", "each", "any", "all",
]);

/**
 * Words that end a lowercase name run before "award winner" (KK13-A4): "we are
 * award winners" names nothing, "super service award winner" names "super
 * service".
 */
const CLAUSE_STOP = new Set([
  "i", "we", "us", "you", "they", "them", "it", "he", "she", "is", "are", "am", "was", "were", "be", "been",
  "being", "has", "have", "had", "and", "or", "but", "also", "now", "still", "again", "twice", "once",
]);

/** Words that describe an award without naming it: "an industry award", "multiple local awards". */
const AWARD_GENERIC = new Set([
  "local", "industry", "national", "regional", "state", "top", "major", "prestigious", "recent", "many",
  "multiple", "several", "numerous", "various", "other", "big", "special", "annual", "coveted", "notable",
]);

/** Verbs that open an honor phrase without naming it: "Named Best in Warren 2024". */
const HONOR_VERB = /^(?:named|voted|chosen|selected|ranked|rated|recogni[sz]ed|hono(?:u)?red|won|wins|received|earned|awarded|as)$/i;

/** Plain words of a phrase, edge punctuation off: "Readers'" reads as "Readers". */
function tokensOf(text: string): string[] {
  return text
    .split(/\s+/)
    .map((t) => t.replace(/^[^\w&]+|[^\w&]+$/g, ""))
    .filter((t) => t.length > 0);
}

function nameLike(token: string): boolean {
  return /^[A-Z0-9]/.test(token);
}

const AWARD_CONNECTOR = /^(?:of|the|and|&|for|in)$/i;

/* ------------------------------------------------------------------ */
/* Nominations (KK12-F4)                                                */
/* ------------------------------------------------------------------ */

/** Words that make the business a finalist or nominee for an honor, not its winner. */
const NOMINATION =
  "finalists?|nominees?|nominated|nominations?|shortlisted|short-listed|runners?[- ]up|hono(?:u)?rable mentions?";

const NOMINATION_TOKEN =
  /^(?:finalists?|nominees?|nominated|nominations?|shortlisted|short-listed|runners?-up|runners?|up|hono(?:u)?rable|mentions?)$/i;

/** A nomination word within six words before a name on record. */
const NOMINATED_BEFORE = new RegExp(`\\b(?:${NOMINATION})\\b(?:[^\\w&]+[\\w'&.-]+){0,5}[^\\w&]*$`, "i");

/** A nomination word directly after a name, a year between allowed: "Angi Super Service Award 2023 finalist". */
const NOMINATED_AFTER = new RegExp(`^[^\\w&]*(?:\\(?(?:19|20)\\d{2}\\)?[^\\w&]*)?(?:${NOMINATION})\\b`, "i");

/**
 * The facts side (ruling kk12, KK12-F4): a fact string with finalist, nominee,
 * nominated, nomination, shortlisted, runner-up or honorable mention within six
 * words before the name, or directly after it, names a nomination, and a
 * nomination supports no claim of winning. The wide reach is the safe
 * direction here, because it can only withhold support.
 */
function nominatedAround(text: string, start: number, end: number): boolean {
  const before = text.slice(0, start);
  if (NOMINATED_BEFORE.test(before.slice(-160)) || NOMINATED_AFTER.test(text.slice(end))) return true;
  // Past six words, a nomination earlier in the same sentence still holds when
  // no win word sits between: "Finalist for the 2023 Angi Super Service Award"
  // names a nomination to the word "award" seven words on, and a long official
  // name ("Finalist in the Macomb County Chamber of Commerce Small Business of
  // the Year Award") can push its tail past six.
  const clause = before.slice(before.search(/[^.;!?]*$/));
  const nominations = [...clause.matchAll(new RegExp(`\\b(?:${NOMINATION})\\b`, "gi"))];
  const last = nominations[nominations.length - 1];
  return last !== undefined && !WIN_WORD.test(clause.slice(last.index! + last[0].length));
}

/** Any word that claims the win. A phrase with one is never read as a nomination. */
const WIN_WORD =
  /\b(?:won|wins|winning|winners?|recipients?|received|receiving|earned|awarded|hono(?:u)?red|recogni[sz]ed|presented|named|voted)\b/i;

/**
 * The copy side's win words (KK13-F4b): WIN_WORD, and win, champion,
 * champions, took or brought (it) home, first place, top honor or honors.
 * Only the copy side reads these; on the facts side a win word only ever
 * lends support, so it stays at WIN_WORD.
 */
const WIN_IN_SENTENCE = new RegExp(
  `${WIN_WORD.source}|\\b(?:win|champions?|(?:took|brought)(?: it)? home|first place|top hono(?:u)?rs?)\\b`,
  "i",
);

/** Words that may sit between a nomination word and the name in copy: "Finalist for the 2023 Angi Super Service Award". */
const NOMINATION_JOIN = "for|in|of|at|the|a|an|(?:19|20)\\d{2}";

const CLAIM_LEAD = new RegExp(`^(?:(?:${NOMINATION}|${NOMINATION_JOIN})(?:[\\s:(-]+|$))*`, "i");

const NOMINATION_CLAIM_BEFORE = new RegExp(
  `\\b(?:${NOMINATION})\\b(?:[\\s:(-]+(?:${NOMINATION_JOIN})\\b)*[\\s:(-]*$`,
  "i",
);

/** In copy, "directly after" is directly after: "2023 Angi Super Service Award finalist". */
const NOMINATED_DIRECTLY_AFTER = new RegExp(`^[\\s-]*(?:${NOMINATION})\\b`, "i");

/** Only punctuation and years: what may follow a nomination phrase (KK14-F4c). */
const NOTHING_AFTER = /^[^\w]*(?:\(?(?:19|20)\d{2}\)?[^\w]*)*$/;

/** A conjunction ends the nomination: "2022 finalist and 2023 Angi Super Service Award" claims 2023. */
const CLAIM_BREAK = /^(?:and|or|but|plus|then|also|&)$/i;

/**
 * The copy side, narrower: an honor phrase is claimed as a nomination only
 * when it has no win word, and a nomination word sits directly after it or
 * before it with only for, in, of, at, an article or a year between. "Finalist
 * for the 2023 Angi Super Service Award" is a nomination, and any record naming
 * the award supports it; "2022 finalist and 2023 Angi Super Service Award" is a
 * 2023 award claim. A false nomination here would pass a win, so the reach is
 * short.
 */
function claimedAsNomination(match: string, context: ClaimContext): boolean {
  // KK13-F4b: a win anywhere in the sentence makes it a win claim.
  // "2023 Angi Super Service Award finalist and winner" claims the win. The
  // list stays under KK14-F4c: without it, a win before the nomination ("We
  // won, and were a finalist for the ...") would read as a nomination.
  if (WIN_IN_SENTENCE.test(`${context.before}${match}${context.after}`)) return false;
  // KK14-F4c, structural: nothing but punctuation or a year may follow the
  // nomination phrase in the sentence. A list of win words cannot be complete
  // ("and victor", "which we clinched", "took the top spot"), so what follows
  // the nomination decides. Accepted false blocker, per the ruling: "A 2023
  // Angi Super Service Award finalist, one of five in Michigan."
  const directly = NOMINATED_DIRECTLY_AFTER.exec(context.after);
  const rest = directly ? context.after.slice(directly[0].length) : context.after;
  if (!NOTHING_AFTER.test(rest)) return false;
  if (directly) return true;
  const lead = CLAIM_LEAD.exec(match)?.[0] ?? "";
  // The join has to end at the name: a capitalized word or digit, a generic
  // word, or "award" itself, never a conjunction or a lowercase word.
  const next = tokensOf(match.slice(lead.length))[0];
  if (next === undefined || CLAIM_BREAK.test(next)) return false;
  if (!nameLike(next) && !AWARD_GENERIC.has(next.toLowerCase()) && !/^awards?$/i.test(next)) return false;
  return NOMINATION_CLAIM_BEFORE.test(context.before + lead);
}

/** Whether a phrase token opens a name without being part of it. */
function nameOpener(token: string): boolean {
  const count = !YEAR_TOKEN.test(token) && numberOf(token) !== null;
  return AWARD_LEAD.has(token.toLowerCase()) || AWARD_CONNECTOR.test(token) || NOMINATION_TOKEN.test(token) || count;
}

/**
 * The name an award phrase gives, split into words and years, or null when it
 * names none ("award-winning", "an award", "multiple industry awards"). The
 * name is the run of words that ends at "Award". After won, received, winner
 * of and the like (the last such verb in the phrase), the run is any words that
 * are not lead or count words, whatever their case (KK12-A2): "We won the super
 * service award" names "super service", and a lowercase name no longer falls
 * back to any award on record. With no verb, the run is capitalized words and
 * digits: "Proud 2023 Angi Super Service".
 */
function awardName(match: string): { words: string[]; years: string[] } | null {
  if (/award[- ]winning/i.test(match)) return null;
  const verbs = [...match.matchAll(new RegExp(`\\b(?:${AWARD_VERB})\\s+`, "gi"))];
  const verb = verbs[verbs.length - 1];
  let body = verb ? match.slice(verb.index! + verb[0].length) : match;
  const after = /,?\s+(?:in\s+)?\(?((?:19|20)\d{2})\)?$/i.exec(body);
  if (after) body = body.slice(0, after.index);
  // KK13-A4: before "award winner" or "award recipient", as after a verb, a
  // name is any run of words, whatever their case, up to a clause word.
  const suffixed = !verb && /\bawards?[- ](?:winners?|recipients?)$/i.test(body);
  body = body.replace(/[- ](?:winners?|recipients?)$/i, "").replace(/\s*\bawards?$/i, "");
  const tokens = tokensOf(body);
  const anyCase = verb !== undefined || suffixed;
  const plainWord = (t: string) =>
    !AWARD_LEAD.has(t.toLowerCase()) && !AWARD_CONNECTOR.test(t) && !(numberOf(t) !== null && !YEAR_TOKEN.test(t));
  const inName = verb ? plainWord : suffixed ? (t: string) => plainWord(t) && !CLAUSE_STOP.has(t.toLowerCase()) : nameLike;
  let run: string[] = [];
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i]!;
    if (inName(t) || (AWARD_CONNECTOR.test(t) && i > 0 && inName(tokens[i - 1]!) && run.length > 0)) run.unshift(t);
    else break;
  }
  while (run.length > 0 && nameOpener(run[0]!)) run.shift();
  if (after) run.push(after[1]!);
  if (run.length === 0) return null;
  if (run.every((t) => AWARD_GENERIC.has(t.toLowerCase()))) return null;
  if (!anyCase && !run.some(nameLike)) return null;
  // "received the prestigious Super Service Award": the name starts at "Super".
  while (run.length > 0 && !nameLike(run[0]!) && (!anyCase || AWARD_GENERIC.has(run[0]!.toLowerCase()))) run.shift();
  if (run.length === 0) return null;
  return { words: run.filter((t) => !YEAR_TOKEN.test(t)), years: run.filter((t) => YEAR_TOKEN.test(t)) };
}

/**
 * True when an un-negated match of `evidence` sits in one fact string of the
 * award fields that also holds every year, and, unless the copy itself claims
 * a nomination, the match is not named as a nomination (KK12-F4).
 */
function honorOnRecord(facts: FactsForOffers, evidence: RegExp, years: readonly string[], nomination: boolean): boolean {
  return factText(facts, AWARD_FIELDS).some(
    (t) =>
      years.every((y) => new RegExp(`\\b${y}\\b`).test(t)) &&
      affirmedMatchesAt(evidence, t, FACT_NEGATION).some(
        (m) => nomination || WIN_WORD.test(m.text) || !nominatedAround(t, m.index, m.index + m.text.length),
      ),
  );
}

/**
 * A phrase's words in order on record, any punctuation or spacing between
 * them, not negated, with every year in the same fact string (KK11-H2, H4).
 * "Angi Super Service Award 2023" on record supports "won the 2023 Super
 * Service Award"; "Award-winning roofer" supports no named award; "Finalist
 * for the 2023 Angi Super Service Award" supports only a nomination (KK12-F4).
 */
function namedOnRecord(facts: FactsForOffers, words: readonly string[], years: readonly string[], nomination: boolean): boolean {
  const evidence = new RegExp(`(?<![\\w&])${words.map(escaped).join("[^\\w&]+")}(?![\\w&])`, "i");
  return honorOnRecord(facts, evidence, years, nomination);
}

/** A named award needs its name and year on record (KK11-H4); an unnamed one needs any award on record. */
function awardSupported(facts: FactsForOffers, match: string, _year: number, context: ClaimContext): boolean {
  const nomination = claimedAsNomination(match, context);
  const name = awardName(match);
  if (!name) return honorOnRecord(facts, /\bawards?\b|\baward[- ]winning\b/i, [], nomination);
  return (
    namedOnRecord(facts, [...name.words, "award"], name.years, nomination) ||
    namedOnRecord(facts, [...name.words, "awards"], name.years, nomination)
  );
}

/**
 * "Best of Warren 2024", "Top Rated Roofer in Warren 2024", "2023 Angi Super
 * Service winner": the honor's words and year on record (KK11-H2, KK12-A1).
 * A winner word and an opening verb or article are not part of the name.
 */
function honorSupported(facts: FactsForOffers, match: string, _year: number, context: ClaimContext): boolean {
  const winner = (t: string) => /^(?:winners?|recipients?|honorees?)$/i.test(t);
  const all = tokensOf(match);
  const tokens = all.filter((t) => !winner(t));
  let quantified = false;
  while (tokens.length > 0 && (nameOpener(tokens[0]!) || HONOR_VERB.test(tokens[0]!))) {
    if (/^(?:every|each|any|all|no)$/i.test(tokens[0]!)) quantified = true;
    tokens.shift();
  }
  // Nothing named. "Every Winner" is not the business; "Proud Winner",
  // "Named Winner" and "Voted Winner" are, and are held to any award on
  // record, as "award-winning" is (KK14-A5).
  if (tokens.length === 0) {
    if (quantified || !all.some(winner)) return true;
    return honorOnRecord(facts, /\bawards?\b|\baward[- ]winning\b/i, [], claimedAsNomination(match, context));
  }
  return namedOnRecord(
    facts,
    tokens.filter((t) => !YEAR_TOKEN.test(t)),
    tokens.filter((t) => YEAR_TOKEN.test(t)),
    claimedAsNomination(match, context),
  );
}

/** "Warren Chamber Business of the Year": the capitalized run before the role, then the match, on record (KK14-A5). */
function yearHonorSupported(facts: FactsForOffers, match: string, _year: number, context: ClaimContext): boolean {
  const before = tokensOf(context.before);
  const run: string[] = [];
  for (let i = before.length - 1; i >= 0 && run.length < 4; i--) {
    const t = before[i]!;
    if (nameLike(t) && !nameOpener(t) && !HONOR_VERB.test(t)) run.unshift(t);
    else break;
  }
  const tokens = [...run, ...tokensOf(match)];
  return namedOnRecord(
    facts,
    tokens.filter((t) => !YEAR_TOKEN.test(t)),
    tokens.filter((t) => YEAR_TOKEN.test(t)),
    claimedAsNomination(match, context),
  );
}

/** Words of a phrase split at spaces and hyphens: "Top-rated" reads as "Top rated". */
function wordsOf(text: string): string[] {
  return tokensOf(text.replace(/-/g, " "));
}

/** "Rated #1 roofer in Warren", "Voted Macomb County's best": the words after the verb, in order, on record (KK14-A5). */
function rankedSupported(facts: FactsForOffers, match: string, _year: number, context: ClaimContext): boolean {
  const tokens = wordsOf(match.replace(/^\s*(?:rated|ranked|voted)\s+(?:the\s+)?/i, ""));
  if (tokens.length === 0) return false;
  return namedOnRecord(
    facts,
    tokens.filter((t) => !YEAR_TOKEN.test(t)),
    tokens.filter((t) => YEAR_TOKEN.test(t)),
    claimedAsNomination(match, context),
  );
}

/** "Top-rated on Angi", "Yelp Top 100": the same words on record, hyphens and spaces alike (KK14-A5). */
function platformSupported(facts: FactsForOffers, match: string, _year: number, context: ClaimContext): boolean {
  const tokens = wordsOf(match);
  return namedOnRecord(
    facts,
    tokens.filter((t) => !YEAR_TOKEN.test(t)),
    tokens.filter((t) => YEAR_TOKEN.test(t)),
    claimedAsNomination(match, context),
  );
}

/** "BBB A+ rated" needs the BBB and the same grade in one fact string (KK14-A5). */
function bbbSupported(facts: FactsForOffers, match: string): boolean {
  const m = BBB_GRADE.exec(match);
  const grade = m ? (m[1] ?? m[2]) : undefined;
  if (grade === undefined) return false;
  const gradeRe = new RegExp(`(?<![\\w])${escaped(grade)}(?![\\w+-])`);
  return factText(facts, AWARD_FIELDS).some((t) => /\b(?:BBB|Better Business Bureau)\b/i.test(t) && gradeRe.test(t));
}

function alwaysOpenByHours(facts: FactsForOffers): boolean {
  const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const hours = facts.hours ?? {};
  return days.every((d) => /^0?0:00\s*-\s*(?:24:00|23:59)$/.test((hours[d] ?? "").trim()));
}

/* ------------------------------------------------------------------ */
/* Accountancy titles (KK27-T1)                                         */
/* ------------------------------------------------------------------ */

/**
 * The titles MCL 339.723 reserves, longest first so "certified public
 * accountant" is read whole and never as "public accountant". "C.P.A." with
 * its periods, "CPA", "CPAs" and "CPA's" are the CPA title.
 */
const LICENSED_TITLE =
  /\bcertified\s+public\s+accountants?\b|\b(?:certified|chartered|public|registered)\s+accountants?\b|\benrolled\s+agents?\b|\bCPA(?:'?s)?\b|(?<![\w.])C\.\s?P\.\s?A\.(?:'?s\b)?/gi;

export type LicensedTitle = "cpa" | "certified accountant" | "chartered accountant" | "public accountant" | "registered accountant" | "enrolled agent";

/** The one title a match names. CPA and certified public accountant are the same title. */
function licensedTitleOf(match: string): LicensedTitle | null {
  const m = match.toLowerCase().replace(/\s+/g, " ");
  if (/^c\.? ?p\.? ?a\.?(?:'?s)?$/.test(m) || m.startsWith("certified public accountant")) return "cpa";
  if (m.startsWith("enrolled agent")) return "enrolled agent";
  const t = /^(certified|chartered|public|registered) accountant/.exec(m);
  return t ? (`${t[1]} accountant` as LicensedTitle) : null;
}

/** "your" or "their" directly before the title. */
const CLIENTS_ADVISER = /\b(?:your|their)\s+$/i;

/**
 * The business as the adviser: "we are", "we're", "I am", "I'm" or "as"
 * directly before that word (ruling kk28), or a copula (is, are, am, be,
 * being, 're, 'm) directly before it (KK29-T1b): "Our team is your CPA."
 */
const ADVISER_IS_US = /(?:\b(?:we\s+are|we're|i\s+am|i'm|as|is|are|am|be|being)|'re|'m)\s+(?:your|their)\s+$/i;

/**
 * KK29-T1b: the business's name word (`nameWord`, KK14-H11's) anywhere in the
 * sentence lapses the exemption: "Your CPA, Tally Books." The accepted false
 * blocker is "Tally Books works with your CPA."
 */
function namedInSentence(facts: FactsForOffers, sentence: string): boolean {
  const name = nameWord(facts);
  return name !== null && new RegExp(`\\b${escaped(name)}\\b`, "i").test(sentence);
}

/** The titles the record's licence and certification entries name, as written. */
function licensedTitlesOnRecord(facts: FactsForOffers): Set<LicensedTitle> {
  const entries = [...(facts.certifications ?? []), ...(facts.licenses ?? []).map((l) => l.kind)];
  const out = new Set<LicensedTitle>();
  for (const entry of entries) {
    for (const m of foldTypography(entry).matchAll(LICENSED_TITLE)) {
      const title = licensedTitleOf(m[0]);
      if (title) out.add(title);
    }
  }
  return out;
}

/** A licensed title in the recorded name that no licence or certification entry names. */
export interface LicensedTitleInName {
  field: "displayName" | "legalName";
  /** The title, normalized: "cpa" for CPA, C.P.A. and certified public accountant. */
  title: LicensedTitle;
  /** The words as the name writes them. */
  match: string;
}

/**
 * KK28-N1, ruling 2026-10-01 (sprint kk28). MCL 339.723 bars an unlicensed
 * firm from the accountancy designations "in connection with the firm name",
 * so a `displayName` or `legalName` carrying one of T1's titles with no
 * `licenses` or `certifications` entry naming the same title is refused at
 * the record: at import, at the confirm step and by the gate
 * (`INV-9 licensed-title-in-name`). Empty means the name is clear. A licensed
 * firm adds its licence to the record and passes.
 */
export function licensedTitlesInNameUnsupported(facts: FactsForOffers): LicensedTitleInName[] {
  const held = licensedTitlesOnRecord(facts);
  const out: LicensedTitleInName[] = [];
  for (const field of ["displayName", "legalName"] as const) {
    const seen = new Set<LicensedTitle>();
    for (const m of foldTypography(facts[field] ?? "").matchAll(LICENSED_TITLE)) {
      const title = licensedTitleOf(m[0]);
      if (title === null || held.has(title) || seen.has(title)) continue;
      seen.add(title);
      out.push({ field, title, match: m[0] });
    }
  }
  return out;
}

/** KK28-N1 as a predicate: true when the recorded name carries a licensed title no entry supports. */
export function licensedTitleInNameUnsupported(facts: FactsForOffers): boolean {
  return licensedTitlesInNameUnsupported(facts).length > 0;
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
    // KK27-T1, ruling 2026-10-01 (sprint kk27). MCL 339.723 bars a person who
    // is not a licensee from "certified public accountant", "CPA" or any word
    // indicating one, names certified, chartered, public and registered
    // accountant as misleading, and bars "CPAs" with an unlicensed firm's name.
    // Enrolled agent is the IRS credential, held the same way. Each is
    // supported only by a `licenses` or `certifications` entry naming the same
    // title; the business name, a description or a person's role never is.
    id: "licensed_title",
    pattern: LICENSED_TITLE,
    needs: "a business_facts.licenses or certifications entry naming the same title (CPA and certified public accountant are one title)",
    source: "INV-9; MCL 339.723; ruling 2026-10-01 kk27 (KK27-T1)",
    supported: (facts, match, _year, context) => {
      // Ruling kk28 (recommended exemption): a title directly after "your" or
      // "their" names the client's adviser, not the business ("We work
      // alongside your CPA."), unless "we are", "we're", "I am", "I'm" or
      // "as" sits directly before that word ("We are your CPA.", "As your
      // CPA, we file on time.").
      if (CLIENTS_ADVISER.test(context.before) && !ADVISER_IS_US.test(context.before) && !namedInSentence(facts, `${context.before}${match}${context.after}`)) return true;
      const title = licensedTitleOf(match);
      return title !== null && licensedTitlesOnRecord(facts).has(title);
    },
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
    // "Warrantied", and "warranted" before for, against or to (KK13-F2b):
    // "work warranted for 10 years" is a warranty, "if a second look is
    // warranted" is not.
    pattern: /\bwarrant(?:y|ies|eed|ied)\b|\bwarranted(?=\s+(?:for|against|to)\b)/i,
    needs: "business_facts.warranty, stating every term the sentence gives (\"10-year\", \"12 months\")",
    source: "auto_marine requiredData; INV-9; MCL 445.903(1)(c), (cc)",
    // KK13-W1: a term in the sentence needs the same count on record.
    supported: (facts, match, _year, context) =>
      populated(facts.warranty) && termsHeld(facts, `${context.before}${match}${context.after}`),
  },
  {
    id: "guarantee",
    pattern: /\bguarantee[ds]?\b|\bmoney[- ]back\b/i,
    needs: "a guarantee stated in warranty, differentiators, description or methodology, and every term the sentence gives in the warranty on record",
    source: "INV-9; MCL 445.903(1)(c); MCL 333.16221 (medical_dental)",
    supported: (facts, match, _year, context) =>
      stated(facts, ["warranty", "differentiators", "description", "methodology"], /\bguarantee|\bmoney[- ]back\b/i) &&
      termsHeld(facts, `${context.before}${match}${context.after}`),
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
    // KK17-F1, ruling 2026-09-30 (sprint kk17): the 12 CFR 1026.24(d)(1)
    // triggering terms in model copy: a payment amount ("$150 a month"), a
    // number of payments or a period of repayment ("up to 84 months to pay",
    // "48 monthly payments"), a finance charge amount, and a down payment
    // amount ("10% down"). Each needs the down payment, the terms of
    // repayment and the APR beside it (1026.24(d)(2)), and "terms of
    // repayment" means the payment schedule, so it is supported only when
    // the record's financing text states that schedule ("84 monthly payments
    // of $16.46 per $1,000 borrowed"). "No money down" and "$0 down" do not
    // trigger (commentary to 24(d)(1)). A rate must be written APR or annual
    // percentage rate (1026.24(c)): "6.9% interest" blocks.
    id: "financing_terms",
    pattern: new RegExp(
      [
        "\\$\\s?\\d[\\d,]*(?:\\.\\d{2})?\\s*(?:\\/\\s*mo(?:nth)?\\b\\.?|(?:a|per|each|every)\\s+month\\b|monthly\\b)",
        "\\b(?:monthly\\s+)?payments?\\s+(?:of|as low as|from|starting at)\\s+\\$\\s?\\d[\\d,]*(?:\\.\\d{2})?",
        "\\b\\d+\\s+(?:monthly\\s+|equal\\s+)?payments\\b",
        "\\b(?:pay|payments?|financ\\w*|loans?|apr|interest)\\b[^.!?]{0,40}?\\b(?:up to|over|for|within|across)\\s+\\d+\\s+(?:months?|years?)\\b",
        "\\b(?:up to|over|for|within|across)\\s+\\d+\\s+(?:months?|years?)\\b[^.!?]{0,40}?\\b(?:to pay|of payments|financ\\w*|apr|loans?|interest)\\b",
        "\\$\\s?\\d[\\d,]*(?:\\.\\d{2})?\\s+(?:in\\s+)?(?:total\\s+)?(?:interest|finance charges?)\\b",
        "\\b(?:(?!0(?:\\.0+)?%)\\d+(?:\\.\\d+)?%|\\$\\s?(?!0\\b)\\d[\\d,]*)\\s+down\\b",
        "\\bdown payments?\\s+(?:of|as low as|from|starting at)\\s+(?:\\$\\s?)?\\d",
        "\\b\\d+(?:\\.\\d+)?%\\s+(?:interest|rate|fixed rate|financing)\\b",
      ].join("|"),
      "i",
    ),
    needs: "business_facts.financing stating the full payment schedule beside the down payment and the APR, and any rate written as APR",
    source: "INV-13; 12 CFR 1026.24(c), (d)(1), (d)(2) and commentary",
    supported: (facts, match, _year, context) => {
      if (/%\s+(?:interest|rate|fixed rate|financing)\b/i.test(match)) return false;
      if (scheduleOnRecord(facts)) return true;
      // Past the ruling's letter, support only: a monthly amount that is the
      // record's own monthly price ("$450 a month" against a price range of
      // $325 to $450 per month) is a price for a service, not a credit payment.
      // KK18-F1b: only where the sentence holds no credit word ("A loan at
      // $450 a month" is a payment). A credit word inside a service name or
      // price label the record itself holds ("Monthly bookkeeping") is the
      // service's name, not credit language, so it is left out of the test
      // (past the ruling's letter, support only).
      if (CREDIT_WORD.test(withoutRecordServiceNames(`${context.before}${match}${context.after}`, facts))) return false;
      const monthly = /^\$\s?(\d[\d,]*(?:\.\d{2})?)\s*(?:\/\s*mo(?:nth)?\b\.?|(?:a|per|each|every)\s+month\b|monthly\b)$/i.exec(match.trim());
      if (!monthly) return false;
      const amount = Number(monthly[1]!.replace(/,/g, ""));
      return (facts.priceRanges ?? []).some((r) => /month/i.test(r.unit ?? "") && (r.low === amount || r.high === amount));
    },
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

  /* Heritage, tenure and ownership (KK7-H). Sources in docs/07. */
  {
    id: "tenure",
    pattern: TENURE_YEAR,
    needs: "business_facts.yearFounded equal to the stated year",
    source: "INV-9; FTC Act s. 5 express and implied claims; MCL 445.903(1)(c), (bb)",
    supported: yearSupported,
  },
  {
    id: "tenure",
    pattern: TENURE_DECADE,
    needs: "business_facts.yearFounded inside the stated decade",
    source: "INV-9; FTC Act s. 5 express and implied claims; MCL 445.903(1)(c), (bb)",
    supported: decadeSupported,
  },
  // The bare span row comes after the phrasings above, so a sentence they
  // already name ("Serving St Clair Shores for 30 years") gives one finding,
  // not two (see MERGED_IDS).
  ...[TENURE_SPAN_AFTER, TENURE_SPAN_FOR, TENURE_SPAN_ADJ, TENURE_SPAN_BARE, TENURE_SPAN_OF, TENURE_IN_BUSINESS, TENURE_SPAN_IN, TENURE_SPAN_ON, TENURE_SPAN_OPENS, TENURE_SPAN_CLOSES, TENURE_SPAN_CLOSES_ING].map(
    (pattern): OfferClaim => {
      const byWarranty = pattern === TENURE_SPAN_ON || pattern === TENURE_SPAN_OPENS;
      return {
        id: "tenure",
        pattern,
        needs: byWarranty
          ? "business_facts.yearFounded, with the span at most the current year minus it (strictly less for over or more than), or a plain count of years that the warranty on record states"
          : "business_facts.yearFounded, with the span at most the current year minus it (strictly less for over or more than)",
        source: "INV-9; FTC Act s. 5 express and implied claims; MCL 445.903(1)(c), (bb)",
        supported: pattern === TENURE_SPAN_BARE ? bareSupported : byWarranty ? spanOrWarranty : spanSupported,
      };
    },
  ),
  {
    id: "tenure",
    pattern: TENURE_NAMED_THING,
    needs: "business_facts.yearFounded, with the span at most the current year minus it: the business's own name before the thing makes its age the business's",
    source: "INV-9; FTC Act s. 5 express and implied claims; MCL 445.903(1)(c), (bb)",
    supported: namedThingSupported,
  },
  {
    id: "tenure",
    pattern: TENURE_ORDINAL,
    needs: "business_facts.yearFounded, with N at most the current year minus it",
    source: "INV-9; FTC Act s. 5 express and implied claims; MCL 445.903(1)(c), (bb)",
    supported: ordinalSupported,
  },
  {
    id: "tenure",
    pattern: TENURE_ORDINAL_POSSESSIVE,
    needs: "business_facts.yearFounded, with N at most the current year minus it",
    source: "INV-9; FTC Act s. 5 express and implied claims; MCL 445.903(1)(c), (bb)",
    supported: ordinalSupported,
  },
  {
    id: "tenure",
    pattern: TENURE_YEAR_SHORT,
    needs: "business_facts.yearFounded ending in the stated two digits",
    source: "INV-9; FTC Act s. 5 express and implied claims; MCL 445.903(1)(c), (bb)",
    supported: shortYearSupported,
  },
  {
    id: "family_owned",
    pattern: FAMILY,
    needs: "family ownership stated in description or differentiators (\"owned\" on record for an \"owned\" claim)",
    source: "INV-9; MCL 445.903(1)(c), (bb)",
    // Not GENERATIONS (KK11-H3): "serving generations of homeowners" says
    // nothing about who owns the business.
    supported: (facts, match) => statusSupported(facts, match, FAMILY) || statusSupported(facts, match, RELATION),
  },
  {
    id: "family_owned",
    pattern: RELATION,
    needs: "the same relationship stated in description or differentiators",
    source: "INV-9; MCL 445.903(1)(c), (bb)",
    supported: (facts, match) => stated(facts, HERITAGE_FIELDS, phraseOf(match)),
  },
  {
    id: "generations",
    pattern: GENERATIONS,
    needs: "generations stated in description or differentiators, with the same count when the copy gives one",
    source: "INV-9; MCL 445.903(1)(c), (bb)",
    supported: generationsSupported,
  },
  {
    id: "locally_owned",
    pattern: LOCALLY_OWNED,
    needs: "local ownership stated in description or differentiators (\"owned\" on record for an \"owned\" claim)",
    source: "INV-9; MCL 445.903(1)(c), (bb)",
    supported: (facts, match) => statusSupported(facts, match, LOCALLY_OWNED),
  },
  {
    id: "independently_owned",
    pattern: INDEPENDENTLY_OWNED,
    needs: "independent ownership stated in description or differentiators (\"owned\" on record for an \"owned\" claim)",
    source: "INV-9; MCL 445.903(1)(c), (bb)",
    supported: (facts, match) => statusSupported(facts, match, INDEPENDENTLY_OWNED),
  },
  {
    id: "veteran_owned",
    pattern: VETERAN_OWNED,
    needs: "veteran ownership stated in description or differentiators (\"owned\" on record for an \"owned\" claim)",
    source: "INV-9; MCL 445.903(1)(c) (status), (bb)",
    supported: veteranSupported,
  },
  {
    id: "woman_owned",
    pattern: WOMAN_OWNED,
    needs: "woman ownership stated in description or differentiators (\"owned\" on record for an \"owned\" claim)",
    source: "INV-9; MCL 445.903(1)(c) (status), (bb)",
    supported: (facts, match) => statusSupported(facts, match, WOMAN_OWNED),
  },
  {
    id: "minority_owned",
    pattern: MINORITY_OWNED,
    needs: "the same ownership phrase stated in description or differentiators",
    source: "INV-9; MCL 445.903(1)(c) (status), (bb)",
    supported: (facts, match) => stated(facts, HERITAGE_FIELDS, phraseOf(match)),
  },
  {
    id: "award",
    pattern: AWARD,
    needs: "an award in description, differentiators or certifications; a named award by its name, and its year when the copy gives one; a nomination supports only a nomination",
    source: "INV-9; 16 CFR 255.0(b); MCL 445.903(1)(a), (c)",
    supported: awardSupported,
  },
  {
    id: "award",
    pattern: BEST_OF,
    needs: "the same \"Best of\" place and year in description, differentiators or certifications, not as a nomination",
    source: "INV-9; 16 CFR 255.0(b); MCL 445.903(1)(a), (c)",
    supported: honorSupported,
  },
  ...[HONOR_BEST, HONOR_WINNER, PLATFORM_HONOR].map(
    (pattern): OfferClaim => ({
      id: "award",
      pattern,
      needs: "the same honor's words and year in description, differentiators or certifications, not as a nomination",
      source: "INV-9; 16 CFR 255.0(b); MCL 445.903(1)(a), (c)",
      supported: honorSupported,
    }),
  ),
  ...(
    [
      [OF_THE_YEAR, yearHonorSupported, "the same \"of the Year\" honor, its name and year, in description, differentiators or certifications"],
      [RANKED, rankedSupported, "the same ranking words in description, differentiators or certifications"],
      [PLATFORM_RANK, platformSupported, "the same platform honor in description, differentiators or certifications"],
      [BBB_GRADE, bbbSupported, "the BBB and the same letter grade in one fact string of description, differentiators or certifications"],
    ] as const
  ).map(
    ([pattern, supported, needs]): OfferClaim => ({
      id: "award",
      pattern,
      needs,
      source: "INV-9; 16 CFR 255.0(b); MCL 445.903(1)(a), (c)",
      supported,
    }),
  ),
  {
    id: "award",
    pattern: VOTED,
    needs: "the same poll or list honor in description, differentiators or certifications",
    source: "INV-9; 16 CFR 255.0(b); MCL 445.903(1)(a), (c)",
    supported: (facts, match, _year, context) => honorOnRecord(facts, VOTED, [], claimedAsNomination(match, context)),
  },
];

/* ------------------------------------------------------------------ */
/* Rank and honor words (KK15-P2)                                       */
/* ------------------------------------------------------------------ */

/*
 * Ruling 2026-09-30 (sprint kk15), KK15-P2. A closed lexicon, not phrasings:
 * best, #1, number one, No. 1, top, top-rated, highest-rated, best-rated,
 * most (as a superlative: most-reviewed, most trusted), leading, favorite,
 * elite, preferred, winner, finalist, and "top N". "Award" and "of the Year"
 * are in the ruling's lexicon too; the award and "of the Year" rows already
 * read every "award" and every role "of the Year", so they are not read twice.
 *
 * Where a lexicon word describes the business, its people or its work, a fact
 * string must hold the same word in the same phrase. It describes them when:
 * - a subject or work noun follows within three words, with no break word
 *   between ("best roofer", "Warren's top-rated roofer", "our elite crew",
 *   "a leading provider", "the best work"; not "the best time", "top of the
 *   line", "top prep", "the leading edge");
 * - "in" and a capitalized place follow ("#1 in Warren", "best in Macomb");
 * - the business is its subject, with we, our team or crew, or its own name,
 *   and a copula ("We're the best", "Acme is #1");
 * - it is winner or finalist, not after every, each, any, all or no;
 * - it is "top N%", or "top N" then "in" or "of" ("Top 1% of Angi pros").
 * "Most" counts only as a superlative: hyphenated ("most-reviewed"), after
 * the, our or a possessive, or before an adjective ending -ed, -ble, -ful,
 * -ive, -ous, -ent, -ant or -al ("most trusted"). "Handles most catch-up
 * jobs" and "most of our clients" are quantities, not ranks.
 * The same phrase on record: the lexicon word and the same noun or place
 * within three words after it, in one fact string of any field (the business
 * name included, so "Best Choice Roofing" carries its own words); for a copula
 * with nothing after it, the word; for winner or finalist, the word and every
 * capitalized name word before it. #1, number one and No. 1 are one word.
 * A word an award, honor, ranking or platform row already read is left to
 * that row, which gives the precise finding and is pinned, and so is a winner
 * or finalist in a sentence where any of those rows read an award.
 */
const RANK_LEXICON =
  /#\s?1\b|\bnumber one\b|\bno\.\s?1\b|\b(?:top|highest|best)[- ]rated\b|\btop\s+\d{1,3}(?:\s*%|\s+percent)?(?!\d)|\bmost-[a-z]+\b|\b(?:best|top|most|leading|favou?rite|elite|preferred|winners?|finalists?)\b|\b(?!(?:honest|modest|earnest|interest|latest|forest|west|rest|test|guest|request|nest|suggest|invest|harvest|contest|protest|digest|arrest|chest|quest|vest|pest|zest|crest|manifest|southwest|northwest|midwest|attest|detest|infest|unrest|behest|conquest|bequest|tempest|priest|jest|wrest|lest)\b)[a-z]{2,}est\b/gi;

/*
 * KK16-P2b: any adjective ending in -est gets the describes-the-business test
 * as "best" has it ("Fastest response in Macomb", "The oldest roofer in
 * Macomb", "Lowest prices in Warren"). The ruling's exclusions (honest,
 * modest, earnest, interest, latest, forest, west, rest, test, guest,
 * request, nest) and, past its letter, words ending in -est that are not
 * adjectives at all (suggest, invest, harvest, contest, protest and the like),
 * which only keeps verbs and nouns out of an adjective rule.
 */

/** Who or what a rank word can describe: the trade, the business, its people, its work. */
const RANK_HEAD_SOURCE =
  "roofers?|plumbers?|electricians?|mechanics?|technicians?|techs?|contractors?|installers?|builders?|remodell?ers?|cabinetmakers?|carpenters?|bookkeepers?|accountants?|cpas?|dentists?|doctors?|lawyers?|attorneys?|firms?|company|companies|business(?:es)?|shops?|garages?|team|teams|crews?|staff|people|pros?|professionals?|experts?|specialists?|providers?|choice|pick|name|services?|work|workmanship|jobs?|repairs?|installations?|installs?|craftsmanship|results|care|prices?|rates|value|warrant(?:y|ies)|guarantees?|deals?";

const RANK_HEAD = new RegExp(`^(?:${RANK_HEAD_SOURCE})$`, "i");

/** Words that end the look-ahead: the rank word is about something else. */
const RANK_BREAK =
  /^(?:of|for|to|time|times|way|ways|part|thing|things|when|if|and|or|but|is|are|was|were|be|than|as|at|on|with|from|by|this|that|it|you|your|we|our|they|their|reason|reasons|sign|signs|tip|tips|step|steps|edge|cause|causes|way|option|options|bet|practice|practices)$/i;

const RANK_SUPERLATIVE_ADJ = /^[a-z]+(?:ed|ble|ful|ive|ous|ent|ant|al)$/i;

interface RankPhrase {
  word: string;
  /** Words after the rank word that the record must repeat: the noun or the place. */
  after: string[];
  /** Name words before a winner or finalist that the record must hold. */
  name: string[];
}

/** The rank family a word belongs to, as a regex source for the record: "#1" also reads "number one". */
function rankWordSource(word: string): string {
  const w = word.toLowerCase().replace(/\s+/g, " ");
  if (/^(?:#\s?1|number one|no\. ?1)$/.test(w)) return "(?:#\\s?1|number one|no\\.\\s?1)";
  if (/^(?:top|highest|best)[- ]rated$/.test(w)) return `${escaped(w.split(/[- ]/)[0]!)}[- ]rated`;
  if (/^winners?$/.test(w)) return "winners?";
  if (/^finalists?$/.test(w)) return "finalists?";
  return escaped(w).replace(/\\?-/g, "[- ]").replace(/ /g, "\\s+");
}

/**
 * The phrase a rank word claims about the business, or null when it does not
 * describe the business, its people or its work.
 */
function rankPhrase(text: string, start: number, word: string, facts: FactsForOffers): RankPhrase | null {
  const before = text.slice(0, start);
  const after = text.slice(start + word.length);
  const prev = tokensOf(before).slice(-1)[0]?.toLowerCase() ?? "";
  const next = tokensOf(after).slice(0, 4);
  const lower = word.toLowerCase();
  if (/^(?:every|each|any|all|no)$/.test(prev)) return null;

  // KK16-P2a: a statement that is only the phrase ("The best.").
  if (/^\s*(?:(?:the|a|an)\s+)?$/i.test(before) && /^\s*[.!]?\s*$/.test(after)) return { word, after: [], name: [] };

  // Ruling kk16 on P2: best, top, most and favorite directly after our or my
  // rank the business against itself ("Our best work happened in 2024", "Our
  // top priority"), unless in, of, around, anywhere or ever follows, or the
  // word is hyphenated into "-in-class" or "-rated" ("Our best-in-class crew",
  // "Our top-rated crew" still block).
  if (
    /^(?:our|my)$/.test(prev) &&
    /^(?:best|top|most|favou?rite)$/.test(lower) &&
    !/^-in-class\b/i.test(after) &&
    !/^(?:in|of|around|anywhere|ever)$/i.test(next[0] ?? "")
  )
    return null;

  if (/^(?:winners?|finalists?)$/.test(lower)) {
    const run: string[] = [];
    const prior = tokensOf(before);
    for (let i = prior.length - 1; i >= 0 && run.length < 4; i--) {
      const t = prior[i]!;
      if (nameLike(t) && !nameOpener(t) && !HONOR_VERB.test(t)) run.unshift(t);
      else break;
    }
    return { word, after: [], name: run };
  }

  if (/^top\s+\d/.test(lower)) {
    if (/%|percent/.test(lower)) return { word, after: [], name: [] };
    const n0 = next[0]?.toLowerCase();
    if (n0 === "in" || n0 === "of") return { word, after: next[1] ? [next[1]] : [], name: [] };
    // "Top 10 roofers in Macomb"; not "Top 3 signs your roof needs work".
    return next[0] !== undefined && RANK_HEAD.test(next[0]) ? { word, after: [next[0]], name: [] } : null;
  }

  if (lower === "most") {
    const superlative =
      /^(?:the|our|their|its|his|her)$/.test(prev) || /'s?$/.test(prev) || (next[0] !== undefined && RANK_SUPERLATIVE_ADJ.test(next[0]));
    if (!superlative) return null;
  }

  // A subject or work noun, or "in" and a capitalized place ("#1 in
  // Warren", "the most roofs replaced in Macomb"), within three words, no
  // break word before it.
  const words = after.split(/\s+/).filter((w) => w.length > 0).slice(0, 4);
  for (let i = 0; i < Math.min(3, next.length); i++) {
    const t = next[i]!;
    if (RANK_HEAD.test(t)) return { word, after: [t], name: [] };
    if (t.toLowerCase() === "in" && /^[A-Z]/.test(next[i + 1] ?? "")) return { word, after: [next[i + 1]!], name: [] };
    if (RANK_BREAK.test(t) || /[,;:]$/.test(words[i] ?? "")) break;
  }
  // "We're the best", "Acme is #1", "our techs are the best".
  const name = tokensOf(foldTypography(facts.displayName ?? ""))[0];
  const subject = `we|we're|we are|we've been|we have been|our\\s+(?:[\\w'-]+\\s+)?(?:${RANK_HEAD_SOURCE})\\s+(?:is|are)${name ? `|${escaped(name)}(?:'s)?(?:\\s+[\\w'-]+)?\\s+(?:is|are|has been)` : ""}`;
  // KK16-P2a: an adverb may sit after the copula ("We are simply the best",
  // "We're truly #1").
  if (new RegExp(`\\b(?:${subject})\\s+(?:(?:\\w+ly|just|still|always)\\s+)?(?:(?:the|a|an)\\s+)?(?:[\\w.&-]+'s\\s+)?$`, "i").test(before))
    return { word, after: [], name: [] };
  return null;
}

/** Every string on the record, the business name included, folded. Routing-only keys are not facts. */
function allFactText(facts: FactsForOffers): string[] {
  return flatten(Object.entries(facts).filter(([k]) => !ROUTING_ONLY_KEYS.includes(k)).map(([, v]) => v)).map(foldTypography);
}

/** The record holds the same word in the same phrase (KK15-P2). */
function rankOnRecord(facts: FactsForOffers, phrase: RankPhrase): boolean {
  const word = rankWordSource(phrase.word);
  const tail = phrase.after.map((t) => `(?:\\s+[\\w.'&-]+){0,3}?\\s+${escaped(t.replace(/s$/i, ""))}s?`).join("");
  const evidence = new RegExp(`(?<![\\w#])${word}${tail}(?![\\w])`, "i");
  return allFactText(facts).some(
    (t) =>
      affirmedMatches(evidence, t).length > 0 &&
      phrase.name.every((n) => new RegExp(`(?<![\\w&])${escaped(n)}(?![\\w&])`, "i").test(t)),
  );
}

/* ------------------------------------------------------------------ */
/* Claim numbers (KK15-P1, scoped by ruling kk16)                       */
/* ------------------------------------------------------------------ */

/*
 * Ruling 2026-09-30 (sprint kk16). P1 reads claim numbers, not every number.
 * A claim number is a numeral or a number word bound to one of four measures,
 * directly ("2 hours"), hyphenated ("10-year") or with one word between ("2
 * full days", "12 local communities"):
 * - M1, time: year, yr, month, week, day, hour, hr, minute, min;
 * - M2, money: "$" before it, or dollars, cents or k after it;
 * - M3, percent: % or percent;
 * - M4, business quantity, a closed list: jobs, projects, roofs, homes,
 *   houses, installs, installations, repairs; customers, clients, patients,
 *   families, homeowners, businesses; employees, staff, technicians, techs,
 *   team members; crews; trucks, vans; locations, offices; towns, cities,
 *   communities, counties, areas; awards; certifications; generations.
 * A number bound to nothing is out of scope: "call 911", "less than a built
 * one", "Two engines", "a 30 or 36 inch vanity", "8 to 5", a phone, a street
 * number, a model number, and a bare four-digit year, which the tenure rows
 * read. In "N to M unit", "N-M unit", "N or M unit" both ends take the unit.
 *
 * E1: a time span about a thing or an interval is exempt when last, lasts,
 * lasted, lasting, life, lifespan, rated, every or after sits within three
 * words before it, or SPAN_EXEMPT_BEFORE holds ("Most roofs last 20 to 25
 * years", "every 3 years"). E2, the customer's own FAQ question, is the
 * caller's: qa.ts leaves FAQ item titles out of the text it passes.
 *
 * Support is the same value and the same measure together, in one fact string
 * or a typed field. Time: the same value and unit ("2 hours", "two hours" or
 * "2-hour"). A business quantity: the same value and the same family
 * ("roofs" and "jobs" are one family, "trucks" another), or `jobsCompleted`
 * for the work family, or the length of the record list the noun names:
 * `serviceArea` for towns, cities, communities, counties or areas, `people` for
 * staff, employees, technicians or team members, `certifications` for
 * certifications. Money and percentages: only a `priceRanges` low or high, or
 * a value in `diagnosticFee`, `financing`, `warranty` or a free offer's terms.
 * A figure strictly inside a range ("a $14,000 roof") blocks, as ruled. "Open
 * 24 hours" is also held by round-the-clock `hours`. The value in a response
 * promise's "2 hours" never supports "2 trucks".
 *
 * The fields that may support are a parameter (ADR-0026): every field under
 * contract 1, the record minus the template-owned fields under contract 2.
 */
const NUMBER_WORD_SOURCE =
  "(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|dozen";

const CLAIM_NUMBER = new RegExp(
  `(?<![\\w.,:/#$])(\\$\\s?)?(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?|(?<![\\w-])(?:${NUMBER_WORD_SOURCE})(?![\\w]))(\\+)?(?:\\s?([kK])(?![\\w]))?(\\s*(?:%|percent\\b))?`,
  "gi",
);

const TIME_UNIT: ReadonlyArray<[RegExp, string]> = [
  [/^(?:years?|yrs?)$/i, "year"],
  [/^months?$/i, "month"],
  [/^weeks?$/i, "week"],
  [/^days?$/i, "day"],
  [/^(?:hours?|hrs?)$/i, "hour"],
  [/^(?:minutes?|mins?)$/i, "minute"],
];

const COUNT_FAMILY: ReadonlyArray<[RegExp, string]> = [
  [/^(?:jobs?|projects?|roofs?|homes?|houses?|installs?|installations?|repairs?)$/i, "work"],
  [/^(?:customers?|clients?|patients?|famil(?:y|ies)|homeowners?|business(?:es)?)$/i, "served"],
  [/^(?:employees?|staff|technicians?|techs?)$/i, "staff"],
  [/^crews?$/i, "crews"],
  [/^(?:trucks?|vans?)$/i, "fleet"],
  [/^(?:locations?|offices?)$/i, "sites"],
  [/^(?:towns?|city|cities|communit(?:y|ies)|county|counties|areas?)$/i, "area"],
  [/^awards?$/i, "awards"],
  [/^certifications?$/i, "certifications"],
  [/^generations?$/i, "generations"],
];

/** Words that cannot be the one word between a number and its measure. */
const NOT_BETWEEN = /^(?:of|and|or|to|in|on|the|a|an|for|per|each|every|at|by|from|with|than|is|are|was|were|we|our|you|your|it|that|this|these|those|as|if|but)$/i;

const EXTRA_NUMBER_WORDS: Readonly<Record<string, number>> = { hundred: 100, thousand: 1000, dozen: 12 };

export interface ClaimNumber {
  /** The number as written, with its measure word for time and counts: "10-year", "2 trucks", "$189", "98%". */
  match: string;
  value: number;
  /** "time:hour", "money", "percent", "count:fleet". */
  measure: string;
  index: number;
  /** For the far end of a time or count range, where the range starts. */
  rangeStart?: number;
}

function valueOf(raw: string, k: boolean): number | null {
  const word = raw.toLowerCase();
  const n = /^\d/.test(word) ? Number(word.replace(/,/g, "")) : (EXTRA_NUMBER_WORDS[word] ?? numberOf(word));
  if (n === null || Number.isNaN(n)) return null;
  return k ? n * 1000 : n;
}

function unitOf(word: string | undefined): string | null {
  if (word === undefined) return null;
  for (const [re, unit] of TIME_UNIT) if (re.test(word)) return `time:${unit}`;
  return null;
}

function familyOf(word: string | undefined): string | null {
  if (word === undefined) return null;
  for (const [re, family] of COUNT_FAMILY) if (re.test(word)) return `count:${family}`;
  return null;
}

/** Every claim number in a text, with its measure; E1 applied when asked. */
/**
 * The statement a position sits in: sentence ends and line breaks split,
 * as the offer scan splits.
 */
function statementAround(text: string, index: number): { start: number; end: number } {
  let start = 0;
  let end = text.length;
  for (const m of text.matchAll(/(?<=[.!?])\s+|\n+/g)) {
    const at = m.index!;
    if (at + m[0].length <= index) start = at + m[0].length;
    else if (at >= index) {
      end = at;
      break;
    }
  }
  return { start, end };
}

/** Words that make the business a sentence's subject (ruling kk17, classes (a) and (b)). */
function namesTheBusiness(sentence: string, name: string | null): boolean {
  // KK18-A1: the business's nouns name it as well as its pronouns ("The
  // company is 30 years old", "A 30-year-old family business").
  return (
    /\b(?:we|we're|us|our|company|business|firm|shop|outfit|crew|team)\b/i.test(sentence) ||
    (name !== null && new RegExp(`\\b${escaped(name)}\\b`, "i").test(sentence))
  );
}

/** Offer or term words that keep a "you" sentence a claim (E3). */
const E3_OFFER_WORD = /\b(?:free|guarantee|guaranteed|warranty|pay|payment|payments|financing|apr|off|save|discount|trial|refund|get|receive)\b/i;

/** "Hundreds of happy families", "Thousands of roofs", "Dozens of Warren homes" (KK17-P1b). */
const ROUND_COUNT = /\b(hundreds|thousands|dozens)\s+of\s+(?:([A-Za-z'-]+)\s+)?([A-Za-z]+)\b/gi;

/**
 * KK21-W1, contract 2: a statement about coverage, a warranty or a guarantee.
 * E1's lifespan words do not exempt a span in one, so "Coverage lasts 10
 * years." blocks as the ruling's must-block list requires: the warranty's
 * length is the renderer's. Contract 1 is unchanged.
 */
const COVERAGE_STATEMENT = /\bcover(?:s|ed|age)?\b|warrant|guarante/i;

function claimNumbers(text: string, applyE1: boolean, name: string | null = null, claimsContract: ClaimsContract = 1): ClaimNumber[] {
  const folded = foldTypography(text);
  const raw: Array<ClaimNumber & { end: number; bound: boolean; rangeOf?: number; unitEnd?: number }> = [];
  for (const m of folded.matchAll(CLAIM_NUMBER)) {
    const [whole, dollar, digits, , k, pct] = m as unknown as Array<string | undefined>;
    const value = valueOf(digits!, k !== undefined);
    if (value === null) continue;
    const index = m.index!;
    const end = index + whole!.length;
    if (pct) {
      raw.push({ match: whole!.trim(), value, measure: "percent", index, end, bound: true });
      continue;
    }
    const after = folded.slice(end);
    // Never across a line: each string on a page is its own statement.
    const w = /^([ \t]*-[ \t]*|[ \t]+)([A-Za-z]+)(?:([ \t]*-[ \t]*|[ \t]+)([A-Za-z]+))?/.exec(after);
    const w1 = w?.[2];
    const w2 = w?.[4];
    if (dollar || k || /^(?:dollars?|cents?)$/i.test(w1 ?? "")) {
      const measureWord = !dollar && !k && w ? w[0] : "";
      raw.push({ match: `${whole!.trim()}${measureWord}`, value, measure: "money", index, end, bound: true });
      continue;
    }
    let measure: string | null = null;
    let shown = whole!;
    if (unitOf(w1)) {
      measure = unitOf(w1);
      shown += `${w![1]}${w1}`;
    } else if (familyOf(w1)) {
      measure = unitOf(w2) ?? familyOf(w1);
      shown += unitOf(w2) ? `${w![1]}${w1}${w![3]}${w2}` : `${w![1]}${w1}`;
    } else if (/^team$/i.test(w1 ?? "") && /^members?$/i.test(w2 ?? "")) {
      measure = "count:staff";
      shown += `${w![1]}${w1}${w![3]}${w2}`;
    } else if (w1 !== undefined && !NOT_BETWEEN.test(w1) && (unitOf(w2) || familyOf(w2))) {
      measure = unitOf(w2) ?? familyOf(w2);
      shown += `${w![1]}${w1}${w![3]}${w2}`;
    }
    raw.push({ match: shown.trim(), value, measure: measure ?? "", index, end, bound: measure !== null, unitEnd: index + shown.length });
  }
  // "20 to 25 years", "$600-$2,400", "two or three hours": both ends take the unit.
  for (let i = raw.length - 2; i >= 0; i--) {
    const a = raw[i]!;
    const b = raw[i + 1]!;
    if (a.bound || !b.bound) continue;
    if (!/^\s*(?:to|-|or|and|through)\s*$/i.test(folded.slice(a.end, b.index))) continue;
    a.bound = true;
    a.measure = b.measure;
    // A range of time or counts reads as written: "one or two days".
    if (b.measure.startsWith("time:") || b.measure.startsWith("count:")) {
      a.match = `${folded.slice(a.index, b.index)}${b.match}`;
      b.rangeOf = i;
    }
    a.unitEnd = b.unitEnd;
  }
  const out: ClaimNumber[] = [];
  for (let i = 0; i < raw.length; i++) {
    const n = raw[i]!;
    if (!n.bound) continue;
    if (applyE1) {
      const bounds = statementAround(folded, n.index);
      const sentence = folded.slice(bounds.start, bounds.end);
      const business = namesTheBusiness(sentence, name);
      // E3 (ruling kk17, class (b), narrowed by KK18-E3b, KK19-E3c and
      // KK20-E3d): advice to the reader. Only a time span, only in a sentence
      // that says "yourself" and names neither the business nor an offer or
      // term: "Try doing it yourself for three months first". A "you" after
      // the span is not enough ("Your cabinets arrive 6 weeks after you
      // order" is the business's lead time), so "Wait 30 days before you paint
      // new siding", "Let it cure 2 days until you walk on it" and "Give new
      // caulk 2 days to cure" block, accepted false blockers.
      if (n.measure.startsWith("time:") && /\byourself\b/i.test(sentence) && !business && !E3_OFFER_WORD.test(sentence)) continue;
      if (n.measure.startsWith("time:")) {
        // The span starts at the range's first end.
        let start = n.index;
        for (let j = i - 1; j >= 0 && raw[j]!.bound && raw[j]!.measure === n.measure && /^\s*(?:to|-|or|and|through)\s*$/i.test(folded.slice(raw[j]!.end, raw[j + 1]!.index)); j--) start = raw[j]!.index;
        const before = folded.slice(0, start);
        const afterUnit = folded.slice(n.unitEnd ?? n.end, bounds.end);
        // E1, widened by kk17 class (c) with hold, holds, held and "good for".
        const coverage = claimsContract === 2 && COVERAGE_STATEMENT.test(sentence);
        if (!coverage && /\b(?:last|lasts|lasted|lasting|life|lifespan|rated|every|after|hold|holds|held|good for)(?:\s+[\w'-]+){0,2}\s+$/i.test(before)) continue;
        if (!new RegExp(`${SPAN_EXEMPT_BEFORE}$`, "i").test(before)) continue;
        // Class (c): "N more years", "another N years", a remaining span,
        // unless "than" follows in the sentence ("5 more years than anyone").
        const more = /^\S+\s+more\s/i.test(folded.slice(n.index)) || /\banother\s+$/i.test(before);
        if (more && !/\bthan\b/i.test(afterUnit)) continue;
        // Class (a): a thing's age, when the business is not the subject.
        // "Old" next ("30 years old", "25-year-old") or older, younger or
        // newer than directly before.
        const age = /^\s*-?\s*old\b/i.test(afterUnit) || /\b(?:older|younger|newer)\s+than\s+$/i.test(before);
        if (age && !business) continue;
      }
    }
    out.push({ match: n.match, value: n.value, measure: n.measure, index: n.index, ...(n.rangeOf !== undefined ? { rangeStart: raw[n.rangeOf]!.index } : {}) });
  }
  // KK17-P1b: plural round counts bound to a business quantity have no value,
  // so they never match the record. Copy side only.
  if (applyE1) {
    for (const m of folded.matchAll(ROUND_COUNT)) {
      // "Thousands of roofs" binds directly; "Dozens of Warren homes" and
      // "Thousands of satisfied Warren homeowners" through up to two words
      // (KK18, the P1b gap), none of them a function word.
      const words = folded.slice(m.index! + m[1]!.length).replace(/^\s+of\s+/i, "").split(/\s+/).slice(0, 3).map((w) => w.replace(/[^\w'-]/g, ""));
      let measure: string | null = null;
      let shown = "";
      for (let k = 0; k < words.length; k++) {
        const family = familyOf(words[k]);
        if (family) {
          measure = family;
          shown = `${m[1]} of ${words.slice(0, k + 1).join(" ")}`;
          break;
        }
        if (!words[k] || NOT_BETWEEN.test(words[k]!)) break;
      }
      if (measure === null) continue;
      out.push({ match: shown, value: Number.NaN, measure, index: m.index! });
    }
  }
  return out;
}

/** Fields that are identifiers or flags, never a number's support. */
// `practiceArea` routes the sale (PB1 option B, ROUTING_ONLY_FACT_KEYS in
// schemas/site.ts) and supports nothing.
const NOT_SUPPORT = new Set(["tenantId", "sample", "phone", "email", "postalCode", "street", "licenses", "townEvidence", ...ROUTING_ONLY_KEYS]);

/** Fields where a dollar amount or a percentage may stand (ruling kk16, P1 rule 6). */
const MONEY_FIELDS = new Set(["diagnosticFee", "financing", "warranty", "freeOffers", "insuranceLiability"]);

interface NumberSupport {
  money: Set<number>;
  percent: Set<number>;
  measured: Set<string>;
}

/**
 * KK21-W1: under contract 2 a fact string that says warrant or guarante
 * supports no claim number, in whatever field it sits. The warranty's terms
 * are the renderer's, so "Parts and labor: 10 years." blocks even when a
 * differentiator repeats "10-year workmanship warranty on every roof".
 */
const WARRANTY_FACT = /warrant|guarante/i;

function numberSupport(facts: FactsForOffers, fields: ReadonlySet<string> | undefined, claimsContract: ClaimsContract = 1): NumberSupport {
  const ok = (k: string) => (fields === undefined || fields.has(k)) && !NOT_SUPPORT.has(k);
  const support: NumberSupport = { money: new Set(), percent: new Set(), measured: new Set() };
  for (const [key, value] of Object.entries(facts)) {
    if (!ok(key)) continue;
    for (const t of flatten(value)) {
      if (claimsContract === 2 && WARRANTY_FACT.test(t)) continue;
      for (const n of claimNumbers(t, false)) {
        if (n.measure === "money") {
          if (MONEY_FIELDS.has(key)) support.money.add(n.value);
        } else if (n.measure === "percent") {
          if (MONEY_FIELDS.has(key)) support.percent.add(n.value);
        } else support.measured.add(`${n.value} ${n.measure}`);
      }
    }
  }
  if (ok("priceRanges")) for (const r of facts.priceRanges ?? []) (support.money.add(r.low), support.money.add(r.high));
  if (ok("jobsCompleted") && facts.jobsCompleted !== undefined) support.measured.add(`${facts.jobsCompleted} count:work`);
  if (ok("serviceArea") && facts.serviceArea.length > 0) support.measured.add(`${facts.serviceArea.length} count:area`);
  if (ok("people") && facts.people.length > 0) {
    support.measured.add(`${facts.people.length} count:staff`);
    // Past the ruling's letter, support only: the people whose role names the
    // noun ("2 named technicians" when two roles say technician).
    const techs = facts.people.filter((p) => /\btech(?:nician)?s?\b/i.test(p.role ?? "")).length;
    if (techs > 0) support.measured.add(`${techs} count:staff`);
  }
  if (ok("certifications") && facts.certifications.length > 0) support.measured.add(`${facts.certifications.length} count:certifications`);
  if (ok("hours") && alwaysOpenByHours(facts)) support.measured.add("24 time:hour");
  return support;
}

/**
 * Claim numbers in `text` that the record does not hold with the same measure
 * (KK15-P1 as scoped by ruling kk16). `supportFields` is the set of record
 * fields that may support a number; absent means every field (ADR-0026
 * contract 1). Under claims contract 2 no fact string that says warrant or
 * guarante supports a number (KK21-W1).
 */
export function unsupportedNumbers(
  text: string,
  facts: FactsForOffers,
  supportFields?: ReadonlySet<string>,
  claimsContract: ClaimsContract = 1,
): ClaimNumber[] {
  const support = numberSupport(facts, supportFields, claimsContract);
  const missing = claimNumbers(text, true, nameWord(facts), claimsContract).filter((n) =>
    Number.isNaN(n.value) ||
    n.measure === "money"
      ? !support.money.has(n.value)
      : n.measure === "percent"
        ? !support.percent.has(n.value)
        : !support.measured.has(`${n.value} ${n.measure}`),
  );
  // A range with its first end already reported is one finding, not two.
  const starts = new Set(missing.map((n) => n.index));
  return missing.filter((n) => n.rangeStart === undefined || !starts.has(n.rangeStart)).map(({ rangeStart: _r, ...n }) => n);
}

/* ------------------------------------------------------------------ */
/* License numbers (issue #227)                                         */
/* ------------------------------------------------------------------ */

/**
 * A license number as copy writes one: "License #2102214887", "Lic. No.
 * 2102214887", "License number: TEST-000000", "Licence # 21-02214887". The
 * word, then "#", "No.", "number" or a colon, then a token holding a digit.
 * Under Mich. Admin. Code R 338.1532 a wrong license number in advertising is
 * a compliance defect, and INV-9's citation test only asks that `licenses` be
 * populated, so the number itself is read here.
 */
const LICENSE_NUMBER_IN_COPY =
  /\b(?:licen[cs]e|lic\b\.?)\s*(?:(?:no\b\.?|nos?\.|num\b\.?|number)\s*[:.]?\s*#?|#|:)\s*((?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]*)/gi;

/** Case, whitespace and a leading "#" do not make two license numbers differ. */
export function normalizeLicenseNumber(raw: string): string {
  return raw.replace(/\s+/g, "").replace(/^#+/, "").toUpperCase();
}

export interface LicenseNumberInCopy {
  /** The phrase as written, "License #9999999". */
  match: string;
  /** The number alone, "9999999". */
  number: string;
  index: number;
}

/** Every license number stated in a piece of copy. */
export function licenseNumbersIn(text: string): LicenseNumberInCopy[] {
  const out: LicenseNumberInCopy[] = [];
  for (const m of foldTypography(text).matchAll(LICENSE_NUMBER_IN_COPY)) {
    const number = m[1]!.replace(/-+$/, "");
    out.push({ match: m[0].replace(/-+$/, ""), number, index: m.index ?? 0 });
  }
  return out;
}

/**
 * License numbers in copy that equal no `licenses[].number` on record, after
 * normalizing case, whitespace and a leading "#" (issue #227).
 */
export function unrecordedLicenseNumbers(text: string, facts: Pick<BusinessFacts, "licenses">): LicenseNumberInCopy[] {
  const onRecord = new Set(
    (facts.licenses ?? []).map((l) => (l.number ? normalizeLicenseNumber(l.number) : "")).filter((n) => n.length > 0),
  );
  return licenseNumbersIn(text).filter((n) => !onRecord.has(normalizeLicenseNumber(n.number)));
}

/* ------------------------------------------------------------------ */
/* Repayment periods (KK18-F1b)                                         */
/* ------------------------------------------------------------------ */

/** Credit words (ruling kk18): a sentence holding one is about credit. */
const CREDIT_WORD = /\b(?:financ\w*|loans?|lender|credit|apr|interest|pay|payment|payments|monthly)\b/i;

/**
 * A sentence with "monthly" taken out of the record's own service names and
 * price labels (KK18-F1b support, narrowed by KK19-F1d): "Monthly
 * bookkeeping" is a service's name. Only "monthly" goes: financ*, loan,
 * lender, credit, APR, interest, pay and payment in a record name stay credit
 * words ("Payment plans: $150 a month" is a payment).
 */
function withoutRecordServiceNames(sentence: string, facts: FactsForOffers): string {
  const names = [...(facts.services ?? []).map((s) => s.name), ...(facts.priceRanges ?? []).map((r) => r.label)]
    .flatMap((n) => [n, n.split(/[,:(]/)[0]!.trim()])
    .filter((n) => n.length > 0 && /\bmonthly\b/i.test(n));
  return names.reduce(
    (text, name) => text.replace(new RegExp(`\\b${escaped(name)}\\b`, "gi"), name.replace(/\bmonthly\b/gi, " ")),
    sentence,
  );
}

/** The record's financing text states the full payment schedule (1026.24(d)(2)). */
export function scheduleOnRecord(facts: FactsForOffers): boolean {
  return /\b\d+\s+(?:monthly\s+)?payments\s+of\s+\$\s?\d/i.test(facts.financing ?? "");
}

const MONTH_OR_YEAR_SPAN = new RegExp(`\\b(?:${CARDINAL})(?:\\s*-\\s*|\\s+)(?:months?|years?)\\b`, "gi");
const SPAN_BEFORE_CREDIT_NOUN = new RegExp(`\\b(?:${CARDINAL})\\s*-\\s*(?:month|year)\\s+(?:financing|loans?|terms?)\\b`, "gi");

/** E1 as P1 reads it: a span about a thing or an interval. */
function e1Exempt(before: string): boolean {
  return (
    /\b(?:last|lasts|lasted|lasting|life|lifespan|rated|every|after|hold|holds|held|good for)(?:\s+[\w'-]+){0,2}\s+$/i.test(before) ||
    !new RegExp(`${SPAN_EXEMPT_BEFORE}$`, "i").test(before)
  );
}

/**
 * KK18-F1b: a month or year span is a period of repayment, a 1026.24(d)(1)
 * triggering term, anywhere in a financing section and in any sentence that
 * holds a credit word, unless E1 exempts it; so is "N-month" or "N-year"
 * directly before financing, loan, term or terms. "84 months to pay", "Up to
 * 84 months" in a financing section and "84-month financing" are read; "Most
 * roofs last 20 to 25 years" is not. Supported only by a payment schedule on
 * record.
 */
function repaymentPeriods(sentence: string, financingSection: boolean, facts: FactsForOffers): Array<{ text: string; index: number }> {
  const out: Array<{ text: string; index: number }> = [];
  const credit = financingSection || CREDIT_WORD.test(sentence);
  const patterns = credit ? [MONTH_OR_YEAR_SPAN, SPAN_BEFORE_CREDIT_NOUN] : [SPAN_BEFORE_CREDIT_NOUN, MONTH_OR_YEAR_SPAN];
  // KK19-F1c: a month or year span whose value and unit the record's
  // financing text holds is a period of repayment wherever it is written
  // ("Up to 84 months." in an FAQ answer, against "up to 84 months" on
  // record), unless E1 exempts it.
  const financingTerms = new Set(termsOf(facts.financing ?? "").filter((t) => / [my]$/.test(t)));
  for (const pattern of patterns) {
    for (const m of sentence.matchAll(pattern)) {
      if (!credit && pattern === MONTH_OR_YEAR_SPAN && !termsOf(m[0]).some((t) => financingTerms.has(t))) continue;
      if (e1Exempt(sentence.slice(0, m.index!))) continue;
      if (out.some((o) => m.index! < o.index + o.text.length && o.index < m.index! + m[0].length)) continue;
      out.push({ text: m[0], index: m.index! });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Claims contract 2 (ADR-0026 decision 4)                              */
/* ------------------------------------------------------------------ */

/**
 * The record's certification and licence entries and the business's own name,
 * as written, folded: under contract 2 the only text in which a tenure, award
 * or rank word may stand ("GAF Master Elite Contractor" named exactly as
 * recorded). KK21-N1: `displayName` and `legalName` are entries, because a
 * name stated exactly as recorded is the business's name, not a ranking, so
 * "Best Choice Roofing is here to help." passes and "Best Choice Roofing is
 * the best roofer in Warren." still blocks on the second "best".
 */
function verbatimEntries(facts: FactsForOffers): string[] {
  const entries = [
    facts.displayName ?? "",
    facts.legalName ?? "",
    ...(facts.certifications ?? []),
    ...(facts.licenses ?? []).flatMap((l) => [l.kind, ...(l.number ? [`${l.kind} ${l.number}`, l.number] : [])]),
  ];
  return entries.map((e) => foldTypography(e).trim()).filter((e) => e.length > 0);
}

/** True when a verbatim certification or licence entry in the sentence covers [start, end). */
function verbatimEntryCovers(sentence: string, start: number, end: number, facts: FactsForOffers): boolean {
  const lower = sentence.toLowerCase();
  for (const entry of verbatimEntries(facts)) {
    const needle = entry.toLowerCase();
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) {
      if (at <= start && end <= at + needle.length) return true;
    }
  }
  return false;
}

/**
 * Support under contract 2. Tenure and award rows describe the business and
 * lose their record path: they pass only inside a verbatim certification or
 * licence entry. A warranty or guarantee sentence passes only with no term in
 * it: the model may say a warranty exists, and nothing about its terms. Every
 * other row keeps its contract 1 answer.
 */
function contract2Supported(
  id: OfferClaimId,
  supported: boolean,
  sentence: string,
  start: number,
  end: number,
  facts: FactsForOffers,
): boolean {
  if (id === "tenure" || id === "award") return verbatimEntryCovers(sentence, start, end, facts);
  if (id === "warranty" || id === "guarantee") return supported && termsOf(sentence).length === 0;
  return supported;
}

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
 * one, and "Want to text us?" offers texting. The capability claims keep the
 * exemption, because "Is the crew insured?" asserts nothing.
 *
 * Heritage, tenure and ownership claims (KK7-H) count in a question too. A
 * question that names a year, a span, a generation count, an ownership status
 * or an award presupposes it: "Why have Macomb families called us since
 * 1987?" and "Looking for a family-owned electrician?" as a title both tell
 * the reader it is true, and a question that asserts nothing ("How long have
 * you been in business?") matches no pattern. The cost is an FAQ question
 * like "Are you family owned?" on a business that is not, which is a false
 * blocker, the safe direction.
 */
const ASKED_CLAIMS: ReadonlySet<OfferClaimId> = new Set([
  // KK27-T1: "Looking for a CPA?" presupposes the title as surely as a
  // statement does. A false blocker on an FAQ question is the safe direction.
  "licensed_title",
  "free_offer",
  "text_us",
  "tenure",
  "family_owned",
  "generations",
  "locally_owned",
  "independently_owned",
  "veteran_owned",
  "woman_owned",
  "minority_owned",
  "award",
  "rank",
]);

/**
 * Claims whose rows overlap by design (kk11): "for 30 years" inside "serving
 * Warren for 30 years", "Award" inside "won the 2023 Super Service Award",
 * "Voted Best" beside "Best of Warren 2024". The offer rows keep their
 * findings exactly as before.
 */
const MERGED_IDS: ReadonlySet<OfferClaimId> = new Set(["tenure", "family_owned", "generations", "award"]);

/**
 * Sentences, each marked when it is a question. "Est. 1987" is one statement,
 * not two, so the abbreviation's period does not split it.
 */
function statements(text: string): Array<{ text: string; question: boolean }> {
  return foldTypography(text)
    .split(/(?<=[.!?])(?<!\b(?:est|estd|estab)\.)\s+|\n+/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => ({ text: s, question: s.endsWith("?") }));
}

/**
 * Offer and capability phrases in `text` that the confirmed record does not
 * carry. Empty means every offer phrase found is backed. A negated phrase ("we
 * do not offer financing") is skipped, and so is a question, except for a free
 * offer, texting, and the heritage claims, which a question can still make
 * (ruling kk7, KK7-M1 and KK7-H).
 *
 * `now` fixes the current year for tenure arithmetic ("25 years" against
 * `yearFounded`). It defaults to the clock; tests pass a date.
 */
export function unsupportedOffers(
  text: string,
  facts: FactsForOffers,
  now: Date = new Date(),
  /** The section the text comes from: a financing section reads every repayment period (KK18-F1b). */
  options: {
    financingSection?: boolean;
    /**
     * ADR-0026. Under 2 the tenure and award rows and the rank lexicon lose
     * their record support, except inside a verbatim certification or licence
     * entry, and a warranty or guarantee sentence that states a term blocks.
     * Absent means 1.
     */
    claimsContract?: ClaimsContract;
  } = {},
): UnsupportedOffer[] {
  const out: UnsupportedOffer[] = [];
  const seen = new Set<string>();
  const year = now.getUTCFullYear();
  for (const sentence of statements(text)) {
    const reported: Array<{ id: OfferClaimId; start: number; end: number }> = [];
    // Every span an award row read, supported or not: KK15-P2 leaves those to the row.
    const honorSpans: Array<{ start: number; end: number }> = [];
    for (const claim of TABLE) {
      if (sentence.question && !ASKED_CLAIMS.has(claim.id)) continue;
      for (const { text: match, index } of affirmedMatchesAt(claim.pattern, sentence.text, COPY_NEGATION)) {
        const end = index + match.length;
        if (claim.id === "award") honorSpans.push({ start: index, end });
        let supported = claim.supported(facts, match, year, { before: sentence.text.slice(0, index), after: sentence.text.slice(end) });
        if (options.claimsContract === 2) supported = contract2Supported(claim.id, supported, sentence.text, index, end, facts);
        if (supported) continue;
        // One defect, one finding: a later row's phrase inside one already
        // reported for the same claim is the same claim. Only a reported
        // phrase suppresses, so a stricter later row is still checked when an
        // earlier one passed.
        if (MERGED_IDS.has(claim.id) && reported.some((r) => r.id === claim.id && index < r.end && r.start < end)) continue;
        reported.push({ id: claim.id, start: index, end });
        const key = `${claim.id}:${match.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ claim: claim.id, match, needs: claim.needs, source: claim.source });
      }
    }
    // KK18-F1b: repayment periods, after the rows, each once per sentence.
    if (!scheduleOnRecord(facts)) {
      for (const period of repaymentPeriods(sentence.text, options.financingSection === true, facts)) {
        const end = period.index + period.text.length;
        if (reported.some((r) => r.id === "financing_terms" && period.index < r.end && r.start < end)) continue;
        reported.push({ id: "financing_terms", start: period.index, end });
        const key = `financing_terms:${period.text.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          claim: "financing_terms",
          match: period.text,
          needs: "business_facts.financing stating the full payment schedule beside the down payment and the APR (a period of repayment is a triggering term)",
          source: "INV-13; 12 CFR 1026.24(d)(1), (d)(2) and commentary; ruling kk18 (KK18-F1b)",
        });
      }
    }
    // KK15-P2: rank and honor words, after every row, each once per sentence.
    for (const { text: word, index } of affirmedMatchesAt(RANK_LEXICON, sentence.text, COPY_NEGATION)) {
      const end = index + word.length;
      if (honorSpans.some((h) => index < h.end && h.start < end)) continue;
      // Winner and finalist beside an award the rows read ("2023 Angi Super
      // Service Award finalist and winner") are that award's claim, and the
      // rows decide it, nomination and win alike (KK12-F4, KK13-F4b, KK14-F4c).
      if (/^(?:winners?|finalists?)$/i.test(word) && honorSpans.length > 0) continue;
      const phrase = rankPhrase(sentence.text, index, word, facts);
      if (phrase === null) continue;
      if (options.claimsContract === 2 ? verbatimEntryCovers(sentence.text, index, end, facts) : rankOnRecord(facts, phrase)) continue;
      const shown = [...phrase.name, word, ...phrase.after].join(" ");
      const key = `rank:${shown.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        claim: "rank",
        match: shown,
        needs: "the same rank or honor word with the same noun or place in a fact string of the record",
        source: "INV-9; ruling 2026-09-30 kk15 (KK15-P2); 16 CFR 255.0(b); MCL 445.903(1)(a), (c)",
      });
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
  now: Date = new Date(),
  claimsContract: ClaimsContract = 1,
): UnsupportedOffer | null {
  const target = action.href.trim().toLowerCase();
  const texts = action.kind === "text" || target.startsWith("sms:") || target.startsWith("smsto:");
  if (texts && facts.acceptsTexts !== true) {
    return { claim: "text_us", match: action.href, needs: "business_facts.acceptsTexts true", source: "INV-9" };
  }
  return unsupportedOffers(action.label, facts, now, { claimsContract })[0] ?? null;
}
