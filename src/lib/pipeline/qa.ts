import { ROUTING_ONLY_FACT_KEYS, type BusinessFacts, type ClaimsContract, type ProofFeed, type ReviewProvenance, type Section, type SitePage, type SitePlan } from "@/lib/schemas/site";
import { TEMPLATE_OWNED_FIELDS, isTemplateOwned } from "@/lib/industry/fact-templates";
import { theme, type ThemeId } from "@/lib/design/themes";
import {
  BANNED_HEADINGS,
  PROHIBITED_OFFERS,
  SECTION_FACTS,
  UNIVERSAL_BANNED_COPY,
  ctaFor,
  pack,
  type PackId,
} from "@/lib/industry/packs";
import {
  REVIEW_PLATFORM_SOURCE,
  foldTypography,
  freeOfferKind,
  licensedTitlesInNameUnsupported,
  unsupportedAction,
  unsupportedNumbers,
  unrecordedLicenseNumbers,
  unsupportedOffers,
  type UnsupportedOffer,
} from "@/lib/industry/offers";
import { sampleFactViolations, streetAddressIn } from "@/lib/schemas/sample";
import { cityPageGateFailures, pageCapViolations, unpublishedQueryKind } from "@/lib/seo";
import { townOfPath, townReviewFor } from "@/lib/seo/town-evidence";
import { normalizeState } from "@/lib/geo/us-states";
import { licenseRuleFor, packHasStateLicenseRule, ruleCoversLicense, ruleStateName } from "@/lib/industry/state-rules";
import { bannedPhrasePattern } from "./banned-phrase";
import { citedKey } from "./pre-gate";

/** Re-exported: the gate's matcher is the one DISCOVER uses too. */
export { bannedPhrasePattern };

/**
 * The QA gate. Stage 6 of the pipeline.
 *
 * This fails the build rather than warning. A generated site that asserts
 * something untrue about a business lands on that business's own domain under
 * their name, and the liability is theirs.
 *
 * Most of what is checked here is not taste. Reading level, word budget and
 * banned superlatives are the three largest measured effects in the conversion
 * research, and they are the three that a generator can enforce perfectly and a
 * human copywriter usually cannot. docs/06-conversion-standard.md.
 *
 * Scope, stated exactly: reading grade is gated on every page; banned phrases
 * on every section of every page and on each page's title and meta
 * description; the word budget on the home page only, because the packs define
 * a home budget and no other, and no per-page number has a source yet. Offer
 * and capability phrases (src/lib/industry/offers.ts) on every string a reader
 * sees, titles and meta descriptions included, and on every action's target;
 * a section kind listed in SECTION_FACTS only with a populated field behind it.
 */

export type Severity = "blocker" | "warning";

export interface Finding {
  severity: Severity;
  rule: string;
  where: string;
  detail: string;
}

export interface QaReport {
  passed: boolean;
  findings: Finding[];
  metrics: {
    words: number;
    readingGrade: number;
    sections: number;
  };
}

const EM_DASH = "\u2014";

export const AI_TELLS: readonly RegExp[] = [
  /\bdelve\b/i,
  /in today'?s fast-paced/i,
  /unlock the power/i,
  /game[- ]chang/i,
  /revolutioniz/i,
  /seamlessly integrat/i,
  /cutting[- ]edge solution/i,
  /it'?s not just [^.,]+, it'?s/i,
];

const PLACEHOLDERS = [/lorem ipsum/i, /\[INSERT[^\]]*\]/i, /\{\{[^}]+\}\}/, /TODO:/, /XXX/];

/**
 * KK15-P3, ruling 2026-09-30 (sprint kk15): a star rating, a review score or a
 * count of reviews never appears in copy the model writes. It renders only
 * from the ProofFeed. No business_facts field can support one: it is either
 * invented (INV-9) or it came from Google and would be Maps content at rest in
 * a stored site (INV-6, INV-21). A class, not phrases: a star glyph; a count
 * with "star" ("5 stars", "five-star", "4.9-star"); a score out of 5 ("4.9/5",
 * "4.9 out of 5"); a decimal score with average, rating, stars or score; a
 * score after rated, rating, scored or average ("rated 4.9", "Rated 5 stars"),
 * unless a unit follows ("rated 2 hours for fire"); and a count of reviews
 * ("200+ five-star reviews", "hundreds of positive reviews"). "Rated for 130
 * mph", "Class 4 impact rated" and "read our reviews" name no score.
 */
const RATING_IN_COPY: readonly RegExp[] = [
  /[\u2605\u2606\u2B50\u272A-\u2730]/,
  /\b(?:\d(?:\.\d{1,2})?|one|two|three|four|five)(?:\s*-\s*|\s+)stars?\b/i,
  /\b\d(?:\.\d{1,2})?\s*(?:\/\s*5(?:\.0)?\b|out of\s+(?:5|five)\b)/i,
  /\b\d\.\d{1,2}\s*(?:average|avg\.?|rating|rated|stars?|score)\b/i,
  // KK16-P3b(4): "for" joins the unit exemptions, so "Rated 4 for impact" passes.
  /\b(?:rated|rating(?:\s+of)?|scored?|average(?:\s+of)?)\s+(?:an?\s+)?\d(?:\.\d{1,2})?\b(?!\.\d)(?!\s*(?:%|percent|years?|yrs?|months?|days?|hours?|hrs?|minutes?|mph|amps?|volts?|psi|btus?|gallons?|degrees?|inch(?:es)?|feet|ft|lbs?|pounds?|miles?|kw|kwh|for)\b)/i,
  /\b(?:\d[\d,]*\+?|hundreds|thousands|dozens)\s+(?:of\s+)?(?:(?:five|5)[- ]star\s+|positive\s+|verified\s+|google\s+|happy\s+|glowing\s+|online\s+|customer\s+|client\s+|patient\s+)*reviews?\b/i,
];

/*
 * KK16-P3b, ruling 2026-09-30 (sprint kk16): a review score stated the way
 * sites most often state it. Read per sentence.
 * (1) A score blocks when its sentence also holds a rating word or a review
 *     platform. A score is a number from 1.0 to 5.0 with one or two decimals,
 *     "N/10", "N out of 5" or "N out of 10", "five out of five" or "ten out of
 *     ten", or "perfect score", "perfect rating" or "perfect 5". The ruling's
 *     own must-block list holds "Five out of five from Warren homeowners",
 *     "10/10 would hire again" and "Near-perfect ratings on every platform",
 *     which name no rating word or platform, so every score form except the
 *     bare decimal blocks on its own, and "perfect" reads "ratings" too. The
 *     bare decimal needs the context: "A 3.5 inch gutter" and "A 2.5 ton unit"
 *     pass.
 * (2) Rating or ratings, or rated and one word, then on, by or from and a
 *     platform: "Rated excellent on Google".
 * (3) A percentage with "of" and then reviews, reviewers, customers or
 *     clients within three words: "98% of reviewers recommend us" (KK17-P3c).
 * (4) "For" joins the unit exemptions after "rated N" (above).
 */
/**
 * KK17-P3c: a decimal directly followed by a unit word is a measurement, not
 * a score ("A 2.5 hour job", "a 2.5 ton unit", "Rated 4.5 for fire
 * resistance"). The unit words are the list in the "rated N" rule, plus ton,
 * tons, kW and hour.
 */
const MEASUREMENT_UNIT =
  "(?:%|percent|years?|yrs?|months?|days?|hours?|hrs?|minutes?|mph|amps?|volts?|psi|btus?|gallons?|degrees?|inch(?:es)?|feet|ft|lbs?|pounds?|miles?|kw|kwh|for|tons?)";
const DECIMAL_SCORE = new RegExp(`(?<![\\d.])(?:[1-4]\\.\\d{1,2}|5\\.00?)(?![\\d.]*\\d)(?!\\s*-?\\s*${MEASUREMENT_UNIT}(?![\\w]))`, "i");
const SCORE_ON_ITS_OWN =
  /\b\d{1,2}\s*\/\s*10\b|\b(?:\d{1,2}(?:\.\d)?|one|two|three|four|five|six|seven|eight|nine|ten)\s+out of\s+(?:5|10|five|ten)\b|\bperfect\s+(?:score|scores|ratings?|5(?:\.0)?)\b/i;
