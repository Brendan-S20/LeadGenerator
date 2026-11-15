import type { Finding } from "./qa";

/**
 * The owner's to-do list for a preview (issue #225): every pack-required fact
 * the record does not carry yet, read from the generation's own QA findings.
 *
 * On a preview a missing pack `requiredData` field is a warning, not a
 * blocker, and it is stored with the generation's QA report like any other
 * finding (`sites.qa_report` on postgres, `pages.json` on files). So the
 * to-dos need no table and no migration: they are derived from what was
 * stored, and they disappear on the next build once the owner has supplied
 * the fact. Publish still refuses the same finding as a blocker.
 *
 * Never a prompt to invent anything: a to-do names what the owner has to give
 * us. Nothing here fills a field or substitutes for one.
 */

export interface OwnerTodo {
  /** The `business_facts` field the pack needs. */
  readonly field: string;
  /** What the owner is asked for, in plain words. */
  readonly ask: string;
}

/**
 * Plain asks for the fields a preview most often lacks. Operator-facing on
 * /ops today; proposed as the owner's own wording once compliance approves
 * owner-facing copy (see the PR for #225). A field not listed here falls back
 * to its field name.
 */
export const OWNER_TODO_ASK: Readonly<Record<string, string>> = {
  priceRanges: "Price ranges for your main jobs",
  gallery: "Photos of your own finished jobs, with the town for each",
};

const RULE = "pack missing-required-data";
const PREFIX = "business_facts.";

/** The to-dos in a generation's findings, one per field, in finding order. */
export function ownerTodosFrom(findings: readonly Finding[]): OwnerTodo[] {
  const seen = new Set<string>();
  const out: OwnerTodo[] = [];
  for (const f of findings) {
    if (f.rule !== RULE || f.severity !== "warning" || !f.where.startsWith(PREFIX)) continue;
    const field = f.where.slice(PREFIX.length);
    if (seen.has(field)) continue;
    seen.add(field);
    out.push({ field, ask: OWNER_TODO_ASK[field] ?? field });
  }
  return out;
}
