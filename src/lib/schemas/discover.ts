import { z } from "zod";
import { PACKS, UNIVERSAL_BANNED_COPY } from "@/lib/industry/packs";
import { bannedPhrasePattern } from "@/lib/pipeline/banned-phrase";

/**
 * DISCOVER's output contract. INV-23: a crawl of a prospect's own website
 * extracts facts, never phrasing.
 *
 * The boundary is enforced here, by construction, rather than by the crawler's
 * good behavior. A `FactCandidate` is a closed union over twelve field names.
 * Every value is a number, a date, a digit string, an enum member, a small
 * structured object, or a short string that has passed a character class, a
 * length cap, a word cap, a sentence-shape refusal, a rhetoric refusal and a
 * superlative refusal. There is no field on any variant that can carry a
 * paragraph, a snippet, "context", or the sentence a fact was found in, and
 * every object is strict, so an extra key fails the parse instead of being
 * stripped in silence.
 *
 * The INV-23 test, verbatim: "a value fit for `own_site` is a name, a number, a
 * date, an address, or a short noun phrase drawn from an enumerable list. A
 * clause built around a verb doing rhetorical work is not a fact and is never
 * extracted." A value this schema refuses is absent from the crawl output, and
 * absence is correct (INV-9). A false refusal costs one field the customer
 * types at CONFIRM; a false admission lands someone else's sentence, or an
 * unverifiable superlative wearing a `sourceField`, on a site we sell.
 */

/* -------------------------------------------------------------------------- */
/* The closed field set                                                        */
/* -------------------------------------------------------------------------- */

export const FACT_FIELDS = [
  "displayName",
  "street",
  "city",
  "region",
  "postalCode",
  "phone",
  "email",
  "hours",
  "services",
  "licenseNumbers",
  "serviceArea",
  "foundedYear",
] as const;
export const FactField = z.enum(FACT_FIELDS);
export type FactField = z.infer<typeof FactField>;

/**
 * How a value was found. Structured signals rank above patterns; the collator
 * in `src/lib/pipeline/discover/extract.ts` keeps the highest ranked source for
 * a duplicated value. There is no "model" member and there never will be:
 * DISCOVER makes no model call (INV-9, INV-23).
 */
export const EXTRACTION_METHODS = [
  "json_ld",
  "microdata",
  "microformat",
  "tel_link",
  "mailto_link",
  "site_name_meta",
  "title",
  "nav_link",
  "labelled_text",
  "address_pattern",
  "phone_pattern",
] as const;
export const ExtractionMethod = z.enum(EXTRACTION_METHODS);
export type ExtractionMethod = z.infer<typeof ExtractionMethod>;

/* -------------------------------------------------------------------------- */
/* Refusal reasons                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Every refusal carries one of these as its zod issue message, so the crawl log
 * can count refusals by reason without ever persisting the refused text. A
 * refused value is somebody's phrasing by definition, and writing it into a
 * log would land it on disk by the back door.
 */
export const REFUSAL_REASONS = [
  "not_a_string",
  "empty",
  "too_long",
  "too_many_words",
  "charset",
  "sentence_shape",
  "rhetoric",
  "superlative",
  "format",
  "out_of_range",
  "unknown_region",
  "structure",
] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

export function isRefusalReason(message: string): message is RefusalReason {
  return (REFUSAL_REASONS as readonly string[]).includes(message);
}

/* -------------------------------------------------------------------------- */
/* Superlatives and ranking claims                                             */
/* -------------------------------------------------------------------------- */

/**
 * The QA gate's banned copy, imported and never retyped: the universal list plus
 * every pack's own list, which is exactly what `runQaGate` checks generated copy
 * against. A crawled value carrying one of these is the INV-23 laundering case
 * in its plainest form: an old site's unfalsifiable phrase arriving in a facts
 * field where the gate would treat it as sourced.
 */
export const QA_BANNED_PHRASES: readonly string[] = Array.from(
  new Set(
    [...UNIVERSAL_BANNED_COPY, ...Object.values(PACKS).flatMap((p) => p.bannedCopy)].map((p) =>
      p.toLowerCase(),
    ),
  ),
);

const NUMBER_WORD = (() => {
  const units = "one|two|three|four|five|six|seven|eight|nine";
  const teens = "ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen";
  const tens = "twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety";
  return `(?:(?:a|one)\\s+hundred|hundred|(?:${tens})(?:[\\s-]+(?:${units}))?|${teens}|${units}|a\\s+dozen|dozen)`;
})();

