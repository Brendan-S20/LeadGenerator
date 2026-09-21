import { describe, expect, it } from "vitest";
import { PLAN_SYSTEM, REVIEW_PROVENANCE_RULE, THEME_CHOICE, WRITE_SYSTEM } from "./site";
import { THEME_IDS } from "@/lib/design/themes";
import { REVIEW_PROVENANCE } from "@/lib/schemas/site";

/**
 * The planner picks a theme id from prose, so the prose is the enumeration.
 * A theme that exists in THEME_IDS but is missing from THEME_CHOICE can never
 * be chosen, and a name in THEME_CHOICE that is not a real id produces a plan
 * that fails schema validation. Both failures are silent without this test,
 * which is why the drift is asserted rather than reviewed.
 */

/** The ids THEME_CHOICE actually offers, read the way the model reads them. */
function offeredIds(): string[] {
  return THEME_CHOICE.split("\n")
    .map((line) => /^- ([a-z_]+):/.exec(line.trim())?.[1])
    .filter((id): id is string => Boolean(id));
}

describe("THEME_CHOICE", () => {
  it("offers exactly the themes that exist, in no more and no fewer", () => {
    expect(offeredIds().sort()).toEqual([...THEME_IDS].sort());
  });

  it("describes every theme with an audience line, not just a name", () => {
    for (const id of THEME_IDS) {
      const block = THEME_CHOICE.split(/\n- /).find((part) => part.startsWith(`${id}:`));
      expect(block, `${id} has no entry`).toBeDefined();
      expect(block!.trim().length, `${id} entry is too thin to choose on`).toBeGreaterThan(80);
    }
  });

  it("grants the model an id and nothing else, per ADR-0007", () => {
    expect(THEME_CHOICE).toMatch(/you do not choose\s+colors, type, spacing, or layout/);
    expect(THEME_CHOICE).toContain("cannot invent a theme");
  });

  it("reaches the planner's system prompt", () => {
    for (const id of THEME_IDS) {
      expect(PLAN_SYSTEM).toContain(`- ${id}:`);
    }
  });
});

/**
 * The live provider sends no JSON Schema: it prefills a brace and parses what
 * comes back, so a field the prompt never mentions is a field the model guesses.
 * Ruling 2026-09-21b, backlog 10l: WRITE may not author review content at all,
 * on any surface, for any business, so this prompt is now a prohibition rather
 * than a labelling rule, and the schema backs it: `Section.reviews` only parses
 * as `undefined`. INV-22.
 */
describe("the review provenance rule", () => {
  it("reaches the writer's system prompt", () => {
    expect(WRITE_SYSTEM).toContain(REVIEW_PROVENANCE_RULE);
  });

  it("states plainly that the writer never authors review content", () => {
    expect(REVIEW_PROVENANCE_RULE).toMatch(/you never write review content/i);
    // \s+ rather than a literal space: the prompt is hand word-wrapped, and a
    // phrase this long is not guaranteed to land on one line.
    expect(REVIEW_PROVENANCE_RULE).toMatch(/text\s+you\s+write\s+is\s+text\s+you\s+invented/i);
  });

  it("names every provenance label so the writer knows none of them are its to use", () => {
    for (const label of REVIEW_PROVENANCE) {
      expect(REVIEW_PROVENANCE_RULE).toContain(label);
    }
  });

  it("tells the writer the reviews section is a placeholder it does not populate", () => {
    expect(REVIEW_PROVENANCE_RULE).toMatch(
      /placeholder\s+the\s+site\s+fills\s+from\s+the\s+business's\s+real\s+records/i,
    );
    expect(REVIEW_PROVENANCE_RULE).toMatch(/never\s+write\s+a\s+rating\s+average\s+or\s+a\s+review\s+total/i);
  });
});
