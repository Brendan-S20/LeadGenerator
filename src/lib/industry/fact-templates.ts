/**
 * Claims that render from facts through fixed templates. ADR-0026 (accepted
 * 2026-09-30).
 *
 * Four claim families are template-owned: tenure (`yearFounded`), warranty and
 * guarantee terms (`warranty`), honors (`honors`, deferred) and ratings (the
 * ProofFeed aggregates, model-free already). Under claims contract 2 the model
 * never states them: WRITE sees these fields as present with no values, the
 * gate blocks them in model copy, and the renderer draws them from the record
 * through the sentences below. Under contract 1, every stored site and fixture
 * today, nothing here changes what is written or gated.
 *
 * One module, so the prompt, the gate and the renderer cannot drift. Every
 * sentence here is customer-facing text: compliance approves each as an
 * "Approved:" quote in docs/03, and `fact-templates.test.ts` pins it
 * character for character. A template renders only a present field, verbatim
 * or in a frame true of every record carrying it (ADR-0026 decision 5).
 *
 * `honors` is in TEMPLATE_OWNED_FIELDS by name only. The field ships with the
 * owner confirm step; until then BusinessFacts has no `honors`, no honor
 * renders and none may be written (ADR-0026 decision 1).
 *
 * This module is data. Where each cell and line is drawn, and how it looks
 * inside the existing proof and trust components, is the renderer's
 * (src/lib/render, the designer's).
 */
import type { BusinessFacts } from "@/lib/schemas/site";

/** Record fields model copy never states under claims contract 2. */
export const TEMPLATE_OWNED_FIELDS = ["yearFounded", "warranty", "honors"] as const;
export type TemplateOwnedField = (typeof TEMPLATE_OWNED_FIELDS)[number];

export function isTemplateOwned(field: string): field is TemplateOwnedField {
  return (TEMPLATE_OWNED_FIELDS as readonly string[]).includes(field);
}

/**
 * The fixed words, as the renderer draws them. "Established" and "Est." are
 * the proof strip label and the hero mark prefix html.ts draws today, moved
 * here unchanged (ADR-0026 decision 2), so a contract 1 page renders byte for
 * byte as before once the renderer reads them from here.
 */
export const TEMPLATE_WORDS = {
  /** Proof strip and trust bar label under the founding year. */
  established: "Established",
  /** Hero mark prefix before the founding year. */
  est: "Est.",
  /** Trust bar value over a warranty that fits the label. */
  warranty: "Warranty",
  /** Trust bar value over a guarantee that is not a warranty (KK21-G1). */
  guarantee: "Guarantee",
} as const;

/** The trust signal label limit (src/lib/schemas/site.ts TrustSignal.label). A warranty is never cut to fit. */
export const WARRANTY_LABEL_MAX = 50;

/** A cell in the proof strip or the trust bar: a short value over a label. */
export interface TemplateCell {
  value: string;
  label: string;
}

/** Tenure, proof strip and trust bar cell: "{year}" over "Established". */
export function establishedCell(facts: BusinessFacts): TemplateCell | null {
  return facts.yearFounded ? { value: String(facts.yearFounded), label: TEMPLATE_WORDS.established } : null;
}

/** Tenure, hero mark: "Est. {year}". */
export function establishedMark(facts: BusinessFacts): string | null {
  return facts.yearFounded ? `${TEMPLATE_WORDS.est} ${facts.yearFounded}` : null;
}

/** Tenure, the first line of an `about` section: "Founded in {year}." */
export function foundedLine(facts: BusinessFacts): string | null {
  return facts.yearFounded ? `Founded in ${facts.yearFounded}.` : null;
}

/**
 * Warranty, trust bar cell: "Warranty" over the warranty verbatim, only when
 * the whole warranty fits the 50 character label. Never cut: a longer
 * warranty stays off the trust bar and renders in the warranty section.
 * KK21-G1: the confirm form's field is "Warranty or guarantee", so a record
 * that says guarante and not warrant ("Satisfaction guaranteed or we come
 * back free") reads "Guarantee"; anything else reads "Warranty".
 */
export function warrantyCell(facts: BusinessFacts): TemplateCell | null {
  const text = facts.warranty?.trim();
  if (!text || text.length > WARRANTY_LABEL_MAX) return null;
  const guarantee = /guarante/i.test(text) && !/warrant/i.test(text);
  return { value: guarantee ? TEMPLATE_WORDS.guarantee : TEMPLATE_WORDS.warranty, label: text };
}

/** Warranty, the body of a `warranty` section: the warranty verbatim. */
export function warrantyBody(facts: BusinessFacts): string | null {
  const text = facts.warranty?.trim();
  return text ? text : null;
}

/**
 * Every template the record supports, as data, for the renderer to place
 * where the pack already puts the section (ADR-0026 decision 2). Nothing is
 * rendered here. Under contract 1 the renderer draws the proof strip and hero
 * mark as it does today and nothing else; under contract 2 it also draws the
 * trust bar cells, the `about` first line and the `warranty` section body.
 */
export interface TemplatePlacements {
  proofStrip: TemplateCell | null;
  heroMark: string | null;
  trustBar: TemplateCell[];
  aboutFirstLine: string | null;
  warrantySectionBody: string | null;
}

export function templatePlacements(facts: BusinessFacts): TemplatePlacements {
  const established = establishedCell(facts);
  const warranty = warrantyCell(facts);
  return {
    proofStrip: established,
    heroMark: establishedMark(facts),
    trustBar: [established, warranty].filter((c): c is TemplateCell => c !== null),
    aboutFirstLine: foundedLine(facts),
    warrantySectionBody: warrantyBody(facts),
  };
}

/** How WRITE names a present template-owned field, with no value. */
const OWNED_FIELD_NAMES: Readonly<Record<TemplateOwnedField, string>> = {
  yearFounded: "founding year",
  warranty: "warranty",
  honors: "honors",
};

/** The template-owned fields this record carries, in TEMPLATE_OWNED_FIELDS order. */
export function presentTemplateOwned(facts: BusinessFacts): TemplateOwnedField[] {
  const record = facts as Record<string, unknown>;
  return TEMPLATE_OWNED_FIELDS.filter((f) => {
    const v = record[f];
    if (v === undefined || v === null) return false;
    if (typeof v === "string") return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    return true;
  });
}

/**
 * The line WRITE sees under contract 2 in place of the values (ADR-0026
 * decision 3): "RENDERED BY THE SITE, DO NOT RESTATE: founding year,
 * warranty". Null when the record carries none of them.
 */
export function writeMaskLine(facts: BusinessFacts): string | null {
  const present = presentTemplateOwned(facts);
  if (present.length === 0) return null;
  return `RENDERED BY THE SITE, DO NOT RESTATE: ${present.map((f) => OWNED_FIELD_NAMES[f]).join(", ")}`;
}

/** The record WRITE sees under contract 2: every template-owned field removed. */
export function maskTemplateOwned(facts: BusinessFacts): BusinessFacts {
  const masked: Record<string, unknown> = { ...facts };
  for (const f of TEMPLATE_OWNED_FIELDS) delete masked[f];
  return masked as BusinessFacts;
}
