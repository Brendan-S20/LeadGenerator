import type { BusinessFacts } from "@/lib/schemas/site";
import { unsupportedOffers, type FactsForOffers } from "@/lib/industry/offers";
import type { PackId } from "@/lib/industry/packs";
import { standaloneCopyFindings } from "./qa";

/**
 * Issue #67, the claims check on an owner's offer banner. The banner is the
 * owner's own words, rendered verbatim on every page, so it passes the same
 * rules as page copy before it is saved: the text rules and banned phrases,
 * no rating, and no offer or capability phrase the confirmed record does not
 * carry (INV-9: "free inspection" needs a free inspection on record). Three
 * rules are the banner's own:
 *
 *   - No "up to". It promises a top figure most buyers do not get; say the
 *     amount.
 *   - No unstated conditions. "Restrictions apply", an asterisk, "see store
 *     for details": a condition goes in the terms line, written out.
 *   - No financing at all. A banner has no room for the APR, down payment and
 *     repayment terms a triggering term drags in (INV-13, 12 CFR 1026.24(d)),
 *     so financing words block even where the record holds financing.
 *
 * The offer's own amount ("$50 off") is not held to the claim number rule:
 * the owner is stating their own price, and the banner says whose offer it is
 * and when it ends. Each refusal is a code with one fixed, plain sentence for
 * the owner (`OFFER_REASONS`), so a refusal can travel in a redirect.
 *
 * Ruling 2026-11-12 (#67, #196, docs/03) adds five more, and every rule reads
 * the folded text (`foldOfferText`, PR #207 review):
 *
 *   - Plain characters (`characters`): no zero-width or format characters,
 *     combining marks, compatibility forms, letters outside the Latin script
 *     or "~~". These disguise a word from the rules or strike a price through.
 *   - The amount is an amount: "$N", "from $N", "$N off" or "N% off", nothing
 *     else (`price_form`). No "$0", no "0% off", no "free".
 *   - No reference price or comparison in any field (`comparison`): "was",
 *     "reg.", "value", "compare at", "half price", "buy one get one". A former
 *     or comparison price is one the owner cannot back in 24 characters (16
 *     CFR 233.1 to 233.3).
 *   - No urgency in any field (`urgency`). The end date is printed for them.
 *   - Free, complimentary, no cost, no charge or $0 anywhere is refused as
 *     `record` unless it is a free offer the record carries, with its terms
 *     (16 CFR 251.1, KK7-F1).
 *
 * The owner attests on save (`OFFER_ATTEST_LABEL`), and attests to the regular
 * price behind any amount off (`OFFER_ATTEST_OFF_LABEL`). Both are checked on
 * the server and neither is stored: `set_by` and `updated_at` record who saved
 * and when.
 */

/** Why an offer was refused, one code per rule, each with one fixed sentence for the owner. */
export const OFFER_REASONS = {
  up_to: 'Say the exact amount. "Up to" promises a top figure most customers won\'t get.',
  condition: 'Write any condition out in the terms line. An asterisk or "restrictions apply" hides it from the customer.',
  financing: "Financing can't go in the banner. Payment, down payment or rate wording needs a full credit disclosure that a banner has no room for.",
  record: "Part of the offer, like a free service, a warranty or a promise about hours, isn't in your confirmed business details. Ask us to add it with a change request first, or take it out.",
  phrase: 'The offer uses wording we keep off every site, like "best", "second to none" or "competitive pricing", because nobody can check it. Name the amount or the date.',
  rating: "Ratings and review counts can't go in the banner.",
  dash: "Use a comma or a period in place of the long dash.",
  placeholder: "The offer still has placeholder text in it.",
  price_form:
    'Type the amount only, like "$189", "from $189", "$50 off" or "15% off". Put what it covers in the offer line and any condition in the terms line.',
  comparison:
    'Leave out "was", "regular", "value", "compare at" and other price comparisons. State your own price or the amount off.',
  urgency: 'Leave out "today only", "limited time", "hurry" and the like. Your site already shows the last day.',
  characters:
    "Type the offer in plain letters and numbers. Look-alike letters from other alphabets, hidden characters, strikethrough and wide or styled characters can't go on your site.",
} as const;

