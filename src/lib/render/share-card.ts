/**
 * The generated share card (issue #485, part 1): what a link preview shows for
 * a published customer site. It carries the business name and, where the
 * confirmed primary service names one, the trade. Nothing else: no owner photo
 * (INV-14, the consent covers the site only), no stock (INV-29 bound 5), no
 * phone, address or review. This file is the words; the drawing and the route
 * are `src/app/_lib/share-card/image.tsx`.
 */

import type { PackId } from "@/lib/industry/packs";
import { schemaOrgBusinessType } from "@/lib/pipeline/dress";
import type { BusinessFacts } from "@/lib/schemas/site";

export const SHARE_CARD_PATH = "/_share-card.png";
export const SHARE_CARD_SIZE = { width: 1200, height: 630 } as const;

/** The trade for each subtype the page's structured data already asserts (INV-9). */
const SUBTYPE_TRADE: Readonly<Record<string, string>> = {
  Plumber: "Plumbing",
  Electrician: "Electrical",
  HVACBusiness: "Heating and cooling",
  RoofingContractor: "Roofing",
  AutoRepair: "Auto repair",
  Dentist: "Dentistry",
  LegalService: "Legal services",
};

/** The /start trades with no schema.org subtype, on the same whole-word evidence from the primary service. */
const OTHER_TRADES: ReadonlyArray<{ pack: PackId; evidence: RegExp; trade: string }> = [
  { pack: "trades_emergency", evidence: /\bdrains?\b/i, trade: "Drain cleaning" },
  { pack: "trades_emergency", evidence: /\b(?:locksmith(?:ing)?|lockouts?)\b/i, trade: "Locksmith" },
  { pack: "trades_replacement", evidence: /\bsiding\b/i, trade: "Siding" },
  { pack: "trades_replacement", evidence: /\bwindows? (?:replacement|installation)\b|\breplacement windows?\b/i, trade: "Windows" },
  { pack: "trades_replacement", evidence: /\bremodel(?:s|ing|er)?\b/i, trade: "Remodeling" },
  { pack: "auto_marine", evidence: /\b(?:marine|boats?|outboards?)\b/i, trade: "Marine service" },
];

/** The trade the confirmed primary service names, or null. Never guessed from the business name or the category. */
export function shareCardTrade(facts: BusinessFacts, pack: PackId): string | null {
  const primary = facts.services[0]?.name ?? "";
  const other = OTHER_TRADES.find((t) => t.pack === pack && t.evidence.test(primary));
  /* The other trades first: "Boat engine repair" must not read as auto repair. */
  return other?.trade ?? SUBTYPE_TRADE[schemaOrgBusinessType(facts, pack)] ?? null;
}

/**
 * What the image renderer's built-in Latin font draws. Anything outside it
 * would make the renderer fetch a font or emoji from a third-party host, so
 * nothing outside it is ever handed over. © and ® are left out for that
 * reason: the renderer treats them as emoji.
 */
const DRAWABLE = /^[ -~¡-¨ª-­¯-ÿ\u2013\u2014‘’“”•…]$/;
const NAME_MAX = 90;

/** The name as the card draws it, or null when a letter or digit of it cannot be drawn: no card beats a misspelt one. */
export function shareCardName(displayName: string): string | null {
  let out = "";
  for (const char of displayName.normalize("NFC")) {
    if (DRAWABLE.test(char)) out += char;
    else if (/[\p{L}\p{N}]/u.test(char)) return null;
    else out += " ";
  }
  const name = out.replace(/\s+/g, " ").trim();
  if (!/[\p{L}\p{N}]/u.test(name)) return null;
  return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1).trimEnd()}…` : name;
}

export interface ShareCard {
  readonly name: string;
  readonly trade: string | null;
  readonly alt: string;
}

export function shareCard(facts: BusinessFacts, pack: PackId): ShareCard | null {
  const name = shareCardName(facts.displayName);
  if (name === null) return null;
  const trade = shareCardTrade(facts, pack);
  return { name, trade, alt: trade === null ? name : `${name}, ${trade}` };
}
