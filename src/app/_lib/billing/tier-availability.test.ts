import { describe, expect, it } from "vitest";
import { TIERS, type TierId } from "@/lib/providers/billing";
import { FEATURE_CONDITIONS, TIER_LINEUPS } from "./copy";

/**
 * Issue #62: `available` flips per tier only in the commit that also flips
 * the last feature on that tier's card. This fails when a tier is available
 * (sold live) while any of its lineup items is still `notBuilt` or `planned`,
 * or waits on a condition that is false today (issue #66: the gallery is built
 * and waits on `photo_links`, so it still holds Growth back).
 *
 * Foundation predates the rule with one such item, named here by its text so
 * that any new unbuilt Foundation item still fails. It comes off this list in
 * the commit that builds it or takes it off the card (#26, #53).
 */
const KNOWN_BEFORE_THE_RULE: Readonly<Record<TierId, readonly string[]>> = {
  foundation: ["Preview of your finished site before you pay"],
  growth: [],
  command: [],
};

describe("tier availability follows the card (issue #62)", () => {
  for (const tier of TIERS) {
    it(`${tier.id}: available only once no lineup item is notBuilt, planned or waiting on its condition`, () => {
      const waiting = TIER_LINEUPS[tier.id].features
        .filter((feature) => feature.notBuilt === true || feature.planned === true || (feature.liveWhen !== undefined && !FEATURE_CONDITIONS[feature.liveWhen]))
        .map((feature) => feature.text)
        .filter((text) => !KNOWN_BEFORE_THE_RULE[tier.id].includes(text));
      if (tier.available) expect(waiting).toEqual([]);
    });
  }

  it("Growth and Command are available (issue #129): their cards list only items included today", () => {
    expect(TIERS.filter((t) => t.id !== "foundation").map((t) => [t.id, t.available])).toEqual([
      ["growth", true],
      ["command", true],
    ]);
  });

  it("the known list names only items that are still unbuilt, so a shipped item cannot hide behind it", () => {
    for (const tier of TIERS) {
      for (const text of KNOWN_BEFORE_THE_RULE[tier.id]) {
        const item = TIER_LINEUPS[tier.id].features.find((feature) => feature.text === text);
        expect(item?.notBuilt === true || item?.planned === true).toBe(true);
      }
    }
  });
});