/** The owner's attestation on every offer save, verbatim (ruling 2026-11-12). */
export const OFFER_ATTEST_LABEL = "This is my offer and it is true. I will honor it for every customer through the last day.";

/** The second attestation, required when the amount or the offer line takes an amount off (16 CFR 233.1). */
export const OFFER_ATTEST_OFF_LABEL =
  "The amount off is from the price I normally charge for this work, and I have charged that price recently.";

export type OfferReason = keyof typeof OFFER_REASONS;

export function isOfferReason(value: string): value is OfferReason {
  return Object.prototype.hasOwnProperty.call(OFFER_REASONS, value);
}

export type OfferCheck = { ok: true } | { ok: false; reasons: OfferReason[] };

const UP_TO = /\bup\s+to\b/i;

const UNSTATED_CONDITION =
  /[*\u2020\u2021]|\b(?:some\s+)?(?:restrictions|exclusions|conditions|limitations|limits|terms)(?:\s+and\s+conditions)?\s+(?:may\s+)?apply\b|\bsee\s+(?:store|details|website|site|us|office)\b|\b(?:call|ask|contact us)\s+for\s+details\b|\bdetails\s+(?:in\s+store|inside|online|at\s+checkout)\b|\bwhile\s+supplies\s+last\b|\bfine\s+print\b|\bnot\s+valid\s+with\b|\bother\s+exclusions\b/i;

const FINANCING =
  /\bfinanc\w*\b|\bapr\b|\bannual percentage rate\b|\bloans?\b|\bon credit\b|\bcredit (?:approval|check|required)\b|\b(?:monthly|easy)\s+payments?\b|\bpayment plans?\b|\bpay over time\b|\b(?:no|zero|\$0)\s+(?:money\s+)?down\b|\binterest[- ]free\b|\b0%\s+(?:apr|interest)\b|\bdeferred interest\b|\$\s?\d[\d,]*(?:\.\d{2})?\s*(?:\/\s*mo(?:nth)?\b|(?:a|per|each|every)\s+month\b|monthly\b)/i;

/* Ruling 2026-11-12: the only forms the amount line takes. */
const DOLLARS = String.raw`\$(?:[1-9]\d{0,4}|[1-9]\d?,\d{3})(?:\.\d{2})?`;
const PERCENT = String.raw`(?:[1-9]|[1-8]\d|90)%`;
const PRICE_FORM = new RegExp(String.raw`^(?:(?:from\s+)?${DOLLARS}|${DOLLARS}\s+off|${PERCENT}\s+off)$`, "i");
const PRICE_OFF = new RegExp(String.raw`^(?:${DOLLARS}|${PERCENT})\s+off$`, "i");
/*
 * An amount off in the offer or terms line. PR #207 review: "50 percent off",
 * "20 dollars off", "half off" and "savings" are amounts off too.
 */
const NUMBER_WORD =
  "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)";
const TEXT_OFF = new RegExp(
  String.raw`\d+\s*%\s*off\b|\d+\s*(?:percent|per\s+cent|pct|dollars?|bucks)\s+off\b|\$\s?\d[\d,]*(?:\.\d{2})?\s+off\b|\bsave\s+\$?\d|\bsavings?\b` +
    // PR #207 review 5885735513 fix 4: fractions and spelled-out amounts ("1/2 off", "quarter off", "twenty percent off").
    String.raw`|(?:\b\d+\s*\/\s*\d+|\b(?:half|quarter|third)s?)[\s-]+off\b` +
    String.raw`|\b${NUMBER_WORD}(?:[\s-]+${NUMBER_WORD})*[\s-]+(?:percent|per\s+cent|dollars?|bucks)[\s-]+off\b`,
  "i",
);

/*
 * PR #207 review fix 1: every check reads folded text. Unicode compatibility
 * forms (fullwidth, styled, ligatures) become plain ones, format characters
 * (zero-width, soft hyphen) and combining marks (accents, the U+0336
 * strikethrough) are dropped, and the Cyrillic and Greek letters that look
 * like Latin ones become the Latin letter. Separately, `characters` refuses
 * the raw text when folding changed what a customer would see.
 */
