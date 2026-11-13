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
} as const;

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

  // Financing is never supported in the banner, so the record's own financing is left out.
  const record: FactsForOffers = { ...facts, financing: undefined };
  for (const part of parts) {
    for (const hit of unsupportedOffers(part, record, now)) add(hit.claim === "financing" || hit.claim === "financing_terms" ? "financing" : hit.claim === "rank" ? "phrase" : "record");
  }

  return reasons.length === 0 ? { ok: true } : { ok: false, reasons };
}
