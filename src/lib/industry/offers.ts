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
 *
 * Legal footing, verified 2026-09-29 and 2026-09-30 at the sources named in
 * docs/07: the FTC Guide on "free" (16 CFR 251.1(a)(2), (b)(1), (c)), the FTC
 * Endorsement Guides on an organization's name or seal (16 CFR 255.0(b)), and
 * the Michigan Consumer Protection Act, MCL 445.903(1)(a), (c), (g), (bb).
 * Counsel confirms before a real customer relies on this list; it is a floor,
 * not legal advice.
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
  /** `year` is the current calendar year, for tenure arithmetic. */
  supported: (facts: FactsForOffers, match: string, year: number) => boolean;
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
 * decades; unless warranty, guarantee, old, life or last follows within three
 * words ("over 20 years old", "decades-old", "30 years of life").
 *
 * Three exemptions stand before the match, each narrower than any tenure
 * phrasing. A warranty or guarantee word within three words before ("labor is
 * warrantied for 2 years") is a promise the warranty and guarantee rows already
 * hold to the record. A named thing with an age verb ("a furnace operating for
 * 15 years", "shingles rated for 50 years", "roofs that have lasted for
 * decades") is about the thing, which kk7's furnace case already pinned. Papers
 * with a keeping verb ("we keep your records for seven years") are a retention
 * period. The verb alone exempts nothing: "Operating for 30 years" and "we
 * have been running for 30 years" are the business, and they block.
 */

/** Things whose age a sentence states. Not people, not the business. */
const EQUIPMENT =
  "furnaces?|boilers?|heaters?|roofs?|shingles?|panels?|systems?|units?|engines?|motors?|outboards?|pumps?|appliances?|cars?|vehicles?|trucks?|boats?|cabinets?|windows?|gutters?|siding|pipes?|tanks?|batter(?:y|ies)|fixtures?|compressors?|condensers?|parts|equipment";

/** Papers a business keeps, and how long it keeps them: "records are kept for seven years". */
const RECORDS = "records?|receipts?|files?|returns?|documents?|copies|statements?|versions?";

const SPAN_EXEMPT_BEFORE =
  `(?<!\\b(?:warrant\\w*|guarante\\w*)(?:\\s+[\\w'-]+){0,2}\\s+)` +
  `(?<!\\b(?:${EQUIPMENT})\\s+(?:that\\s+)?(?:(?:has|have|had|is|are|was|were)\\s+)?(?:been\\s+)?(?:operating|running|lasts?|lasted|lasting|rated|installed|in use|in service)\\s+(?:for\\s+)?)` +
  `(?<!\\b(?:${RECORDS})\\s+(?:(?:are|is|were|was|get|gets)\\s+)?(?:kept|retained|stored|archived|held|saved)\\s+(?:for\\s+)?)` +
  `(?<!\\b(?:keep|keeps|retain|retains|store|stores|archive|archives|save|saves)\\s+(?:(?:your|the|all|our|every|each)\\s+)?(?:${RECORDS})\\s+(?:for\\s+)?)`;

/** Warranty, guarantee, old, life or last within the next three words. */
const SPAN_EXEMPT_AFTER = "(?!(?:[\\s,-]+[\\w']+){0,2}[\\s,-]+(?:warrant\\w*|guarante\\w*|old|life\\w*|last\\w*)\\b)";

const TENURE_SPAN_BARE = new RegExp(
  `${SPAN_EXEMPT_BEFORE}(?:\\bfor\\s+${SPAN}|\\b(?:over|more than|nearly|almost|upwards of|close to)\\s+${SPAN_CORE}|\\bcelebrating\\s+${SPAN}|\\b(?:${CARDINAL})${PLUS}\\s*-?\\s*years?|\\b(?:(?:${CARDINAL})\\s+)?decades)\\b${SPAN_EXEMPT_AFTER}`,
  "i",
);

const ORDINAL =
  "\\d{1,3}(?:st|nd|rd|th)|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ](?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|twentieth|thirtieth|fortieth|fiftieth|sixtieth|seventieth|eightieth|ninetieth|hundredth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth";

/** "Now in our 38th year", "our twenty-fifth anniversary" (KK11-H1). */
const TENURE_ORDINAL = new RegExp(`\\bour\\s+(${ORDINAL})\\s+(?:year|anniversary)\\b${SPAN_EXEMPT_AFTER}`, "i");

/**
 * A two-digit year (KK11-H1): "since '87", "est. '87", "Est. 87". After since,
 * established, founded, opened or started the apostrophe is required, so "since
 * 10 this morning" is not a year; after est. it is optional.
 */
const TENURE_YEAR_SHORT =
  /(?<!\b(?:built|constructed|manufactured)\s)\b(?:(?:since|established|founded|opened|started)(?:\s+(?:in|back in))?\s+'|(?:est|estd|estab)\.?\s*'?)(\d{2})\b(?!\s*(?:%|percent))/i;

/** "Our Nth year" or "Nth anniversary" needs N at most the current year minus yearFounded, which never overstates. */
function ordinalSupported(facts: FactsForOffers, match: string, year: number): boolean {
  const m = TENURE_ORDINAL.exec(match);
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

const GENERATIONS = new RegExp(
  `\\b(?:(?:${GENERATION_COUNT}|multiple|several|many)[- ]generations?(?:\\s+of${CUSTOMER_TAIL})?|multi-?generational)\\b|\\bgenerations of\\b${CUSTOMER_TAIL}?`,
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
  /\bvoted (?:the )?(?:#\s?1|number one|best|top|favou?rite|most)\b|\b(?:reader|people|viewer|consumer|community)(?:'?s'?)? choice\b|\bbest of houzz\b|\bhall of fame\b/i;

/**
 * "Best of" a place and a year (KK11-H2): "Recognized as Best of Warren 2024",
 * "Best of Macomb County, 2024", "2024 Best of Warren". A local honor names who
 * gave it and when, like any award.
 */
const BEST_OF =
  /\bbest of\s+(?:the\s+)?(?:(?!(?:since|for|from|through|until)\b)[\w.'&-]+,?\s+){1,4}?\(?(?:19|20)\d{2}\b|\b(?:19|20)\d{2}\s+best of\s+(?:the\s+)?[\w.'&-]+(?:\s+(?:county|township|city|area|shores|heights|hills|park|woods|farms))?\b/i;

const AWARD_FIELDS: readonly FactField[] = ["description", "differentiators", "certifications"];

const YEAR_TOKEN = /^(?:19|20)\d{2}$/;

/** Words that open an award phrase without naming it: "the", "our", "proud", "see". */
const AWARD_LEAD = new Set([
  "a", "an", "the", "our", "my", "your", "their", "its", "his", "her", "this", "that", "these", "those",
  "see", "view", "proud", "proudly",
]);

/** Words that describe an award without naming it: "an industry award", "multiple local awards". */
const AWARD_GENERIC = new Set([
  "local", "industry", "national", "regional", "state", "top", "major", "prestigious", "recent", "many",
  "multiple", "several", "numerous", "various", "other",
]);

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

/**
 * The name an award phrase gives, split into words and years, or null when it
 * names none ("award-winning", "an award", "multiple industry awards").
 * After won, received, winner of and the like, the name is what follows, from
 * its first capitalized word or digit. Before a bare "Award" or "Award winner",
 * it is the run of capitalized words and digits that ends at it. A name is
 * capitalized or dated; "won the super service award" in lowercase names none
 * and falls back to any award on record, a gap docs/07 records.
 */
function awardName(match: string): { words: string[]; years: string[] } | null {
  if (/award[- ]winning/i.test(match)) return null;
  const verb = new RegExp(`^(?:${AWARD_VERB})\\s+`, "i").exec(match);
  let body = match.slice(verb ? verb[0].length : 0);
  const after = /,?\s+(?:in\s+)?\(?((?:19|20)\d{2})\)?$/i.exec(body);
  if (after) body = body.slice(0, after.index);
  body = body.replace(/[- ](?:winners?|recipients?)$/i, "").replace(/\s*\bawards?$/i, "");
  let tokens = tokensOf(body);
  if (!verb) {
    // The run of name words that ends at "Award": "Proud 2023 Angi Super Service".
    const run: string[] = [];
    for (let i = tokens.length - 1; i >= 0; i--) {
      const t = tokens[i]!;
      if (nameLike(t) || (AWARD_CONNECTOR.test(t) && i > 0 && nameLike(tokens[i - 1]!) && run.length > 0)) run.unshift(t);
      else break;
    }
    tokens = run;
  }
  while (tokens.length > 0) {
    const t = tokens[0]!;
    const count = !YEAR_TOKEN.test(t) && numberOf(t) !== null;
    if (AWARD_LEAD.has(t.toLowerCase()) || AWARD_CONNECTOR.test(t) || count) tokens.shift();
    else break;
  }
  if (after) tokens.push(after[1]!);
  if (tokens.length === 0) return null;
  if (tokens.every((t) => AWARD_GENERIC.has(t.toLowerCase()))) return null;
  if (!tokens.some(nameLike)) return null;
  // "received the prestigious Super Service Award": the name starts at "Super".
  while (tokens.length > 0 && !nameLike(tokens[0]!)) tokens.shift();
  return { words: tokens.filter((t) => !YEAR_TOKEN.test(t)), years: tokens.filter((t) => YEAR_TOKEN.test(t)) };
}

/**
 * A phrase's words in order on record, any punctuation or spacing between
 * them, not negated, with every year in the same fact string (KK11-H2, H4).
 * "Angi Super Service Award 2023" on record supports "won the 2023 Super
 * Service Award"; "Award-winning roofer" supports no named award.
 */
function namedOnRecord(facts: FactsForOffers, words: readonly string[], years: readonly string[]): boolean {
  const evidence = new RegExp(`(?<![\\w&])${words.map(escaped).join("[^\\w&]+")}(?![\\w&])`, "i");
  return factText(facts, AWARD_FIELDS).some(
    (t) => affirmedMatches(evidence, t).length > 0 && years.every((y) => new RegExp(`\\b${y}\\b`).test(t)),
  );
}

/** A named award needs its name and year on record (KK11-H4); an unnamed one needs any award on record. */
function awardSupported(facts: FactsForOffers, match: string): boolean {
  const name = awardName(match);
  if (!name) return stated(facts, AWARD_FIELDS, /\bawards?\b|\baward[- ]winning\b/i);
  return namedOnRecord(facts, [...name.words, "award"], name.years) || namedOnRecord(facts, [...name.words, "awards"], name.years);
}

/** "Best of Warren 2024" needs "Best of Warren" and 2024 on record (KK11-H2). */
function bestOfSupported(facts: FactsForOffers, match: string): boolean {
  const tokens = tokensOf(match);
  return namedOnRecord(
    facts,
    tokens.filter((t) => !YEAR_TOKEN.test(t)),
    tokens.filter((t) => YEAR_TOKEN.test(t)),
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
  ...[TENURE_SPAN_AFTER, TENURE_SPAN_FOR, TENURE_SPAN_ADJ, TENURE_SPAN_BARE].map(
    (pattern): OfferClaim => ({
      id: "tenure",
      pattern,
      needs: "business_facts.yearFounded, with the span at most the current year minus it (strictly less for over or more than)",
      source: "INV-9; FTC Act s. 5 express and implied claims; MCL 445.903(1)(c), (bb)",
      supported: spanSupported,
    }),
  ),
  {
    id: "tenure",
    pattern: TENURE_ORDINAL,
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
    needs: "an award in description, differentiators or certifications; a named award by its name, and its year when the copy gives one",
    source: "INV-9; 16 CFR 255.0(b); MCL 445.903(1)(a), (c)",
    supported: awardSupported,
  },
  {
    id: "award",
    pattern: BEST_OF,
    needs: "the same \"Best of\" place and year in description, differentiators or certifications",
    source: "INV-9; 16 CFR 255.0(b); MCL 445.903(1)(a), (c)",
    supported: bestOfSupported,
  },
  {
    id: "award",
    pattern: VOTED,
    needs: "the same poll or list honor in description, differentiators or certifications",
    source: "INV-9; 16 CFR 255.0(b); MCL 445.903(1)(a), (c)",
    supported: (facts) => stated(facts, AWARD_FIELDS, VOTED),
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
export function unsupportedOffers(text: string, facts: FactsForOffers, now: Date = new Date()): UnsupportedOffer[] {
  const out: UnsupportedOffer[] = [];
  const seen = new Set<string>();
  const year = now.getUTCFullYear();
  for (const sentence of statements(text)) {
    const reported: Array<{ id: OfferClaimId; start: number; end: number }> = [];
    for (const claim of TABLE) {
      if (sentence.question && !ASKED_CLAIMS.has(claim.id)) continue;
      for (const { text: match, index } of affirmedMatchesAt(claim.pattern, sentence.text, COPY_NEGATION)) {
        if (claim.supported(facts, match, year)) continue;
        const end = index + match.length;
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
): UnsupportedOffer | null {
  const target = action.href.trim().toLowerCase();
  const texts = action.kind === "text" || target.startsWith("sms:") || target.startsWith("smsto:");
  if (texts && facts.acceptsTexts !== true) {
    return { claim: "text_us", match: action.href, needs: "business_facts.acceptsTexts true", source: "INV-9" };
  }
  return unsupportedOffers(action.label, facts, now)[0] ?? null;
}