const CONFUSABLES: Readonly<Record<string, string>> = {
  // Cyrillic
  "\u0430": "a", "\u0432": "b", "\u0435": "e", "\u0451": "e", "\u043a": "k", "\u043c": "m", "\u043d": "h", "\u043e": "o",
  "\u0440": "p", "\u0441": "c", "\u0442": "t", "\u0443": "y", "\u0445": "x", "\u0455": "s", "\u0456": "i", "\u0457": "i",
  "\u0458": "j", "\u04bb": "h", "\u0501": "d", "\u051b": "q", "\u051d": "w", "\u0491": "r",
  "\u0410": "A", "\u0412": "B", "\u0415": "E", "\u0401": "E", "\u041a": "K", "\u041c": "M", "\u041d": "H", "\u041e": "O",
  "\u0420": "P", "\u0421": "C", "\u0422": "T", "\u0423": "Y", "\u0425": "X", "\u0405": "S", "\u0406": "I", "\u0408": "J",
  // Greek
  "\u03b1": "a", "\u03b5": "e", "\u03b9": "i", "\u03ba": "k", "\u03bd": "v", "\u03bf": "o", "\u03c1": "p", "\u03c4": "t",
  "\u03c5": "u", "\u03c7": "x", "\u03dd": "f", "\u0391": "A", "\u0392": "B", "\u0395": "E", "\u0396": "Z", "\u0397": "H",
  "\u0399": "I", "\u039a": "K", "\u039c": "M", "\u039d": "N", "\u039f": "O", "\u03a1": "P", "\u03a4": "T", "\u03a5": "Y",
  "\u03a7": "X", "\u03dc": "F",
};
const CONFUSABLE = new RegExp(`[${Object.keys(CONFUSABLES).join("")}]`, "gu");

/** The text every rule reads: NFKC, no format characters or combining marks, look-alike letters as Latin, one space. */
export function foldOfferText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\p{Cf}\p{M}]/gu, "")
    .normalize("NFKC")
    .replace(CONFUSABLE, (c) => CONFUSABLES[c] ?? c)
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the raw text holds characters that change how it reads or looks: see `foldOfferText`. */
function disguisedCharacters(text: string): boolean {
  const raw = text.normalize("NFC").replace(/\s+/g, " ");
  if (/[\p{Cf}\p{M}]/u.test(raw)) return true;
  if (raw.normalize("NFKC") !== raw) return true;
  // Any letter outside the Latin script: Cyrillic and Greek look-alikes, and anything else a customer may misread.
  if (/(?=\p{L})\P{Script=Latin}/u.test(raw)) return true;
  // Markdown strikethrough.
  return raw.includes("~~");
}

/** True when the amount is one of the four allowed forms, after folding. Case-insensitive. */
export function isAllowedPriceForm(price: string): boolean {
  return PRICE_FORM.test(foldOfferText(price));
}

/** True when the save needs the amount-off attestation: an "off" amount, or an amount off in the offer or terms line. */
export function offerTakesAmountOff(input: { offerText: string; price?: string | null; terms?: string | null }): boolean {
  if (PRICE_OFF.test(foldOfferText(input.price ?? ""))) return true;
  return TEXT_OFF.test(foldOfferText(input.offerText)) || TEXT_OFF.test(foldOfferText(input.terms ?? ""));
}

export type OfferAttestRefusal = "attest" | "attest_off";

/** The attestation the save is missing, or null. Checked on the server; the boxes are never stored. */
export function missingOfferAttestation(
  input: { offerText: string; price?: string | null; terms?: string | null },
  boxes: { attest: boolean; attestOff: boolean },
): OfferAttestRefusal | null {
  if (!boxes.attest) return "attest";
  if (offerTakesAmountOff(input) && !boxes.attestOff) return "attest_off";
  return null;
}

/*
 * A word that only names a price comparison in a price context (review
 * 5885735513, advisory): "normally $269" compares, "normal wear parts" does
 * not; "were $269" compares, "we were here first" does not; "list price" and
 * "40% off list" compare, "a list of findings" does not.
 */