/** F6 pattern 1: one to one hundred, or a dozen, in words, before years, decades or generations. */
const TENURE_IN_WORDS = new RegExp(`\\b${NUMBER_WORD}\\s*\\+?[\\s-]+(?:years?|yrs?|decades?|generations?)\\b`, "i");

/** F6 pattern 2's closed brand list, verbatim from docs/03. Multi-word brands take a space or a hyphen. */
export const PROGRAM_BRANDS = [
  "carrier",
  "trane",
  "lennox",
  "rheem",
  "ruud",
  "goodman",
  "bryant",
  "american[\\s-]+standard",
  "york",
  "daikin",
  "mitsubishi",
  "generac",
  "kohler",
  "gaf",
  "owens[\\s-]+corning",
  "certain[\\s-]?teed",
  "iko",
  "tamko",
  "atlas",
  "james[\\s-]+hardie",
  "andersen",
  "pella",
  "marvin",
] as const;

/** A listed brand, then at most two words, then a program noun: the noun is within three words of the brand. */
const MANUFACTURER_PROGRAM = new RegExp(
  `\\b(?:${PROGRAM_BRANDS.join("|")})(?:['\u2019]s)?\\b(?:[\\s/-]+[^\\s/-]+){0,2}?[\\s/-]+(?:dealers?|installers?|contractors?|specialists?|pros?|partners?|members?)\\b`,
  "i",
);

/**
 * INV-23's own named refusals, which the QA list does not carry because it was
 * written for generated copy rather than for crawled values: superlatives and
 * ranking claims ("best", "most trusted", "number one"), and unverifiable
 * claims (an award, a certification, a years-in-business figure). These are
 * additions to the imported list, not a copy of it.
 */