const RATING_WORD = /\b(?:rate|rates|rated|rating|ratings|score|scores|review|reviews|reviewer|reviewers|stars|average|give us|gave us)\b/i;
const REVIEW_PLATFORM = new RegExp(`\\b(?:${REVIEW_PLATFORM_SOURCE})\\b`, "i");
const RATED_ON_PLATFORM = new RegExp(
  `\\b(?:ratings?|rated\\s+[\\w+-]+)\\s+(?:on|by|from)\\s+(?:the\\s+)?(?:${REVIEW_PLATFORM_SOURCE})\\b`,
  "i",
);
/**
 * KK17-P3c: a percentage is a review score only with "of" and then reviews,
 * reviewers, customers or clients within three words ("98% of reviewers
 * recommend us"); "98% humidity rots decks; we review attics" is not one.
 */
const REVIEW_PERCENT = /\d+(?:\.\d+)?\s*(?:%|percent\b)\s+of\s+(?:[\w'-]+\s+){0,2}(?:reviews|reviewers|customers|clients)\b/i;

/** The first review score in one sentence by the P3b rules, or null. */
function scoreIn(sentence: string): string | null {
  const own = SCORE_ON_ITS_OWN.exec(sentence);
  if (own) return own[0];
  const decimal = DECIMAL_SCORE.exec(sentence);
  if (decimal && (RATING_WORD.test(sentence) || REVIEW_PLATFORM.test(sentence))) return decimal[0];
  const rated = RATED_ON_PLATFORM.exec(sentence);
  if (rated) return rated[0];
  const pct = REVIEW_PERCENT.exec(sentence);
  if (pct) return pct[0];
  return null;
}

/** The first rating in a piece of written copy, or null (KK15-P3, KK16-P3b). */
function ratingIn(text: string): string | null {
  for (const pattern of RATING_IN_COPY) {
    const m = pattern.exec(text);
    if (m) return m[0];
  }
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    const hit = scoreIn(sentence);
    if (hit !== null) return hit;
  }
  return null;
}

/**
 * KK15-P1 is on by default since 2026-09-30 (sprint kk17, ruling kk17's
 * switch-on condition): classes (a) to (d) are built, the fixture true
 * positives were fixed by hand as ruled and approved, and all seven fixtures
 * pass the gate with it on and no finding. Pass `null` as `claimNumbers` to
 * run the gate without it.
 */
export const CLAIM_NUMBERS_ON_BY_DEFAULT = true;

export interface ClaimNumberCheck {
  /** The record fields that may support a claim number; absent means every field. */
  support?: ReadonlySet<string>;
}

/**
 * ADR-0026 decision 4, the field checks of claims contract 2. A Claim or a
 * TrustSignal whose `sourceField` is template-owned blocks: the renderer draws
 * that fact, the model does not restate it. A `warranty` section is a
 * placeholder the renderer fills with the warranty verbatim, so it carries a
 * heading and an eyebrow only, as a `reviews` section does.
 */
function contract2Findings(section: Section, where: string): Finding[] {
  const out: Finding[] = [];
  const owned = [
    ...section.claims.map((c) => ({ field: c.sourceField, what: `Claim "${c.text}"` })),
    ...section.signals.map((sg) => ({ field: sg.sourceField, what: `Trust signal "${sg.value} ${sg.label}"` })),
    // Judged on the key the citation names (CR #66 v6 review): INV-9 now
    // resolves `business_facts.warranty` and `warranty.years` to `warranty`,
    // so the template-owned check must read the same key, or it is skipped.
  ].filter((x) => isTemplateOwned(citedKey(x.field)));
  for (const x of owned) {
    out.push({
      severity: "blocker",
      rule: "ADR-0026 template-owned-source",
      where,
      detail: `${x.what} cites business_facts.${x.field}, which the site renders from the record through a fixed template (${TEMPLATE_OWNED_FIELDS.join(", ")}). Under claims contract 2 the model never restates it. Drop it.`,
    });
  }
  if (section.kind === "warranty") {
    const filled =
      (section.body ?? "").trim() !== "" ||
      section.takeaways.length > 0 ||
      section.claims.length > 0 ||
      section.items.length > 0 ||
      section.bullets.length > 0 ||
      section.prices.length > 0 ||
      section.gallery.length > 0 ||
      section.people.length > 0 ||
      section.signals.length > 0 ||
      section.priceDrivers.length > 0;
    if (filled) {
      out.push({
        severity: "blocker",
        rule: "ADR-0026 warranty-section-content",
        where,
        detail:
          "A warranty section under claims contract 2 is a placeholder: the site renders the warranty on record verbatim as its body. Give it a heading and an eyebrow only.",
      });
    }
  }
  return out;
}

/**
 * KK15-P1, scoped by ruling kk16: claim numbers the record does not hold with
 * the same measure. The reader and the support rules are in
 * `src/lib/industry/offers.ts` (`unsupportedNumbers`).
 */
function numberFindings(
  text: string,
  where: string,
  facts: BusinessFacts,
  support: ReadonlySet<string> | undefined,
  claimsContract: ClaimsContract,
): Finding[] {
  return unsupportedNumbers(text, facts, support, claimsContract).map((n) => ({
    severity: "blocker" as const,
    rule: "INV-9 number-not-on-record",
    where,
    detail:
      `"${n.match}" states a ${n.measure.replace(/^time:/, "span in ").replace(/^count:/, "count of ")} that the confirmed record does not hold with the same measure. ` +
      "A claim number (a time, money, a percentage or a business quantity) must equal a number on record bound to the same measure. Drop it; never add a fact to keep it.",
  }));
}

/**
 * Issue #227: a license number in copy must equal a `licenses[].number` on
 * record. INV-9's citation test passes "License #9999999" citing `licenses`
 * whenever any license is on record, and R 338.1532 makes a wrong number in
 * advertising a compliance defect, so it blocks on preview and on publish.
 */
function licenseNumberFindings(text: string, where: string, facts: BusinessFacts): Finding[] {
  return unrecordedLicenseNumbers(text, facts).map((n) => ({
    severity: "blocker" as const,
    rule: "INV-9 license-number-not-on-record",
    where,
    detail:
      `"${n.match}" states a license number that equals no license number on record. ` +
      "A license number in copy must match business_facts.licenses exactly. R 338.1532. Drop it or correct it from the record; never add a license to keep it.",
  }));
}

function ratingFinding(text: string, where: string): Finding[] {
  const hit = ratingIn(text);
  if (hit === null) return [];
  return [
    {
      severity: "blocker",
      rule: "INV-9 rating-in-copy",
      where,
      detail:
        `"${hit}" states a rating or a review count in written copy. Ratings and review counts render from the ProofFeed alone, ` +
        "never from what the model writes: no business_facts field supports one (INV-9), and a Google rating typed into a stored site is Maps content at rest (INV-6, INV-21). Drop it.",
    },
  ];
}

/* -------------------------------------------------------------------------- */
/* Readability                                                                 */
/* -------------------------------------------------------------------------- */

function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return 1;
  const trimmed = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

/**
 * Flesch-Kincaid grade level.
 *
 * Unbounce, across roughly 41,000 landing pages: copy at fifth to seventh grade
 * converts at 11.1 percent, about 56 percent better than eighth to ninth grade
 * and more than double "professional" language. In commercial and professional
 * services the drop from fifth-to-seventh to eighth-to-ninth is 49 percent. It
 * is the single largest documented effect in the corpus and it is fully
 * automatable, which is why it is a gate and not a suggestion.
 *
 * Kept strict on purpose (queen, 2026-09-29, sprint kk): a sentence ends only
 * at . ! or ?, so a page's headings, eyebrows, bullets and town lists, which
 * carry no end punctuation, count as one long sentence. That scores a short,
 * fragment-heavy page (a contact page) above what a reader experiences.
 * Splitting on line breaks would be more faithful and would lower every grade,
 * home pages included, so it loosens the gate; stricter is the safe side.
 */
export function readingGrade(text: string): number {
  const sentences = text.split(/[.!?]+(?:\s|$)/).filter((s) => s.trim().length > 0).length || 1;
  const words = text.split(/\s+/).filter((w) => /[a-z]/i.test(w));
  if (words.length === 0) return 0;
  const syl = words.reduce((sum, w) => sum + syllables(w), 0);
  return 0.39 * (words.length / sentences) + 11.8 * (syl / words.length) - 15.59;
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

export function sectionText(section: Section): string {
  return [
    section.eyebrow ?? "",
    section.heading,
    ...section.takeaways,
    section.body ?? "",
    ...section.items.flatMap((i) => [i.title, i.text ?? "", i.meta ?? ""]),
    ...section.bullets,
    ...section.prices.map((p) => `${p.label} ${p.includes ?? ""}`),
    ...section.gallery.map((g) => `${g.caption} ${g.town}`),
    ...section.people.flatMap((p) => [p.name, p.role ?? "", p.credential ?? "", p.bio ?? ""]),
    ...section.signals.map((s) => `${s.value} ${s.label}`),
    ...section.priceDrivers,
    ...section.actions.map((a) => a.label),
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Text that counts against the word budget.
 *
 * Review bodies are excluded. They are the customer's words, not ours, and the
 * Unbounce word-count finding is about how much marketing copy a page asks a
 * reader to absorb. Counting a business's own reviews against its budget would
 * push the generator to show fewer of them, which is the opposite of what the
 * evidence says to do.
 */
function budgetText(section: Section): string {
  return [
    section.eyebrow ?? "",
    section.heading,
    ...section.takeaways,
    section.body ?? "",
    ...section.items.flatMap((i) => [i.title, i.text ?? ""]),
    ...section.bullets,
    ...section.priceDrivers,
    ...section.prices.map((p) => `${p.label} ${p.includes ?? ""}`),
    ...section.people.flatMap((p) => [p.bio ?? ""]),
  ]
    .filter(Boolean)
    .join("\n");
}

/** The copy on a page that counts toward its reading grade and word budget. */
function pageCopy(page: SitePage): string {
  return page.sections.map(budgetText).join("\n");
}

/* -------------------------------------------------------------------------- */
/* Banned phrase matching                                                      */
/* -------------------------------------------------------------------------- */

/** The phrases that apply to a pack, one per spelling variant ("top notch" and "top-notch" are one). */
export function bannedPhrases(extra: readonly string[] = []): string[] {
  const seen = new Map<string, string>();
  for (const phrase of [...UNIVERSAL_BANNED_COPY, ...extra]) {
    const lower = phrase.toLowerCase();
    const key = lower.replace(/[\s\-]+/g, " ").replace(/,/g, "").trim();
    if (!seen.has(key)) seen.set(key, lower);
  }
  return [...seen.values()];
}

/**
 * The rules that hold for any piece of copy a reader sees, wherever it sits:
 * a section, a page title, a meta description.
 */
function textFindings(text: string, where: string, banned: readonly string[]): Finding[] {
  const out: Finding[] = [];
  if (text.includes(EM_DASH)) {
    out.push({
      severity: "blocker",
      rule: "style em-dash",
      where,
      detail: "Em dash in generated copy. Use a comma, a colon, or two sentences.",
    });
  }

  for (const tell of AI_TELLS) {
    if (tell.test(text)) {
      out.push({ severity: "blocker", rule: "style ai-tell", where, detail: `Matched ${tell}.` });
    }
  }

  for (const placeholder of PLACEHOLDERS) {
    if (placeholder.test(text)) {
      out.push({
        severity: "blocker",
        rule: "placeholder-text",
        where,
        detail: `Unreplaced placeholder matched ${placeholder}.`,
      });
    }
  }

  // Superlatives are unfalsifiable, therefore ignored by a skeptical buyer.
  for (const phrase of banned) {
    if (bannedPhrasePattern(phrase).test(text)) {
      out.push({
        severity: "blocker",
        rule: "copy banned-phrase",
        where,
        detail: `"${phrase}" is banned. Replace it with a number, a name, or a date.`,
      });
    }
  }
  return out;
}

/**
 * A page that sells a service, as opposed to the home, about and contact
 * pages. One definition, shared with DRESS, so the gate and the reviews
 * heading rule never disagree about which pages these are.
 */
/** Opens every preview finding that waits on the owner (issue #225), so the record can say what is waived and why. */
export const PREVIEW_TODO_PREFIX = "Preview: waived until the owner adds it; blocks publish.";

export function isServicePagePath(path: string): boolean {
  return path !== "/" && !/^\/(about|contact|privacy|terms)/.test(path);
}

/** Issue #487: a town page (`/areas/<town>`) is judged by the city page gate, not as a service page. */
export function servicePages(pages: SitePage[], facts: BusinessFacts): SitePage[] {
  return pages.filter((p) => isServicePagePath(p.path) && townOfPath(p.path, facts.serviceArea) === undefined);
}

/**
 * Fields of the record that are about the record, not about the business. A
 * claim citing one is not sourced by it: `sample: true` says the business is
 * made up, which is the opposite of a fact about it (SG1), and a routing-only
 * key (`practiceArea`, PB1 option B) routes the sale and is never copy.
 */
const NOT_A_FACT = new Set<string>(["sample", ...ROUTING_ONLY_FACT_KEYS]);

/** Every string value on a page, keys excluded. */
function pageStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(pageStrings);
  if (value && typeof value === "object") return Object.values(value).flatMap(pageStrings);
  return [];
}

/**
 * INV-9's citation test (CR #66 v6). A claim cites a top-level record key
 * (`licenses`), and the key must be populated. A path into that key
 * (`licenses[0].number`, `business_facts.licenses`) names the same field, so
 * it passes only when the exact path resolves to a populated value on the
 * record: citing a licence number the record does not hold still blocks, and
 * a key that is not on the record (a singular `license`) still blocks.
 */
export function citesPopulated(facts: BusinessFacts, known: ReadonlySet<string>, sourceField: string): boolean {
  const bare = sourceField.trim().replace(/^business_facts\./, "");
  const key = citedKey(bare);
  if (!known.has(key)) return false;
  const rest = bare.slice(key.length);
  if (rest === "") return true;
  const steps = [...rest.matchAll(/\[(\d+)\]|\.([A-Za-z0-9_]+)/g)];
  if (steps.map((m) => m[0]).join("") !== rest) return false;
  let value: unknown = (facts as Record<string, unknown>)[key];
  for (const [, index, name] of steps) {
    const step = index ?? name!;
    if (Array.isArray(value) && /^\d+$/.test(step)) value = value[Number(step)];
    else if (value && typeof value === "object" && !Array.isArray(value)) value = (value as Record<string, unknown>)[step];
    else return false;
  }
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

/**
 * Fields of the record that hold something. `false` states nothing a claim can
 * rest on (`acceptsTexts: false` is the absence of the capability), and `{}`
 * is an empty record (`hours: {}` names no hour).
 */
export function populatedFields(facts: BusinessFacts): Set<string> {
  const out = new Set<string>();
  for (const [key, value] of Object.entries(facts)) {
    if (NOT_A_FACT.has(key)) continue;
    if (value === undefined || value === null || value === false) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    if (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) continue;
    out.add(key);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Offers and capabilities. INV-9, docs/07 "Offers and capability claims".     */
/* -------------------------------------------------------------------------- */

/**
 * Keys whose values are identifiers or targets, not words a reader sees. Every
 * other string on a section is copy, so a field added to Section later is
 * scanned by default rather than skipped by default.
 */
const NOT_COPY = new Set(["kind", "sourceField", "href", "path", "imageSlot", "beforeSlot", "afterSlot", "photoSlot", "provenance"]);

/** Where a copy string sits inside the value walked: keys and array indexes. */
export type CopyPath = readonly (string | number)[];

/**
 * #520: the one walk over the strings the gate reads as copy. The value is
 * rebuilt with `fn` applied to every string a reader can see, identifier keys
 * (NOT_COPY) left as they are. `copyStrings` is this walk, so a pre-gate fix
 * or a report that uses it reads exactly the fields the gate reads, and a
 * field added to Section later reaches both at once.
 */
export function mapCopyStrings<T>(value: T, fn: (text: string, path: CopyPath) => string, path: CopyPath = []): T {
  if (typeof value === "string") return fn(value, path) as T;
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((v, i) => {
      const r = mapCopyStrings(v, fn, [...path, i]);
      if (r !== v) changed = true;
      return r;
    });
    return (changed ? next : value) as T;
  }
  if (value && typeof value === "object") {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const r = NOT_COPY.has(k) ? v : mapCopyStrings(v, fn, [...path, k]);
      if (r !== v) changed = true;
      next[k] = r;
    }
    return (changed ? next : value) as T;
  }
  return value;
}

/** Every string a reader can see in a value, one per line, identifier keys excluded. */
export function copyStrings(value: unknown, out: string[] = []): string[] {
  mapCopyStrings(value, (s) => {
    out.push(s);
    return s;
  });
  return out;
}

function offerFinding(hit: UnsupportedOffer, where: string, on: string): Finding {
  return {
    severity: "blocker",
    rule: "INV-9 unsupported-offer",
    where,
    detail: `${on} "${hit.match}" (${hit.claim}) with no fact behind it. Needs ${hit.needs}. ${hit.source}. Drop the phrase; never add a fact to keep it.`,
  };
}

/** Whitespace-folded and lowercased, so terms wrapped or recased by the writer still count as present. */
function folded(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/** The copy a reader sees on one section, trust signals joined value then label (KK13-H6S). */
export function sectionCopy(section: Section): string {
  return [...copyStrings({ ...section, signals: [] }), ...section.signals.map((s) => `${s.value} ${s.label}`)].join("\n");
}

/**
 * The free offer the renderer draws terms for: the pack's offer, when the
 * record carries it with terms (`ctaFor`'s `primaryTerms`). Its label is the
 * button the terms are drawn beside. Null without a pack or without terms.
 */
export function drawnFreeOffer(packId: PackId | undefined, facts: BusinessFacts): { kind: string; label: string; terms: string } | null {
  if (!packId) return null;
  const cta = ctaFor(packId, facts);
  const kind = pack(packId).cta.offer?.kind;
  return cta.primaryTerms && kind ? { kind, label: cta.primary, terms: cta.primaryTerms } : null;
}

/** Case and whitespace blind, as the renderer matches the free label. */
export function sameActionLabel(a: string, b: string): boolean {
  const norm = (x: string) => x.trim().replace(/\s+/g, " ").toLowerCase();
  return norm(a) === norm(b);
}

/**
 * A supported free offer whose record carries terms shows them where the
 * offer is made. 16 CFR 251.1(c) puts the conditions "at the outset of the
 * offer", so the scope is the section (KK7-F1, ruling 2026-09-29 kk7).
 *
 * The pack's own offer (the free primary action) has its terms drawn by the
 * renderer, directly after every button carrying the free label, and the
 * rendered gate proves that on the HTML (`qa-rendered.ts`, KK7-F1 rules). So
 * the model's copy must name that offer only in a section carrying the free
 * action, and must not write the terms itself: a second copy repeats them and
 * a reworded one can state them wrong. A verbatim restatement, rewrapped or
 * recased, blocks (`free-offer-terms-restated`). A paraphrase cannot be told
 * from other copy by a string test; the prompt forbids it and the rendered
 * terms are always the record's own words beside it.
 *
 * Any other free offer on record with terms (a kind the pack draws no button
 * for) keeps the model-written rule: the section that names it carries its
 * terms, verbatim (ruling kk23, answer 2). For both kinds of offer, a sentence
 * naming it states no condition of the model's own (KK23-F1a), and the title
 * and meta description never name it (KK23-F1b). Offers with no terms on
 * record need nothing here.
 */
function freeOfferTermsFindings(page: SitePage, facts: BusinessFacts, packId: PackId | undefined): Finding[] {
  const offers = facts.freeOffers ?? [];
  if (!offers.some((o) => o.terms && o.terms.trim() !== "")) return [];
  const drawn = drawnFreeOffer(packId, facts);
  const withoutOffers: BusinessFacts = { ...facts, freeOffers: [] };
  const termsOf = (match: string): { kind: string; terms: string } | null => {
    const kind = freeOfferKind(match);
    const terms = offers.find((o) => o.kind === kind)?.terms?.trim();
    return terms ? { kind, terms } : null;
  };
  // The free phrases in a text, found by asking the scan with the offers taken
  // away; each one it names is an offer the record then has to carry.
  const freeHits = (text: string) => unsupportedOffers(text, withoutOffers).filter((h) => h.claim === "free_offer");
  const carriesFree = (section: Section) => drawn !== null && section.actions.some((a) => sameActionLabel(a.label, drawn.label));
  const out: Finding[] = [];
  const copies = page.sections.map((section) => folded(sectionCopy(section)));
  const placed = (kind: string, terms: string, section: Section, i: number) =>
    drawn !== null && kind === drawn.kind ? carriesFree(section) : copies[i]!.includes(folded(terms));
  for (const [i, section] of page.sections.entries()) {
    const where = `${page.path} section[${i}] (${section.kind})`;
    const seen = new Set<string>();
    for (const hit of freeHits(sectionCopy(section))) {
      const offer = termsOf(hit.match);
      if (!offer || seen.has(offer.kind)) continue;
      seen.add(offer.kind);
      if (placed(offer.kind, offer.terms, section, i)) continue;
      out.push({
        severity: "blocker",
        rule: "INV-9 free-offer-terms",
        where,
        detail:
          drawn !== null && offer.kind === drawn.kind
            ? `"${hit.match}" is in this section but the "${drawn.label}" action is not, so no terms are drawn here. Name the offer only in a section carrying that action; the site draws its terms on record ("${offer.terms}") beside it. 16 CFR 251.1(c), KK7-F1.`
            : `"${hit.match}" is in this section but its terms on record ("${offer.terms}") are not. 16 CFR 251.1(c): the conditions sit directly beside the offer, in the same section (KK7-F1).`,
      });
    }
  }
  // KK23-F1b: a title or meta description is read as an ad in a search
  // result, where no condition can sit beside it, so an offer with terms on
  // record is never named there, whatever the page below carries.
  for (const [field, text] of [
    ["title", page.title],
    ["metaDescription", page.metaDescription],
  ] as const) {
    const seen = new Set<string>();
    for (const hit of freeHits(text)) {
      const offer = termsOf(hit.match);
      if (!offer || seen.has(offer.kind)) continue;
      seen.add(offer.kind);
      out.push({
        severity: "blocker",
        rule: "INV-9 free-offer-in-search-text",
        where: `${page.path} ${field}`,
        detail: `"${hit.match}" names a free offer whose record carries terms ("${offer.terms}"). A ${field} is read as an ad in a search result, where no condition can sit beside it, so the offer is never named there. 16 CFR 251.1(c), ruling kk23 (KK23-F1b).`,
      });
    }
  }
  // KK23-F1a: a sentence naming an offer with terms states no condition of the
  // model's own. A word on the closed list blocks unless it sits inside the
  // verbatim terms of an offer the sentence names.
  for (const [i, section] of page.sections.entries()) {
    const where = `${page.path} section[${i}] (${section.kind})`;
    for (const sentence of sentencesOf(sectionCopy(section))) {
      const named = new Map<string, string>();
      for (const hit of freeHits(sentence)) {
        const offer = termsOf(hit.match);
        if (offer) named.set(offer.kind, offer.terms);
      }
      if (named.size === 0) continue;
      const lower = sentence.toLowerCase();
      const spans = [...named.values()].flatMap((terms) => occurrences(lower, folded(foldTypography(terms))));
      const words: string[] = [];
      for (const m of sentence.matchAll(OFFER_CONDITION)) {
        const start = m.index!;
        const end = start + m[0].length;
        if (spans.some(([a, b]) => a <= start && end <= b)) continue;
        words.push(m[0].toLowerCase());
      }
      if (words.length === 0) continue;
      out.push({
        severity: "blocker",
        rule: "INV-9 free-offer-condition",
        where,
        detail: `"${sentence}" names a free offer with terms on record and states a condition of its own (${[...new Set(words)].join(", ")}). Only the recorded terms, verbatim, may say who or what the offer is for. 16 CFR 251.1(c), ruling kk23 (KK23-F1a).`,
      });
    }
  }
  // The drawn offer's terms are the renderer's: the model never restates them.
  if (drawn !== null) {
    const needle = folded(drawn.terms);
    const restated = [
      ["title", folded(page.title)],
      ["metaDescription", folded(page.metaDescription)],
    ] as Array<[string, string]>;
    for (const [field, text] of restated) {
      if (text.includes(needle)) out.push(restatedFinding(`${page.path} ${field}`, drawn.terms));
    }
    for (const [i, section] of page.sections.entries()) {
      if (copies[i]!.includes(needle)) out.push(restatedFinding(`${page.path} section[${i}] (${section.kind})`, drawn.terms));
    }
  }
  return out;
}

/**
 * KK23-F1a's closed list of condition words, ruling kk23: within, only, if,
 * when, unless, until, with, per, minimum, except, excludes, limit, limited,
 * valid, subject to, must, require, requires, required, applies, expires, and
 * "for" directly before homes, new, first, customers, members, seniors or
 * residents. Case blind, whole words.
 */
const OFFER_CONDITION =
  /\b(?:within|only|if|when|unless|until|with|per|minimum|except|excludes|limit|limited|valid|subject\s+to|must|require|requires|required|applies|expires)\b|\bfor\s+(?:homes|new|first|customers|members|seniors|residents)\b/gi;

/**
 * Sentences as the offer scan splits them (offers.ts `statements`): typography
 * folded, whitespace folded, split after . ! or ? (not after "est.") and at
 * every line break, so one copy string's heading and body never join.
 */
function sentencesOf(text: string): string[] {
  return foldTypography(text)
    .split(/(?<=[.!?])(?<!\b(?:est|estd|estab)\.)\s+|\n+/i)
    .map((x) => x.replace(/\s+/g, " ").trim())
    .filter((x) => x.length > 0);
}

/** Every [start, end) where `needle` occurs in `hay`. Both already lowercased and whitespace folded. */
function occurrences(hay: string, needle: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (needle === "") return out;
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + 1)) out.push([at, at + needle.length]);
  return out;
}

function restatedFinding(where: string, terms: string): Finding {
  return {
    severity: "blocker",
    rule: "INV-9 free-offer-terms-restated",
    where,
    detail: `The copy restates the free offer's terms on record ("${terms}"), which the site draws itself beside every free action. Drop them from the copy; a second copy repeats them and a reworded one can state them wrong (KK7-F1).`,
  };
}

/* -------------------------------------------------------------------------- */
/* The gate                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Which surface a run is being built for. Governs which review provenance the
 * gate allows a reviews section to be backed by. Ruling 2026-09-21b, 10l: a
 * preview may carry an invented composite because the audience already knows
 * the site is not live; a publish run may never carry one, because it is then
 * a fabricated consumer testimonial reaching a real reader. 16 CFR Part 465.
 */
export type QaSurface = "preview" | "publish";

export function runQaGate(
  pages: SitePage[],
  facts: BusinessFacts,
  packId?: PackId,
  proof?: ProofFeed,
  surface: QaSurface = "preview",
  /**
   * KK15-P1, claim numbers. Absent means CLAIM_NUMBERS_ON_BY_DEFAULT (on);
   * `null` turns it off for one run.
   * `support` is the set of record fields that may support a number; absent
   * means every field (ADR-0026 contract 1), and contract 2 passes the record
   * minus its template-owned fields, so a warranty term in model copy blocks.
   * Contract 2 also drops every fact string that says warrant or guarante,
   * in any field (KK21-W1).
   */
  claimNumbers: ClaimNumberCheck | null | undefined = CLAIM_NUMBERS_ON_BY_DEFAULT ? {} : undefined,
  /**
   * ADR-0026. Absent means 1, the contract every stored site and fixture was
   * written under, gated exactly as before. Under 2 the template-owned fields
   * are the renderer's: see `contract2Findings` and the offer scan.
   */
  claimsContract: ClaimsContract = 1,
  tier?: string | null,
  /** Ad landing pages the command-service added to `pages`. See `pageCapViolations`. */
  landingPaths?: ReadonlySet<string>,
): QaReport {
  const contract2 = claimsContract === 2;
  // Contract 2: P1's support drops every template-owned field (ADR-0026
  // decision 4) unless a caller passes its own support set.
  if (contract2 && claimNumbers && claimNumbers.support === undefined) {
    claimNumbers = { support: new Set(Object.keys(facts).filter((k) => !isTemplateOwned(k))) };
  }
  const findings: Finding[] = [];
  const known = populatedFields(facts);
  const industry = packId ? pack(packId) : null;
  // The pack's bans plus every offer or capability label this record does not
  // carry ("Get My Free Estimate" with no free estimate on record, "Text Us"
  // with no acceptsTexts). Never `industry.cta.banned` alone.
  const bannedLabels = packId ? ctaFor(packId, facts).banned.map((b) => b.toLowerCase()) : [];
  const packBanned = new Set((industry?.cta.banned ?? []).map((b) => b.toLowerCase()));

  const home = pages.find((p) => p.path === "/") ?? pages[0];
  const homeCopy = home ? pageCopy(home) : "";
  const words = countWords(homeCopy);
  const grade = readingGrade(homeCopy);
  // One finding per phrase: a pack may repeat a universal phrase in its own list.
  const banned = bannedPhrases(industry?.bannedCopy ?? []);

  for (const page of pages) {
    // The title and meta description are copy a reader sees, in the tab and
    // in the search result, so the text rules hold for them as for a section.
    for (const [field, text] of [
      ["title", page.title],
      ["metaDescription", page.metaDescription],
    ] as const) {
      findings.push(...textFindings(text, `${page.path} ${field}`, banned));
      findings.push(...ratingFinding(text, `${page.path} ${field}`));
      findings.push(...licenseNumberFindings(text, `${page.path} ${field}`, facts));
      if (claimNumbers) findings.push(...numberFindings(text, `${page.path} ${field}`, facts, claimNumbers.support, claimsContract));

      for (const hit of unsupportedOffers(text, facts, undefined, { claimsContract })) {
        findings.push(offerFinding(hit, `${page.path} ${field}`, "States"));
      }
    }
    findings.push(...freeOfferTermsFindings(page, facts, packId));

    for (const [i, section] of page.sections.entries()) {
      const where = `${page.path} section[${i}] (${section.kind})`;
      const text = sectionText(section);

      // INV-9, the unmarked claims. An offer or capability phrase ("free
      // estimate", "24/7", "licensed and insured", "text us") asserts a fact
      // whether or not the writer filed it as a claim, so every string a reader
      // sees on the section is read, the claims' own text included.
      // A trust signal is read as one statement, value then label, the way a
      // reader sees it (KK13-H6S): "30 years" over "in Warren" is "30 years in
      // Warren", not a bare count beside a place. Only the offer scan joins them.
      const writtenCopy = sectionCopy(section);
      const offerHits = unsupportedOffers(writtenCopy, facts, undefined, { financingSection: section.kind === "financing", claimsContract });
      // KK15-P3: every string a reader sees on the section, signals joined.
      findings.push(...ratingFinding(writtenCopy, where));
      findings.push(...licenseNumberFindings(writtenCopy, where, facts));
      // KK15-P1: the same strings, less an FAQ item's title (E2: the
      // customer's own question, in the customer's voice, is not a claim).
      const claimCopy =
        section.kind === "faq"
          ? [
              ...copyStrings({ ...section, signals: [], items: section.items.map((i) => ({ ...i, title: "" })) }),
              ...section.signals.map((s) => `${s.value} ${s.label}`),
            ].join("\n")
          : writtenCopy;
      if (claimNumbers) findings.push(...numberFindings(claimCopy, where, facts, claimNumbers.support, claimsContract));
      for (const hit of offerHits) findings.push(offerFinding(hit, where, "States"));
      const offerSeen = new Set(offerHits.map((h) => `${h.claim}:${h.match.toLowerCase()}`));
      for (const action of section.actions) {
        const hit = unsupportedAction(action, facts, undefined, claimsContract);
        if (!hit || offerSeen.has(`${hit.claim}:${hit.match.toLowerCase()}`)) continue;
        // An sms: link under a "Text Us" label is one defect, already named by
        // the label. Under any other label the target is the only tell.
        if (unsupportedOffers(action.label, facts, undefined, { claimsContract }).some((h) => h.claim === hit.claim)) continue;
        findings.push(offerFinding(hit, `${where} action "${action.label}"`, "Links"));
      }

      // A section of a kind written from named fields has nothing true to say
      // when none of them holds anything. `results` maps to no field at all.
      const backing = SECTION_FACTS[section.kind];
      if (backing && !backing.some((f) => known.has(f))) {
        findings.push({
          severity: "blocker",
          rule: "INV-9 section-without-facts",
          where,
          detail:
            backing.length === 0
              ? `No business_facts field records what a "${section.kind}" section states, so it can only be invented. Remove it.`
              : `A "${section.kind}" section is written from ${backing.map((f) => `business_facts.${f}`).join(" or ")}, and none is populated. Remove it.`,
        });
      }

      if (contract2) findings.push(...contract2Findings(section, where));

      // INV-9. Every claim must trace to a populated field of the confirmed record.
      for (const claim of section.claims) {
        if (!citesPopulated(facts, known, claim.sourceField)) {
          findings.push({
            severity: "blocker",
            rule: "INV-9 unsourced-claim",
            where,
            detail: `Claim "${claim.text}" cites business_facts.${claim.sourceField}, which is absent or empty.`,
          });
        }
      }
      for (const signal of section.signals) {
        if (!citesPopulated(facts, known, signal.sourceField)) {
          findings.push({
            severity: "blocker",
            rule: "INV-9 unsourced-claim",
            where,
            detail: `Trust signal "${signal.value} ${signal.label}" cites business_facts.${signal.sourceField}, which is absent or empty.`,
          });
        }
      }

      findings.push(...textFindings(text, where, banned));

      // Round marketing numbers read as invented. A real count reads as a record.
      if (/\b\d{1,3},?\d{3}\+|\bthousands of\b|\bhundreds of\b/i.test(text)) {
        findings.push({
          severity: "warning",
          rule: "copy round-number",
          where,
          detail: "Rounded or open-ended counts read as marketing. Use the real figure from the record.",
        });
      }

      for (const action of section.actions) {
        const label = action.label.trim().toLowerCase();
        if (bannedLabels.includes(label)) {
          findings.push({
            severity: "blocker",
            rule: "cta banned-label",
            where,
            detail: packBanned.has(label)
              ? `"${action.label}" describes what the form does, not what the buyer gets. This pack forbids it.`
              : `"${action.label}" states an offer or capability this business's record does not carry. INV-9: use the pack's neutral label or drop the action.`,
          });
        }
      }

      // Regulation Z: a monthly payment figure drags the whole disclosure with it.
      if (/\$\s?\d+\s*(?:\/|\s)\s*(?:mo|month)/i.test(text)) {
        const hasTerms = /\bAPR\b/i.test(text);
        if (!hasTerms) {
          findings.push({
            severity: "blocker",
            rule: "INV-13 reg-z-triggering-term",
            where,
            detail:
              "A monthly payment amount is a triggering term. It requires APR, down payment and full repayment terms in the same place. 12 CFR 1026.24(d).",
          });
        }
      }

      // Headings that every template ships and that carry no information. The
      // leaders write headings as the reader's question or problem.
      if (BANNED_HEADINGS.includes(section.heading.trim().toLowerCase())) {
        findings.push({
          severity: "blocker",
          rule: "copy default-heading",
          where,
          detail: `"${section.heading}" is the default template heading for this section. Write the reader's question or problem instead.`,
        });
      }

      // FAQ entries are literal customer questions, or they are not an FAQ.
      if (section.kind === "faq") {
        for (const item of section.items) {
          if (!item.title.includes("?")) {
            findings.push({
              severity: "blocker",
              rule: "copy faq-not-a-question",
              where,
              detail: `"${item.title}" is not a question. FAQ headings are the words the customer would use.`,
            });
          }
        }
      }

      // A value prop that is a single abstract noun is unfalsifiable and
      // therefore worthless. Every leader's weak triad looked like this.
      if (section.kind === "trust_bar" || section.kind === "process" || section.kind === "services") {
        for (const item of section.items) {
          const words = item.title.trim().split(/\s+/);
          if (words.length === 1 && !/\d/.test(item.title) && !item.text) {
            findings.push({
              severity: "blocker",
              rule: "copy abstract-value-prop",
              where,
              detail: `"${item.title}" is a single abstract noun with nothing behind it. Make it a checkable commitment.`,
            });
          }
        }
      }

      // Raising price and then refusing it is worse than silence. Every leader
      // that separated from the pack published a number here.
      if (section.kind === "pricing" || section.kind === "fees") {
        const hasNumbers = section.prices.length > 0 || /\$\s?\d/.test(text);
        if (!hasNumbers) {
          findings.push({
            severity: "blocker",
            rule: "pricing empty-price-section",
            where,
            detail:
              "A pricing section with no number in it. Publish a range, a starting figure or a fee structure, or remove the section entirely.",
          });
        }
      }
      if (section.kind === "financing") {
        const hasNumbers = /\d/.test(text);
        if (!hasNumbers) {
          findings.push({
            severity: "blocker",
            rule: "pricing empty-financing-section",
            where,
            detail:
              "\"Financing available\" with no figure is the pattern five of six leaders shipped and it removes no objection. Publish terms or remove the section.",
          });
        }
      }

      // Review counts render from the feed or not at all. A hand-typed count
      // goes stale silently and cannot be verified by the reader.
      for (const signal of section.signals) {
        if (/review/i.test(signal.label) || /review/i.test(signal.value)) {
          findings.push({
            severity: "blocker",
            rule: "proof hand-typed-review-count",
            where,
            detail:
              "Review counts and ratings render from the live proof feed, never as a typed trust signal. See ProofFeed.",
          });
        }
      }

      // Home improvement solicitation rules, and the storm chasing language
      // that shades into insurance fraud or unlicensed adjusting. The floor
      // everywhere is FTC Act section 5 (15 U.S.C. 45, deceptive acts or
      // practices); Michigan adds R 338.1532(2). A new state's consumer
      // protection and home improvement rules get reviewed by Brendan before
      // the first site there.
      if (packId === "trades_replacement" || packId === "trades_emergency") {
        for (const { pattern, rule } of PROHIBITED_OFFERS) {
          if (pattern.test(text)) {
            findings.push({
              severity: "blocker",
              rule: "INV-11 prohibited-offer",
              where,
              detail: `Matched ${pattern}. ${rule}.`,
            });
          }
        }
      }

      // Phone numbers must match the confirmed record, tel: hrefs included.
      // A bare ten digit run is not treated as a phone number: license numbers
      // can be ten digits (Michigan's are) and were flagging as mismatches.
      const joined = JSON.stringify(section);
      const normalize = (v: string) => {
        const d = v.replace(/\D/g, "");
        return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
      };
      const declared = facts.phone ? normalize(facts.phone) : null;
      const written = joined.match(/\(?\d{3}\)?[\s.\-]\d{3}[\s.\-]\d{4}/g) ?? [];
      const dialled = joined.match(/(?:tel|sms):\+?1?\d{10}/g) ?? [];
      for (const candidate of [...written, ...dialled]) {
        const found = normalize(candidate);
        if (found.length !== 10) continue;
        if (!declared || found !== declared) {
          findings.push({
            severity: "blocker",
            rule: "contact-mismatch",
            where,
            detail: `Phone number ${candidate} does not match business_facts.phone.`,
          });
        }
      }
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Page-level and pack-level checks                                        */
  /* ---------------------------------------------------------------------- */

  // Every internal action href resolves to a page this site actually has.
  // Three of six leading sites in the teardown had 404s on their own primary
  // conversion path, which is a defect a generator should make impossible.
  const knownPaths = new Set(pages.map((p) => p.path));
  for (const page of pages) {
    for (const section of page.sections) {
      for (const action of section.actions) {
        if (!action.href.startsWith("/")) continue;
        const target = action.href.split("#")[0] ?? "";
        if (target === "" || knownPaths.has(target)) continue;
        findings.push({
          severity: "blocker",
          rule: "link internal-404",
          where: `${page.path} action "${action.label}"`,
          detail: `Points at ${action.href}, which is not a page on this site.`,
        });
      }
    }
  }

  for (const violation of pageCapViolations(pages, facts, tier, landingPaths)) {
    if (violation.kind === "reserved") {
      findings.push({
        severity: "blocker",
        rule: "tier reserved-path",
        where: violation.path,
        detail: `${violation.path} is under /go/, which is reserved for Command ad landing pages. Move the page or remove it.`,
      });
      continue;
    }
    findings.push({
      severity: "blocker",
      rule: violation.kind === "service" ? "tier service-page-cap" : "tier town-page-cap",
      where: violation.path,
      detail:
        violation.path === "*"
          ? `${violation.matched.length} ${violation.kind} pages exceed this tier's cap of ${violation.cap}. Keep the owner-confirmed order and remove the extras.`
          : `${violation.path} matches ${violation.matched.join(", ")}, outside this tier's first ${violation.cap} owner-confirmed ${violation.kind === "service" ? "services" : "towns"}.`,
    });
  }

  // Issue #487, Dec 10 target map, ranks 51 to 66: some queries get no page at all.
  for (const page of pages) {
    const kind = unpublishedQueryKind(page.path);
    if (kind === null) continue;
    findings.push({
      severity: "blocker",
      rule: "seo unpublished-query-page",
      where: page.path,
      detail: `${page.path} is a ${kind} page. The SEO target map publishes no page for it. Remove the page; reviews belong on the town and service pages as a section.`,
    });
  }

  // Issue #478 (T8): a town page publishes only with material find-and-replace
  // could not have produced (docs/08-seo-standard.md section 4).
  for (const failure of cityPageGateFailures(pages, facts)) {
    findings.push({
      severity: "blocker",
      rule: "seo city-page-gate",
      where: failure.path,
      detail: `Town page for ${failure.town} is missing ${failure.missing.join("; ")}.`,
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Reviews render from the proof feed alone. Ruling 2026-09-21b, 10l.      */
  /* ---------------------------------------------------------------------- */

  // Section.reviews is gone: a "reviews" kind section is a layout marker,
  // filled at render time from the ProofFeed, never from what WRITE returns.
  // The gate checks the feed the section will actually be filled from, and it
  // is the only place review content can come from now.
  const reviewsSections = pages.flatMap((page) =>
    page.sections
      .map((section, index) => ({ page, index, section }))
      // Issue #487: a town page draws its town's review from the record, not the feed.
      .filter((x) => x.section.kind === "reviews" && !townReviewFor(facts, page.path)),
  );

  if (reviewsSections.length > 0) {
    const locations = reviewsSections.map((r) => `${r.page.path} section[${r.index}]`).join(", ");
    const allowed: ReviewProvenance[] =
      surface === "publish" ? ["owner_supplied", "gbp_live"] : ["invented_composite", "owner_supplied"];

    if (!proof) {
      findings.push({
        severity: "blocker",
        rule: "INV-22 reviews-no-proof-feed",
        where: locations,
        detail:
          "Renders a reviews section with no ProofFeed passed to the gate. Reviews reach a page through " +
          "the proof feed alone, so runQaGate needs the site's ProofFeed to check what will actually render.",
      });
    } else {
      if (proof.aggregateProvenance && !allowed.includes(proof.aggregateProvenance)) {
        findings.push({
          severity: "blocker",
          rule: "INV-22 reviews-surface-provenance",
          where: "proof feed aggregate",
          detail:
            `The proof feed's rating and count are provenance "${proof.aggregateProvenance}", not allowed ` +
            `on a ${surface} surface. Allowed here: ${allowed.join(" or ")}. Renders on: ${locations}.`,
        });
      }
      proof.reviews.forEach((review, i) => {
        const where = `proof feed review[${i}] (${review.author})`;
        if (!allowed.includes(review.provenance)) {
          findings.push({
            severity: "blocker",
            rule: "INV-22 reviews-surface-provenance",
            where,
            detail:
              `Provenance "${review.provenance}" is not allowed on a ${surface} surface. Allowed here: ` +
              `${allowed.join(" or ")}. A publish run may never carry invented_composite. Renders on: ${locations}.`,
          });
        }
        if (!review.town) {
          findings.push({
            severity: "warning",
            rule: "reviews missing-town",
            where,
            detail: `Review by ${review.author} has no town. Town plus job type is what turns a stranger's review into a neighbor's.`,
          });
        }
        if (packId === "medical_dental") {
          if (review.ownerResponse) {
            findings.push({
              severity: "blocker",
              rule: "INV-12 hipaa-owner-response",
              where,
              detail: "Owner responses are never rendered on a medical or dental site. A reply confirming someone is a patient is a disclosure.",
            });
          }
          if (/\b[A-Z][a-z]+ [A-Z][a-z]+\b/.test(review.author)) {
            findings.push({
              severity: "blocker",
              rule: "INV-12 hipaa-patient-name",
              where,
              detail: `"${review.author}" is a full name. Medical and dental reviews render first name and last initial unless a signed authorization is on file.`,
            });
          }
        }
      });
    }
  }

  /* ---------------------------------------------------------------------- */
  /* KK28-N1: a licensed title in the recorded name. MCL 339.723.            */
  /* ---------------------------------------------------------------------- */

  // Record level, whatever the pages say: the header draws the name, so a
  // record naming an accountancy title with no licence behind it cannot render.
  for (const hit of licensedTitlesInNameUnsupported(facts)) {
    findings.push({
      severity: "blocker",
      rule: "INV-9 licensed-title-in-name",
      where: `business_facts.${hit.field}`,
      detail: `The recorded ${hit.field} carries "${hit.match}", a title MCL 339.723 reserves to licensees, and no licenses or certifications entry names it. Add the licence from the LARA lookup, or correct the name. Ruling 2026-10-01 kk28 (KK28-N1).`,
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Sample businesses. docs/03 INV-10, ruling 2026-09-29 (sprint kk).       */
  /* ---------------------------------------------------------------------- */

  if (facts.sample === true) {
    // SG1: a made-up business never reaches a publish run. generateSite
    // refuses before PLAN; this holds for a caller that gates pages directly.
    if (surface === "publish") {
      findings.push({
        severity: "blocker",
        rule: "SG1 sample-publish",
        where: "business_facts.sample",
        detail: "A sample record is made up and never publishes. It renders on /samples only.",
      });
    }
    // SG3: every value that could reach a real line, inbox, licence or mark
    // holder is fictional by construction, checked on every run.
    for (const v of sampleFactViolations(facts)) {
      findings.push({ severity: "blocker", rule: "SG3 sample-fictional-values", where: `business_facts.${v.field}`, detail: v.detail });
    }
    // SG3, the street: a sample names its town and no street. The facts are
    // checked above; this catches a street written into the copy with no fact
    // behind it, in a meta description, a directions line or a body.
    for (const page of pages) {
      const street = streetAddressIn(pageStrings(page).join("\n"));
      if (street) {
        findings.push({
          severity: "blocker",
          rule: "SG3 sample-street",
          where: page.path,
          detail: `"${street}" reads as a street address. A sample names its town and no street: a made-up street can be somebody's real one.`,
        });
      }
    }
    // SG7: no review-shaped content on a sample, invented or otherwise. A
    // reviews section renders the way it does for a buyer with no reviews.
    if (proof && (proof.reviews.length > 0 || proof.averageRating !== undefined || proof.reviewCount !== undefined)) {
      findings.push({
        severity: "blocker",
        rule: "SG7 sample-review-content",
        where: "proof feed",
        detail: "A sample carries no review, rating or count. No buyer has a proof feed today, and an invented review on a page a real reader sees is the case the 10l ruling closed.",
      });
    }
  }

  /* ---------------------------------------------------------------------- */
  /* The named methodology must propagate                                    */
  /* ---------------------------------------------------------------------- */

  // A name that appears in one place is a slogan. The best idea found on any
  // Michigan site in the teardown was a named estimate process that its own
  // author failed to carry onto the service page. This is that defect, caught.
  const method = facts.methodology;
  if (method) {
    // Match case-insensitively and without a leading article, because a name
    // like "The Deck Check" is written "the Deck Check" mid-sentence.
    const needle = method.name.replace(/^(the|our)\s+/i, "").toLowerCase();
    const mentions = (page: SitePage) =>
      page.sections.some((s) => sectionText(s).toLowerCase().includes(needle));
    for (const page of servicePages(pages, facts)) {
      if (!mentions(page)) {
        findings.push({
          severity: "blocker",
          rule: "methodology not-propagated",
          where: page.path,
          detail: `"${method.name}" is the named process but it does not appear on this service page. A method that appears once is a slogan.`,
        });
      }
    }
    if (home && !mentions(home)) {
      findings.push({
        severity: "blocker",
        rule: "methodology not-propagated",
        where: "/",
        detail: `"${method.name}" does not appear on the home page.`,
      });
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Service pages are built out of the customer's questions                 */
  /* ---------------------------------------------------------------------- */

  for (const page of servicePages(pages, facts)) {
    const faq = page.sections.find((s) => s.kind === "faq");
    const questions = faq?.items ?? [];
    if (questions.length < 3) {
      findings.push({
        severity: "blocker",
        rule: "service-page no-questions",
        where: page.path,
        detail:
          "A service page needs at least three real customer questions. The leaders build these pages out of questions; the rest write pages that only make sense to a reader who has already chosen them.",
      });
    }
    if (questions.length > 0 && !questions.some((q) => q.honest)) {
      findings.push({
        severity: "blocker",
        rule: "service-page no-honest-question",
        where: page.path,
        detail:
          "No question here has an answer that could send the reader elsewhere. At least one must, because that is what makes the rest of the page credible. Try how many estimates should I get, or when is a repair the better call.",
      });
    }
    if (!page.sections.some((s) => s.takeaways.length > 0)) {
      findings.push({
        severity: "warning",
        rule: "service-page no-takeaways",
        where: page.path,
        detail:
          "No takeaways block. It answers the page for a reader who will not scroll, and it is the shape that gets quoted when a model summarizes the page.",
      });
    }
  }

  // Reading grade on every page. The Unbounce finding (docs/06 finding 1) is
  // a per-page measurement over landing pages, and a service page is where a
  // searcher for that service lands, so the pack ceiling holds on each page,
  // not on the home page alone. The ceiling is the pack's single number.
  if (industry) {
    for (const page of pages) {
      const pageGrade = readingGrade(pageCopy(page));
      if (pageGrade > industry.readingGrade + 2) {
        findings.push({
          severity: "blocker",
          rule: "copy reading-grade",
          where: page.path,
          detail: `Reading grade ${pageGrade.toFixed(1)} exceeds the hard ceiling of ${industry.readingGrade + 2}. Shorter sentences, plainer words.`,
        });
      } else if (pageGrade > industry.readingGrade) {
        findings.push({
          severity: "warning",
          rule: "copy reading-grade",
          where: page.path,
          detail: `Reading grade ${pageGrade.toFixed(1)} is above the ${industry.readingGrade} target for this pack.`,
        });
      }
    }
  }

  if (industry && home) {
    const present = new Set(home.sections.map((s) => s.kind));

    // The data the pack cannot publish without. This list is the onboarding
    // checklist: it is what the owner has to give us before a site can exist.
    // A field marked `stateRule` is the state's ask, not the pack's: it is
    // required where the business's state has a rule for this pack, or while
    // the state is unknown, and optional in a known state with none (ADR-0033).
    const state = normalizeState(facts.region);
    const stateRule = licenseRuleFor(state, industry.id);
    //
    // Issue #225: on a preview this is the owner's to-do list, not a refusal.
    // A preview is built from public info first, and public info almost never
    // carries price ranges or job photos, so a missing field is a warning that
    // `ownerTodosFrom` (./owner-todos.ts) turns into an owner to-do. On publish
    // it stays a blocker, unchanged. A state-rule field (a licence the state
    // requires in advertising, ADR-0033) is a legal requirement, not owner
    // data, and stays a blocker on every surface.
    for (const { field, why, stateRule: byState } of industry.requiredData) {
      if (byState && state && !stateRule) continue;
      if (!known.has(field)) {
        const waived = surface === "preview" && !byState;
        findings.push({
          severity: waived ? "warning" : "blocker",
          rule: "pack missing-required-data",
          where: `business_facts.${field}`,
          detail: waived
            ? `${PREVIEW_TODO_PREFIX} The ${industry.label} pack cannot publish without ${field}. ${why}`
            : `The ${industry.label} pack cannot publish without ${field}. ${why}`,
        });
      }
    }

    for (const required of industry.required) {
      if (!present.has(required)) {
        // Issue #225: on a preview, a required section the record has no data
        // for (gallery with no gallery, pricing with no price ranges) is left
        // out and waived. Nothing is invented to fill it, and stock is never a
        // gallery. A section with no backing field list (reviews, hero,
        // process) is never waived: its absence is a writer miss.
        const backing = SECTION_FACTS[required];
        const unbacked = backing !== undefined && backing.length > 0 && !backing.some((f) => known.has(f));
        if (surface === "preview" && unbacked) {
          findings.push({
            severity: "warning",
            rule: "pack required-section-waived",
            where: home.path,
            detail: `${PREVIEW_TODO_PREFIX} The ${industry.label} pack requires a "${required}" section, and the record has no ${backing.join(" or ")} to build it from, so it is left out until the owner adds it. Nothing is invented for it.`,
          });
          continue;
        }
        findings.push({
          severity: "blocker",
          rule: "pack missing-required-section",
          where: home.path,
          detail: `The ${industry.label} pack requires a "${required}" section. Core fear: ${industry.coreFear}`,
        });
      }
    }

    // The word budget is the home page's and is checked there only. The pack
    // defines no budget for any other page and docs/06 finding 2 sources
    // none, so a service, about or contact page is not held to this number
    // until one is sourced. Reading grade and banned phrases hold everywhere.
    if (words > industry.words.max) {
      findings.push({
        severity: "blocker",
        rule: "copy word-budget",
        where: home.path,
        detail: `${words} words exceeds this pack's ceiling of ${industry.words.max}. Cut, do not condense.`,
      });
    } else if (words < industry.words.min) {
      findings.push({
        severity: "warning",
        rule: "copy word-budget",
        where: home.path,
        detail: `${words} words is under this pack's floor of ${industry.words.min}.`,
      });
    }

    // State license display rules (ADR-0033, src/lib/industry/state-rules.ts).
    // Michigan residential builders and M&A contractors: R 338.1532(1). The
    // gate blocks when the business's own state has a rule for this pack and
    // the license details are missing. It also blocks when the state is
    // missing or unreadable and some state has a rule for this pack, so a
    // Michigan builder cannot slip through on a blank region. A known state
    // with no rule for the pack gets a reminder, never a block. A pack with
    // no state rule anywhere gets neither.
    if (!state) {
      if (packHasStateLicenseRule(industry.id)) {
        findings.push({
          severity: "blocker",
          rule: "INV-11 state-unknown",
          where: "business_facts.region",
          detail: "Add the business's state before publishing.",
        });
      }
    } else if (stateRule) {
      const where = ruleStateName(state);
      // Issue #227: a generic, empty or unknown kind ("License") is held to the
      // rule. Only a kind that clearly names another license is let through.
      const covered = facts.licenses.filter((l) => ruleCoversLicense(stateRule, l.kind));
      if (covered.length > 0) {
        const hasNumber = covered.some((l) => l.number && l.number.trim().length > 0);
        if (stateRule.requires.includes("licensedName") && !facts.legalName.trim() && !facts.displayName.trim()) {
          findings.push({
            severity: "blocker",
            rule: `INV-11 ${stateRule.id}-name`,
            where: "business_facts.legalName",
            detail: `${where} requires the licensed name in advertising for this trade. ${stateRule.citation}. Collect it before publishing.`,
          });
        }
        if (stateRule.requires.includes("licenseNumber") && !hasNumber) {
          findings.push({
            severity: "blocker",
            rule: `INV-11 ${stateRule.id}-license`,
            where: "business_facts.licenses",
            detail: `${where} requires the license number in advertising for this trade. ${stateRule.citation}. Collect it before publishing.`,
          });
        }
        if (stateRule.requires.includes("streetAddress") && !facts.street?.trim()) {
          findings.push({
            severity: "blocker",
            rule: `INV-11 ${stateRule.id}-address`,
            where: "business_facts.street",
            // Issue #227: the owner reads this. It names the /account step
            // that collects the street (`src/app/_lib/accounts/owner-address.ts`).
            detail: `${where} requires your business street address on your site for this trade (${stateRule.citation}). A PO box or a phone number alone does not count. Add your street address on your account page, in the step that checks your business facts.`,
          });
        }
      }
    } else if (packHasStateLicenseRule(industry.id)) {
      findings.push({
        severity: "warning",
        rule: "INV-11 state-license-display",
        where: "business_facts.region",
        detail: "Check this state's license display rule before publishing.",
      });
    }
  }

  const blockers = findings.filter((f) => f.severity === "blocker");
  return {
    passed: blockers.length === 0,
    findings,
    metrics: { words, readingGrade: Math.round(grade * 10) / 10, sections: home?.sections.length ?? 0 },
  };
}

/* -------------------------------------------------------------------------- */
/* Palette contrast                                                            */
/* -------------------------------------------------------------------------- */

function channel(hex: string, at: number): number {
  const v = parseInt(hex.slice(at, at + 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function luminance(hex: string): number {
  const h = hex.replace("#", "");
  return 0.2126 * channel(h, 0) + 0.7152 * channel(h, 2) + 0.0722 * channel(h, 4);
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Every theme must pass AA on every pair it actually renders, checked as a test
 * rather than reviewed by eye. Because the model only picks a theme id, a
 * generated site cannot invent a failing palette.
 */
export function checkTheme(id: ThemeId): Finding[] {
  const t = theme(id);
  const findings: Finding[] = [];
  const c = t.color;
  const pairs: Array<[string, string, string]> = [
    [c.ink, c.surface, `${id}: body text on surface`],
    [c.ink, c.surfaceAlt, `${id}: body text on the banded surface`],
    [c.inkMuted, c.surface, `${id}: secondary text on surface`],
    [c.inkMuted, c.surfaceAlt, `${id}: secondary text on the banded surface`],
    [c.accentInk, c.accent, `${id}: button text on the accent`],
    [c.accent, c.surface, `${id}: accent marks on surface`],
    [c.accent, c.surfaceAlt, `${id}: accent marks on the banded surface`],
  ];
  for (const [fg, bg, label] of pairs) {
    const ratio = contrastRatio(fg, bg);
    if (ratio < 4.5) {
      findings.push({
        severity: "blocker",
        rule: "wcag contrast",
        where: label,
        detail: `Contrast ratio ${ratio.toFixed(2)} is below the 4.5 minimum for ${fg} on ${bg}.`,
      });
    }
  }
  return findings;
}

/** The plan must pick a theme its industry pack allows. */
export function checkPlanFit(plan: SitePlan): Finding[] {
  const industry = pack(plan.pack);
  if (industry.themes.includes(plan.theme)) return [];
  return [
    {
      severity: "blocker",
      rule: "pack theme-mismatch",
      where: "plan.theme",
      detail: `Theme "${plan.theme}" is not in the ${industry.label} pack's allowed set (${industry.themes.join(", ")}).`,
    },
  ];
}

/**
 * Issue #67: the text rules and the rating rule that hold for any copy a
 * reader sees, for one owner-typed string outside a page (the offer banner).
 * Same phrases and patterns as a page section, the pack's bans included.
 */
export function standaloneCopyFindings(text: string, where: string, packId?: PackId): Finding[] {
  const banned = bannedPhrases(packId ? pack(packId).bannedCopy : []);
  return [...textFindings(text, where, banned), ...ratingFinding(text, where)];
}
