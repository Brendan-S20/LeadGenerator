import type { BusinessFacts } from "@/lib/schemas/site";
import { unsupportedOffers, type FactsForOffers } from "@/lib/industry/offers";
import type { PackId } from "@/lib/industry/packs";
import { standaloneCopyFindings } from "./qa";

/**
 * Issue #66, the QA gate on a before and after caption. The caption is the
 * owner's own words, rendered verbatim under the pair and read as its alt
 * text, so it carries no claim the confirmed record does not (INV-9). It
 * passes the same text rules as page copy (no long dash, no AI tell, no
 * placeholder, the universal and pack banned phrases, no rating) and the
 * record's offer and capability table (a "free" job, a warranty, "24/7" need
 * the record to say so). Four rules are the caption's own:
 *
 *   - No superlative at all. The page rules catch "best" only as a ranked
 *     claim ("best in Okemos"); under one job's photos a bare "best roof" is
 *     the same unfalsifiable boast (docs/06, banned superlatives).
 *   - No price or percentage. A figure under one job's photos reads as the
 *     business's price; prices live in the pricing section, from the record.
 *   - No financing words at all, as the offer banner: there is no room for
 *     the disclosure a triggering term needs (INV-13, 12 CFR 1026.24(d)).
 *   - No phone number, address on the web or email address. Contact details
 *     render from the record only; a typed one could be a second, wrong one.
 *
 * Each refusal is a code with one fixed, plain sentence for the owner
 * (`CAPTION_REASONS`), so a refusal can travel in a redirect. The check runs
 * when the owner saves and again on every serve, so a fact taken off the
 * record later takes the pair's caption, and the pair, off with it.
 */

export const CAPTION_REASONS = {
  phrase: 'The caption uses wording we keep off every site, like "best" or "quality workmanship", because nobody can check it. Say what the job was and where.',
  record: "Part of the caption, like a free service, a warranty or a promise about hours, isn't in your confirmed business details. Take it out, or ask us to add it with a change request first.",
  rating: "Ratings and review counts can't go in a caption.",
  price: "Leave prices and percentages out of the caption. Your price ranges show in their own section.",
  financing: "Financing can't go in a caption. Payment, down payment or rate wording needs a full credit disclosure.",
  contact: "Leave phone numbers, web addresses and email out of the caption. Your contact details show from your business details.",
  dash: "Use a comma or a period in place of the long dash.",
  placeholder: "The caption still has placeholder text in it.",
} as const;

export type CaptionReason = keyof typeof CAPTION_REASONS;

export function isCaptionReason(value: string): value is CaptionReason {
  return Object.prototype.hasOwnProperty.call(CAPTION_REASONS, value);
}

export type CaptionCheck = { ok: true } | { ok: false; reasons: CaptionReason[] };

const SUPERLATIVE =
  /\b(?:best|finest|greatest|unmatched|unbeatable|unrivall?ed|unparalleled|second to none|perfect(?:ion)?|flawless|top[- ]?notch|top[- ]quality|world[- ]class|premier|number one|no\.? ?1)\b|#1\b/i;

const PRICE = /\$\s?\d|\b\d[\d,.]*\s?(?:%|percent\b|dollars?\b|bucks\b|k\b)/i;

const FINANCING =
  /\bfinanc\w*\b|\bapr\b|\bannual percentage rate\b|\bloans?\b|\bon credit\b|\b(?:monthly|easy)\s+payments?\b|\bpayment plans?\b|\bpay over time\b|\b(?:no|zero)\s+(?:money\s+)?down\b|\binterest[- ]free\b|\bdeferred interest\b/i;

const CONTACT =
  /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|biz|info|us|co)\b|[^\s@]+@[^\s@]+\.[a-z]{2,}|\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/i;

function reasonFor(rule: string): CaptionReason {
  if (rule === "style em-dash") return "dash";
  if (rule === "INV-9 rating-in-copy") return "rating";
  if (rule === "placeholder-text") return "placeholder";
  // A banned phrase, or an AI tell, which the owner reads the same way.
  return "phrase";
}

/** Checks one caption against the tenant's confirmed record; `packId` adds the pack's banned phrases. */
export function checkGalleryCaption(caption: string, facts: BusinessFacts, packId?: PackId, now: Date = new Date()): CaptionCheck {
  const reasons: CaptionReason[] = [];
  const add = (reason: CaptionReason) => {
    if (!reasons.includes(reason)) reasons.push(reason);
  };
  for (const f of standaloneCopyFindings(caption, "gallery caption", packId)) add(reasonFor(f.rule));
  if (SUPERLATIVE.test(caption)) add("phrase");
  if (PRICE.test(caption)) add("price");
  if (FINANCING.test(caption)) add("financing");
  if (CONTACT.test(caption)) add("contact");
  // Financing is never supported in a caption, so the record's own financing is left out.
  const record: FactsForOffers = { ...facts, financing: undefined };
  for (const hit of unsupportedOffers(caption, record, now)) {
    add(hit.claim === "financing" || hit.claim === "financing_terms" ? "financing" : hit.claim === "rank" ? "phrase" : "record");
  }
  return reasons.length === 0 ? { ok: true } : { ok: false, reasons };
}