const RANKING_AND_CLAIM_PATTERNS: readonly RegExp[] = [
  /\bbest\b/i,
  /\bmost\b/i,
  /#\s?1\b/,
  /\bno\.\s?1\b/i,
  /\bnumber\s+one\b/i,
  /\btop[- ](?:rated|ranked|choice|pick|quality)\b/i,
  /\b(?:leading|finest|greatest|unmatched|unrivaled|unrivalled|superior|elite|ultimate|perfect)\b/i,
  /\btrusted\b/i,
  /\brated\b/i,
  /\baward/i,
  /\bcertifi/i,
  /\baccredit/i,
  /\bguarantee/i,
  /\b\d+\+?\s*(?:years?|yrs?)\b/i,
  /\bexpert/i,
  /\bprofessional(?:s|ly)?\b/i,
  /\baffordable\b/i,
  /\bcheapest\b/i,
  // Compliance merge condition F4, 2026-09-23 (docs/03 INV-23, review-only
  // residuals): credential, endorsement and tenure claims. Each is an
  // unverifiable claim the crawl cannot corroborate, so none may arrive in a
  // facts field wearing a `sourceField`. False refusals are accepted by
  // design, INV-9's asymmetry: "Preferred Plumbing" is refused as a name and
  // the customer types it at CONFIRM.
  /\blicen[cs]ed\b/i,
  /\binsured\b/i,
  /\bbonded\b/i,
  /\bpreferred\b/i,
  /\bvoted\b/i,
  /\bfavou?rites?\b/i,
  /\bwinn(?:er|ers|ing)\b/i,
  /\bbbb\b/i,
  /(?:^|[^a-z0-9])a\+/i,
  /\bwarrant(?:y|ies|ied)\b/i,
  /\bowned\b/i,
  /\bsince\s*'?\d{2,4}\b/i,
  // Directory badges. "Angi Super Service" carries none of the terms above
  // and is an award in all but name, so the badge vocabulary is named too.
  /\bangi(?:e'?s(?:\s+list)?)?\b/i,
  /\bhome\s?advisor\b/i,
  /\bsuper\s+service\b/i,
  /\btop\s+pro\b/i,
  /\bscreened\b/i,
  // Compliance residual F5, 2026-09-23 (docs/03 INV-23): the second probe.
  // License shorthand and license classes. "Master" alone is not refused, so
  // "Master Bath Remodel" survives; only master followed by a trade title is.
  /\blic\b/i,
  /\bjourneym[ae]n\b/i,
  /\bmaster\s+(?:plumbers?|electricians?|hvac|mechanics?|builders?|carpenters?|craftsm[ae]n|technicians?|installers?|roofers?|gas\s?fitters?|pipe\s?fitters?|licen)/i,
  // Manufacturer and program status. "Dealer" alone is not refused; the claim
  // is the authorization or the program tier in front of it.
  /\bauthori[sz]ed\b/i,
  /\bfactory\b/i,
  /\benergy\s?star\b/i,
  /\bpartner\b/i,
  /\bpresident'?s'?\s+club\b/i,
  /\bplatinum\b/i,
  /\b(?:diamond|gold|silver|bronze)\s+(?:contractors?|dealers?|installers?|partners?|members?|pros?|providers?|certified)\b/i,
  // Platform badges.
  /\bhouzz\b/i,
  /\bnextdoor\b/i,
  /\byelp\b/i,
  /\bthumbtack\b/i,
  /\bfaves?\b/i,
  // Star ratings, numeric or spelled.
  /\b(?:\d(?:\.\d)?|one|two|three|four|five)[\s-]*stars?\b/i,
  // Tenure written as a label rather than through a structured founding date.
  /\b(?:est\.?|est['\u2019]?d\.?|established|founded)\s*(?:in\s+)?'?\d{2,4}\b/i,
  // Compliance residual F6, 2026-09-28 (docs/03 INV-23, "F6, open"), pattern 1:
  // tenure in words. A number word before years, decades or generations; half
  // a century; and generations and decades on their own, which carry no other
  // meaning in a name or a service.
  TENURE_IN_WORDS,
  /\bhalf\s+a\s+century\b/i,
  /\bgenerations?\b/i,
  /\bdecades?\b/i,
  // F6 pattern 2: a manufacturer program. A closed brand list followed within
  // three words by a program noun. A brand before an ordinary service noun
  // ("Carrier Furnace Repair") is a service fact and stays admitted.
  MANUFACTURER_PROGRAM,
  /\bshingle[\s-]?master\b/i,
  /\bpowerpro\b/i,
  // F6 pattern 3: a certification body and platform badges. NATE is matched
  // case-sensitively, so "Nate's Plumbing" survives; "Porch Repair" survives
  // because only "Porch Pro" is the badge. EPA is the body behind RRP.
  /\bNATE\b/,
  /\brrp\b/i,
  /\bepa\b/i,
  /\bbuild\s?zoom\b/i,
  /\bporch\s*pros?\b/i,
];

/**
 * The QA gate's own matcher, not a second one: whole words and phrases,
 * Unicode letter edges, a space and any hyphen interchangeable inside a phrase,
 * curly apostrophes, an optional comma, and the closed ending list (s, es, d,
 * ed, ly). A value the gate would refuse in copy is refused here the same way,
 * and a change to one is a change to both.
 */
const BANNED_PHRASE_RES: readonly RegExp[] = QA_BANNED_PHRASES.map(bannedPhrasePattern);

/** True when a value carries a QA-banned phrase, matched exactly as the QA gate matches it. */
export function carriesBannedPhrase(value: string): boolean {
  return BANNED_PHRASE_RES.some((re) => re.test(value));
}

/** True when a value carries a QA-banned phrase or an INV-23 ranking or claim term. */
export function carriesSuperlative(value: string): boolean {
  return carriesBannedPhrase(value) || RANKING_AND_CLAIM_PATTERNS.some((re) => re.test(value));
}

/* -------------------------------------------------------------------------- */
/* Rhetoric                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Words that do not occur in a name, a place, or a named service, and that do
 * occur in nearly every sentence a small business writes about itself. Personal
 * pronouns and the auxiliary and copular verbs are the load-bearing part: a
 * clause built around a verb doing rhetorical work ("we are proud to serve",
 * "you can count on us", "has been serving") needs at least one of them, and a
 * noun phrase needs none. This is the construction half of the INV-23 test; the
 * length and word caps are the other half, and neither relies on the other.
 */
const RHETORIC_WORDS = new Set([
  "i", "we", "our", "ours", "us", "you", "your", "yours", "my", "me",
  "is", "are", "was", "were", "be", "been", "being", "am",
  "will", "would", "can", "could", "should", "shall", "may", "might", "must",
  "have", "has", "had", "do", "does", "did",
  "serve", "serves", "serving", "proud", "proudly", "strive", "strives",
  "committed", "dedicated", "passionate", "believe", "believes", "love", "loves",
  "trust", "count", "call", "contact", "today", "now", "why", "who", "that",
  "which", "because", "here", "there", "this", "these", "those",
]);

function wordsOf(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter((w) => w.length > 0);
}

function carriesRhetoric(value: string): boolean {
  return wordsOf(value).some((w) => RHETORIC_WORDS.has(w.replace(/'s$/, "")));
}

/**
 * A sentence boundary inside a value. A period is allowed only as the tail of a
 * short abbreviation ("Inc.", "St.", "N.", "Co."), because a name or a street
 * carries those and a fact never carries two sentences.
 */
function hasSentenceShape(value: string): boolean {
  if (/[!?;:"\u201c\u201d\n\r\t]/.test(value)) return true;
  const periods = value.match(/[^\s.]*\./g) ?? [];
  return periods.some((token) => !/^[A-Za-z]{1,4}\.$/.test(token));
}

/* -------------------------------------------------------------------------- */
/* The atomic phrase validator                                                 */
/* -------------------------------------------------------------------------- */

interface PhraseRules {
  maxChars: number;
  maxWords: number;
  /** Anchored character class for the whole value. */
  charset: RegExp;
  /** Whether INV-23's rhetoric refusal applies. Off only for addresses, whose words are street names. */
  rhetoric?: boolean;
}

/**
 * The shared shape for every free-text field. Order matters only for which
 * reason is reported; every rule must pass.
 */
function atomicPhrase(rules: PhraseRules) {
  return z.string({ invalid_type_error: "not_a_string" }).superRefine((value, ctx) => {
    const fail = (reason: RefusalReason) => ctx.addIssue({ code: z.ZodIssueCode.custom, message: reason });
    if (value.trim().length === 0) return fail("empty");
    if (value !== value.trim() || /\s{2,}/.test(value)) return fail("format");
    // F6 pattern 4, before the claim screen, because a script trick is how a
    // claim dodges it: a value NFKC would change (full-width "Ｈｏｕｚｚ", a
    // ligature, a compatibility form) and any letter outside the Latin script
    // (a Greek capital Eta for an H) refuse as charset. Accented Latin stays.
    if (value !== value.normalize("NFKC")) return fail("charset");
    if (/(?=\p{L})\P{Script=Latin}/u.test(value)) return fail("charset");
    // Superlative next, so the log names the most serious cause when several apply.
    if (carriesSuperlative(value)) return fail("superlative");
    if (value.length > rules.maxChars) return fail("too_long");
    if (value.split(/\s+/).length > rules.maxWords) return fail("too_many_words");
    if (hasSentenceShape(value)) return fail("sentence_shape");
    if (!rules.charset.test(value)) return fail("charset");
    if (!/\p{L}/u.test(value)) return fail("charset");
    if (rules.rhetoric !== false && carriesRhetoric(value)) return fail("rhetoric");
  });
}

/* -------------------------------------------------------------------------- */
/* Per-field values                                                            */
/* -------------------------------------------------------------------------- */

/** A business name. "Vandenberg Roofing & Exteriors, LLC" fits; a slogan does not. */
export const DisplayNameValue = atomicPhrase({
  maxChars: 70,
  maxWords: 8,
  charset: /^[\p{L}\p{N}][\p{L}\p{N} &'.,()\/+-]*$/u,
});

/** A street line. Starts with a house number; "Suite 200" may follow a comma. */
export const StreetValue = atomicPhrase({
  maxChars: 64,
  maxWords: 10,
  charset: /^\d{1,6}[A-Za-z]?(?:-\d{1,6})?\s[\p{L}\p{N} .,'#-]+$/u,
  rhetoric: false,
});

/** A city, or a place in a service area list. Letters, spaces, periods, apostrophes, hyphens. */
const PLACE_CHARSET = /^[\p{L}][\p{L} .'-]*$/u;
export const CityValue = atomicPhrase({ maxChars: 40, maxWords: 4, charset: PLACE_CHARSET, rhetoric: false });
export const ServiceAreaValue = atomicPhrase({ maxChars: 40, maxWords: 4, charset: PLACE_CHARSET });

/** A named service: a short noun phrase from an enumerable list. "Roof Repair", "Ice Dam Removal". */
export const ServiceValue = atomicPhrase({
  maxChars: 48,
  maxWords: 6,
  charset: /^[\p{L}\p{N}][\p{L}\p{N} &'.,\/+-]*$/u,
});

export const US_REGIONS = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA",
  "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM",
  "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA",
  "WV", "WI", "WY",
] as const;
export const RegionValue = z.enum(US_REGIONS, { errorMap: () => ({ message: "unknown_region" }) });

/** Five digits, or ZIP+4. */
export const PostalCodeValue = z.string().regex(/^\d{5}(?:-\d{4})?$/, "format");

/** Ten NANP digits and nothing else. Area code and exchange cannot start with 0 or 1. */
export const PhoneValue = z.string().regex(/^[2-9]\d{2}[2-9]\d{6}$/, "format");

export const EmailValue = z
  .string()
  .max(254, "too_long")
  .regex(/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]+\.[a-z]{2,24}$/, "format");

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const Day = z.enum(DAYS);
export type Day = z.infer<typeof Day>;

const ClockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/, "format");

/**
 * One opening-hours statement: which days, one opening time, one closing time.
 * A structured object with no free-text member, so "Open late for emergencies"
 * has nowhere to go.
 */
export const HoursValue = z
  .object({
    days: z.array(Day).min(1).max(7),
    opens: ClockTime,
    closes: ClockTime,
  })
  .strict()
  .superRefine((h, ctx) => {
    if (new Set(h.days).size !== h.days.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "structure" });
    }
    if (h.opens === h.closes) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "structure" });
  });
export type HoursValue = z.infer<typeof HoursValue>;

/**
 * A licence or registration number. Uppercase letters, digits and hyphens, with
 * at least four digits so a word can never pass as a number. No industry pack
 * defines a Michigan licence format today, so the extractor finds these only
 * next to an explicit licence label and never by shape alone.
 */
export const LicenseNumberValue = z
  .string()
  .regex(/^[A-Z0-9][A-Z0-9-]{3,19}$/, "format")
  .refine((v) => (v.match(/\d/g) ?? []).length >= 4, "format");

/**
 * A founding year. A years-in-business figure ("over 30 years") is never
 * extracted: INV-23 bars it unless a structured founding date corroborates it,
 * and a year is the corroborating form.
 */
export const FoundedYearValue = z
  .number({ invalid_type_error: "format" })
  .int("format")
  .min(1800, "out_of_range")
  .max(new Date().getUTCFullYear(), "out_of_range");

/* -------------------------------------------------------------------------- */
/* The candidate record                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Per-field provenance, per INV-23: the field name, the source URL, the date
 * crawled, on every candidate rather than per page. `source` is a literal: this
 * module only ever produces `own_site`, and the `fact_candidates` table's CHECK
 * allowlist is where `registry` and `operator` live. `expiresAt` matches the
 * table's NOT NULL `expires_at`.
 */
const provenance = {
  sourceUrl: z
    .string()
    .max(2048)
    .url()
    .refine((u) => /^https?:\/\//.test(u), "format"),
  crawledAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  source: z.literal("own_site"),
  method: ExtractionMethod,
};

export const FactCandidate = z.discriminatedUnion("field", [
  z.object({ field: z.literal("displayName"), value: DisplayNameValue, ...provenance }).strict(),
  z.object({ field: z.literal("street"), value: StreetValue, ...provenance }).strict(),
  z.object({ field: z.literal("city"), value: CityValue, ...provenance }).strict(),
  z.object({ field: z.literal("region"), value: RegionValue, ...provenance }).strict(),
  z.object({ field: z.literal("postalCode"), value: PostalCodeValue, ...provenance }).strict(),
  z.object({ field: z.literal("phone"), value: PhoneValue, ...provenance }).strict(),
  z.object({ field: z.literal("email"), value: EmailValue, ...provenance }).strict(),
  z.object({ field: z.literal("hours"), value: HoursValue, ...provenance }).strict(),
  z.object({ field: z.literal("services"), value: ServiceValue, ...provenance }).strict(),
  z.object({ field: z.literal("licenseNumbers"), value: LicenseNumberValue, ...provenance }).strict(),
  z.object({ field: z.literal("serviceArea"), value: ServiceAreaValue, ...provenance }).strict(),
  z.object({ field: z.literal("foundedYear"), value: FoundedYearValue, ...provenance }).strict(),
]);
export type FactCandidate = z.infer<typeof FactCandidate>;

/* -------------------------------------------------------------------------- */
/* The crawl log                                                               */
/* -------------------------------------------------------------------------- */

/**
 * What happened, without the pointer. INV-22's 2026-09-23 ruling: the lead
 * row's `website_url` is read in process and never written anywhere. So the log
 * carries the registered domain once, and page paths, never a full origin URL,
 * never the query string the caller handed in, and never a refused value.
 */
export const PAGE_OUTCOMES = [
  "fetched",
  "redirected",
  "robots_disallowed",
  "skipped_content_type",
  "over_byte_cap",
  "http_error",
  "timeout",
  "network_error",
  "private_address",
  "redirect_offsite",
  "too_many_redirects",
  "budget_exhausted",
] as const;
export const PageOutcome = z.enum(PAGE_OUTCOMES);
export type PageOutcome = z.infer<typeof PageOutcome>;

/** A path as logged: no scheme, no host, no query, no fragment, capped. */
const LoggedPath = z.string().max(200).regex(/^\/[^?#\s]*$/, "format");

/**
 * How the crawler came to request a path, so the operator console can show
 * why a page was visited. Sprint 2026-09-23-k.
 * - `home`: the origin's `/`, always first.
 * - `nav`: a link inside `<nav>`, `<header>`, `<footer>`, or an element whose
 *   class, id or role names a menu, nav, header or footer.
 * - `anchor`: a link anywhere else in the page body.
 * - `sitemap`: a URL listed in the site's own sitemap.
 * - `probe`: a common path (`/about`, `/contact`, `/services`, and their
 *   `.html` forms) tried directly because discovery found too little.
 * - `sitemap_file`: the sitemap XML document itself, not an HTML page.
 * Optional because files written before sprint k do not carry it.
 */
export const DISCOVERED_VIA = ["home", "nav", "anchor", "sitemap", "probe", "sitemap_file"] as const;
export const DiscoveredVia = z.enum(DISCOVERED_VIA);
export type DiscoveredVia = z.infer<typeof DiscoveredVia>;

export const CrawlPage = z
  .object({
    path: LoggedPath,
    outcome: PageOutcome,
    status: z.number().int().optional(),
    bytes: z.number().int().min(0),
    ms: z.number().min(0),
    discoveredVia: DiscoveredVia.optional(),
  })
  .strict();
export type CrawlPage = z.infer<typeof CrawlPage>;

export const ROBOTS_STATES = ["parsed", "unavailable_allow_all", "unreachable_disallow_all"] as const;

export const RobotsDecision = z
  .object({
    /** Which host of the registered domain this robots.txt governed, as a label: "apex" or "www" or "other". */
    hostLabel: z.enum(["apex", "www", "other"]),
    state: z.enum(ROBOTS_STATES),
    status: z.number().int().optional(),
    /** Seconds, when the file named one for our group. Honored when longer than our own interval. */
    crawlDelaySeconds: z.number().min(0).optional(),
  })
  .strict();
export type RobotsDecision = z.infer<typeof RobotsDecision>;

export const STOP_REASONS = [
  "completed",
  "robots_disallowed_home",
  "home_unavailable",
  "page_cap",
  "byte_cap",
  "deadline",
] as const;

export const Refusal = z
  .object({
    field: FactField,
    method: ExtractionMethod,
    path: LoggedPath,
    reason: z.enum(REFUSAL_REASONS),
  })
  .strict();
export type Refusal = z.infer<typeof Refusal>;

export const CrawlLog = z
  .object({
    domain: z.string().min(1).max(253),
    userAgent: z.string().min(1),
    startedAt: z.string().datetime(),
    finishedAt: z.string().datetime(),
    durationMs: z.number().min(0),
    requests: z.number().int().min(0),
    bytes: z.number().int().min(0),
    stoppedBy: z.enum(STOP_REASONS),
    robots: z.array(RobotsDecision),
    pages: z.array(CrawlPage),
    refusals: z.array(Refusal),
  })
  .strict();
export type CrawlLog = z.infer<typeof CrawlLog>;

export const DiscoverResult = z
  .object({
    /** The registered domain crawled. Never the URL the caller supplied. */
    domain: z.string().min(1).max(253),
    candidates: z.array(FactCandidate),
    log: CrawlLog,
  })
  .strict();
export type DiscoverResult = z.infer<typeof DiscoverResult>;

/** The on-disk shape of `data/prospects/<slug>/candidates.json`. */
export const CandidatesFile = z
  .object({
    schemaVersion: z.literal(1),
    slug: z.string(),
    domain: z.string(),
    candidates: z.array(FactCandidate),
    log: CrawlLog,
  })
  .strict();
export type CandidatesFile = z.infer<typeof CandidatesFile>;
