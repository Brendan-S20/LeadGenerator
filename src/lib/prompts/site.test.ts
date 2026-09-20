import { describe, expect, it } from "vitest";
import { PLAN_SYSTEM, THEME_CHOICE } from "./site";
import { THEME_IDS } from "@/lib/design/themes";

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