const PRICE_CONTEXT = String.raw`\s+(?:\$|\d|price|priced|charge|rate|cost)`;
const COMPARISON = new RegExp(
  String.raw`\b(?:was|reg\.?|regular(?:ly)?|retail|value|valued\s+at|compared?[\s-]+(?:at|to)|msrp|orig\.?|original(?:ly)?|half[\s-]+price|sale(?:\s+price)?|(?<!\bother\s)discount\w*)\b` +
    String.raw`|\b(?:were|usual(?:ly)?|normal(?:ly)?)(?=${PRICE_CONTEXT})|\blist(?=${PRICE_CONTEXT})|\b(?:off|below|under|from)\s+list\b` +
    String.raw`|\bwas\b[\s\S]*\bnow\b|\d\s*(?:->|=>|-->|[\u2190-\u21ff\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff\u00bb])\s*\$?\s?\d` +
    // Bargain offers, 16 CFR 251.1 and 233.4 (review 5885735513 fix 2).
    String.raw`|\bbogo\w*|\bbuy\s*(?:one|1)[\s,-]*get\s*(?:one|1)\b|\b(?:two|three|[1-9])[\s-]*for[\s-]*(?:one|two|[1-9])\b` +
    // Former-price words, 16 CFR 233.1 (fix 3). "from 269 to 189" needs two digits on each side, so "from 8 to 5" hours pass.
    String.raw`|\breduced\b|\bmark(?:ed)?[\s-]*downs?\b|\bclearance\b|\bprice[\s-]+(?:drops?|cuts?)\b|\bspecial\s+price\b|\bfrom\s+\$?\d{2,}[\d,.]*\s+(?:down\s+)?to\s+\$?\d{2,}`,
  "i",
);

const DOLLAR_AMOUNT = /\$\s?(\d[\d,]*(?:\.\d{2})?)/g;

/** The distinct dollar amounts in one field, as plain numbers ("$1,200.00" is "1200"). */
function dollarAmounts(field: string): Set<string> {
  const out = new Set<string>();
  for (const m of field.matchAll(DOLLAR_AMOUNT)) out.add(String(Number(m[1]!.replace(/,/g, ""))));
  return out;
}

/**
 * Two different dollar amounts in one field read as a before and an after
 * ("$269 $189"). Review 5885735513 fix 6: counted per field, and the amount
 * the Amount field states does not count again, so "Furnace tune-up for $189"
 * beside "$189", or an add-on price in the terms, is one amount, not two.
 */
function twoAmountsInOneField(fields: readonly string[], price: string): boolean {
  const stated = dollarAmounts(price);
  return fields.some((field) => [...dollarAmounts(field)].filter((a) => !stated.has(a)).length >= 2);
}

const WEEKDAY = "(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?";
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DAY_OR_DATE = `(?:on\\s+|this\\s+|next\\s+)?(?:${WEEKDAY}\\b|${MONTH}\\s*\\d|\\d{1,2}\\s*[/.-]\\s*\\d)`;
const URGENCY = new RegExp(
  String.raw`\b(?:(?:today|tonight|this\s+(?:week(?:end)?|month))[\s-]+only|limited[\s-]+time|ends?[\s-]+soon|last[\s-]+chance|hurry|act[\s-]+now|don['\u2019]?t[\s-]+miss|do\s+not\s+miss|only\s+\d+\s+left|while\s+(?:it|they)\s+lasts?)\b` +
    String.raw`|\bends?\s+${DAY_OR_DATE}` +
    // Review 5885735513 fix 5.
    String.raw`|\bexpires?\s+(?:soon|today|tonight|${DAY_OR_DATE})|\bbook\s+(?:by|before)\s+${DAY_OR_DATE}|\blast\s+day\b` +
    String.raw`|\b\d+\s*(?:hours?|hrs?|days?)\s+only\b|\b(?:few|limited)\s+(?:spots?|slots?|openings?)\b|\b\d+\s+(?:spots?|slots?|openings?)\s+left\b` +
    String.raw`|\bgoing\s+fast\b|\bnow\s+or\s+never\b`,
  "i",
);

/*
 * Review 5885735513 fixes 1 and 6: "free" as a word ("freebie" and "freeee"
 * too), not "freezer", "freeze" or a hyphenated "hands-free"; the other ways
 * to say free ("gift", "bonus", "on us", "no extra charge", "100% off"); and
 * letter-spaced "f-r-e-e". A gift card or certificate, and "count on us", are
 * not free offers.
 */
