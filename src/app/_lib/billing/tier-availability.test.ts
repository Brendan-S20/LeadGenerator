import { describe, expect, it } from "vitest";
import { TIERS, TIER_PAGE_CAPS, tierRank, type TierId } from "@/lib/providers/billing";
import { CHANGE_REQUEST_ALLOWANCE } from "../change-requests/allowance";
import { FEATURE_CONDITIONS, TIER_LINEUPS, tierLineup } from "./copy";

/**
 * Issue #62: `available` flips per tier only in the commit that also flips
 * the last feature on that tier's card. This fails when a tier is available
 * (sold live) while any of its lineup items is still `notBuilt` or `planned`,
 * or waits on a condition that is false today (issue #66: the gallery is built
 * and waits on `photo_links`, so it still holds Growth back).
 *
 * Foundation predated the rule with one such item, the preview line. Issue
 * #139 found it shipped and took it off this list; any new unbuilt item fails.
 */
const KNOWN_BEFORE_THE_RULE: Readonly<Record<TierId, readonly string[]>> = {
  foundation: [],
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

  // Issue #6: no plan sold live may cost more than the plan below it while
  // including the same thing. Each available tier above Foundation must hold
  // an enforced extra (more pages or more changes a month), show at least one
  // untagged item on its card, and lead in from the plan below.
  const monthly = (id: TierId) => {
    const a = CHANGE_REQUEST_ALLOWANCE[id];
    return a.period === "quarter" ? a.limit / 3 : a.limit;
  };
  for (const tier of TIERS.filter((t) => t.available && tierRank(t.id) > 0)) {
    it(`${tier.id}: sold live only while it includes something beyond the plan below (issue #6)`, () => {
      const below = TIERS.find((t) => tierRank(t.id) === tierRank(tier.id) - 1)!;
      expect(tier.priceUsd).toBeGreaterThan(below.priceUsd);
      const caps = TIER_PAGE_CAPS[tier.id];
      const capsBelow = TIER_PAGE_CAPS[below.id];
      const morePages =
        caps.servicePages >= capsBelow.servicePages &&
        caps.townPages >= capsBelow.townPages &&
        (caps.servicePages > capsBelow.servicePages || caps.townPages > capsBelow.townPages);
      const moreChanges = monthly(tier.id) > monthly(below.id);
      expect(morePages || moreChanges).toBe(true);
      expect(tierLineup(tier.id).features.filter((f) => f.tag === null).length).toBeGreaterThan(0);
      expect(TIER_LINEUPS[tier.id].leadIn).toContain(below.name);
    });
  }
});
