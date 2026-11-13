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
 * Ruling 2026-11-12 (#67, #196, docs/03) adds four more:
 *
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
const TEXT_OFF = /\d+%?\s*off\b|\bsave\s+\$?\d/i;

/** True when the amount is one of the four allowed forms. Trimmed, case-insensitive. */
export function isAllowedPriceForm(price: string): boolean {
  return PRICE_FORM.test(price.trim().replace(/\s+/g, " "));
}

/** True when the save needs the amount-off attestation: an "off" amount, or an amount off in the offer line. */
export function offerTakesAmountOff(input: { offerText: string; price?: string | null }): boolean {
  const price = (input.price ?? "").trim().replace(/\s+/g, " ");
  return PRICE_OFF.test(price) || TEXT_OFF.test(input.offerText);
}

export type OfferAttestRefusal = "attest" | "attest_off";

/** The attestation the save is missing, or null. Checked on the server; the boxes are never stored. */
export function missingOfferAttestation(
  input: { offerText: string; price?: string | null },
  boxes: { attest: boolean; attestOff: boolean },
): OfferAttestRefusal | null {
  if (!boxes.attest) return "attest";
  if (offerTakesAmountOff(input) && !boxes.attestOff) return "attest_off";
  return null;
}

const COMPARISON =
  /\b(?:was|were|reg\.?|regular(?:ly)?|retail|list(?:\s+price)?|value|valued\s+at|compared?\s+(?:at|to)|msrp|originally|half[- ]price|sale\s+price|bogo|buy\s+one,?\s+get\s+one)\b|\bwas\b[\s\S]*\bnow\b/i;

const URGENCY = /\b(?:today\s+only|this\s+week\s+only|limited[- ]time|ends\s+soon|last\s+chance|hurry|while\s+(?:it|they)\s+lasts?)\b/i;

const FREE_WORDING = /\b(?:free|complimentary|no[- ](?:cost|charge))\b|\$0(?:\.0+)?(?![\d.,])/i;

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
  const parts = [input.offerText, input.price ?? "", input.terms ?? ""].filter((t) => t.trim() !== "");
  const text = parts.join("\n");

  for (const part of parts) for (const f of standaloneCopyFindings(part, "offer", packId)) add(reasonFor(f.rule));

  if (UP_TO.test(text)) add("up_to");
  if (UNSTATED_CONDITION.test(text)) add("condition");
  if (FINANCING.test(text)) add("financing");
  if (input.price && input.price.trim() !== "" && !isAllowedPriceForm(input.price)) add("price_form");
  if (COMPARISON.test(text)) add("comparison");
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