const FREE_WORDING = new RegExp(
  String.raw`(?<![\w-])fre{2,}(?:bies?)?\b|(?<![\w-])f[\W_]+r[\W_]*e[\W_]*e\b|(?<![\w-])f[\W_]*r[\W_]+e[\W_]*e\b|(?<![\w-])f[\W_]*r[\W_]*e[\W_]+e\b` +
    String.raw`|\b(?:complimentary|gratis)\b|\b(?:no|without)[\s-]+(?:extra\s+|additional\s+)?(?:cost|charge)\b|\bon\s+the\s+house\b|\bzero\s+(?:dollars?|cost)\b` +
    String.raw`|\bgifts?\b(?!\s+(?:cards?|certificates?))|\bbonus\b|(?<!\b(?:count|rely|depend|call|lean)\s)\bon\s+us\b|\bfor\s+nothing\b|\bcosts?\s+nothing\b|\b100\s*%\s*off\b` +
    String.raw`|\$0(?:\.0+)?(?![\d.,])`,
  "i",
);

/**
 * Free wording left over once the free offers the record carries are taken
 * out. A free phrase is supported when `unsupportedOffers` finds it with no
 * free offers on record and passes it with the real record.
 */
function unsupportedFreeWording(part: string, record: FactsForOffers, now: Date): boolean {
  if (!FREE_WORDING.test(part)) return false;
  const all = unsupportedOffers(part, { ...record, freeOffers: [] }, now).filter((h) => h.claim === "free_offer");
  const open = new Set(unsupportedOffers(part, record, now).filter((h) => h.claim === "free_offer").map((h) => h.match.toLowerCase()));
  let rest = part;
  for (const hit of all) if (!open.has(hit.match.toLowerCase())) rest = rest.split(hit.match).join(" ");
  return FREE_WORDING.test(rest);
}

function reasonFor(rule: string): OfferReason {
  if (rule === "style em-dash") return "dash";
  if (rule === "INV-9 rating-in-copy") return "rating";
  if (rule === "placeholder-text") return "placeholder";
  // A banned phrase, or an AI tell, which the owner reads the same way.
  return "phrase";
}

/**
 * Checks the offer and its terms line. `facts` is the tenant's confirmed
 * record; `packId` adds the pack's banned phrases.
 */
export function checkOfferBanner(
  input: { offerText: string; terms: string | null; price?: string | null },
  facts: BusinessFacts,
  packId?: PackId,
  now: Date = new Date(),
): OfferCheck {
  const reasons: OfferReason[] = [];
  const add = (reason: OfferReason) => {
    if (!reasons.includes(reason)) reasons.push(reason);
  };
  /* Issue #196: the coupon's amount line is checked like the rest. */
  const raw = [input.offerText, input.price ?? "", input.terms ?? ""].filter((t) => t.trim() !== "");
  if (raw.some(disguisedCharacters)) add("characters");
  // PR #207 review fix 1: every rule below reads the folded text.
  const parts = raw.map(foldOfferText).filter((t) => t !== "");
  const text = parts.join("\n");

  for (const part of parts) for (const f of standaloneCopyFindings(part, "offer", packId)) add(reasonFor(f.rule));

  if (UP_TO.test(text)) add("up_to");
  if (UNSTATED_CONDITION.test(text)) add("condition");
  if (FINANCING.test(text)) add("financing");
  if (input.price && input.price.trim() !== "" && !isAllowedPriceForm(input.price)) add("price_form");
  const fields = [input.offerText, input.terms ?? ""].map(foldOfferText);
  if (COMPARISON.test(text) || twoAmountsInOneField(fields, foldOfferText(input.price ?? ""))) add("comparison");
  if (URGENCY.test(text)) add("urgency");

  // Financing is never supported in the banner, so the record's own financing is left out.
  const record: FactsForOffers = { ...facts, financing: undefined };
  for (const part of parts) {
    for (const hit of unsupportedOffers(part, record, now)) add(hit.claim === "financing" || hit.claim === "financing_terms" ? "financing" : hit.claim === "rank" ? "phrase" : "record");
  }
  // Free wording a supported free offer does not account for, "$0" included.
  for (const part of parts) if (unsupportedFreeWording(part, record, now)) add("record");

  return reasons.length === 0 ? { ok: true } : { ok: false, reasons };
}
