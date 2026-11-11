import type { BusinessFacts } from "@/lib/schemas/site";
import { unsupportedOffers, type FactsForOffers } from "@/lib/industry/offers";
import type { PackId } from "@/lib/industry/packs";
import { standaloneCopyFindings } from "./qa";

/**
 * Issue #175: the gate on model-written product copy (a product name or
 * description a model drafted). ADR-0003 and INV-9: no claim the confirmed
 * record does not carry, and the same text rules as page copy (no long dash,
 * no AI tell, no placeholder, the universal and pack banned phrases from
 * ./banned-phrase.ts, no rating), plus the record's offer and capability
 * table ("free", a warranty, "same day" need the record to say so).
 *
 * Owner-typed text is the owner's and is not run through this. The catalog
 * service calls it only when a draft says `copySource: "model"`, and refuses
 * the write on any finding. Nothing in Shop 2 writes model copy yet; the gate
 * is here so the first path that does cannot skip it.
 */

export type ProductCopyReason = "phrase" | "record" | "rating" | "dash" | "placeholder";

export type ProductCopyCheck = { ok: true } | { ok: false; reasons: ProductCopyReason[] };

function reasonFor(rule: string): ProductCopyReason {
  if (rule === "style em-dash") return "dash";
  if (rule === "INV-9 rating-in-copy") return "rating";
  if (rule === "placeholder-text") return "placeholder";
  return "phrase";
}

export function checkModelProductCopy(text: string, facts: BusinessFacts, packId?: PackId, now: Date = new Date()): ProductCopyCheck {
  const reasons: ProductCopyReason[] = [];
  const add = (r: ProductCopyReason) => {
    if (!reasons.includes(r)) reasons.push(r);
  };
  if (text.trim().length === 0) return { ok: true };
  for (const f of standaloneCopyFindings(text, "product copy", packId)) add(reasonFor(f.rule));
  for (const hit of unsupportedOffers(text, facts as FactsForOffers, now)) add(hit.claim === "rank" ? "phrase" : "record");
  return reasons.length === 0 ? { ok: true } : { ok: false, reasons };
}
