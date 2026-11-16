import { describe, expect, it } from "vitest";
import { TIERS } from "@/lib/providers/billing";
import { realOwnerConditionsMet } from "@/app/_lib/photos/copy";
import { FEATURE_CONDITIONS, FOUNDATION_PAIR_ITEM, PRICING_PAGE, TIER_LINEUPS, compareGroups, pricingFaq, tierLineup } from "./copy";

/**
 * Issue #66 (Brendan, 2026-11-16, via Helm): "yes, put the before and after
 * pair back on the Foundation card". Growth and Command open with "Everything
 * in Foundation", so the pair is on every plan, and the pricing FAQ must agree.
 */
describe("the Foundation before and after pair (issue #66)", () => {
  it("pins the Foundation card line, keyed so the card shows it, behind the photo link", () => {
    expect(FOUNDATION_PAIR_ITEM).toBe("One before and after pair from your own job photos");
    const item = TIER_LINEUPS.foundation.features.find((f) => f.text === FOUNDATION_PAIR_ITEM);
    expect(item).toEqual({ text: FOUNDATION_PAIR_ITEM, key: true, liveWhen: "photo_links" });
    expect(FEATURE_CONDITIONS.photo_links).toBe(realOwnerConditionsMet());
    expect(FEATURE_CONDITIONS.photo_links).toBe(true);
    const shown = tierLineup("foundation").features.find((f) => f.text === FOUNDATION_PAIR_ITEM);
    expect(shown).toEqual({ text: FOUNDATION_PAIR_ITEM, key: true, tag: null });
  });

  it("is on every plan: Growth and Command inherit it and do not restate it", () => {
    expect(TIER_LINEUPS.growth.leadIn).toBe("Everything in Foundation, plus");
    expect(TIER_LINEUPS.command.leadIn).toBe("Everything in Growth, plus");
    for (const id of ["growth", "command"] as const) {
      expect(TIER_LINEUPS[id].features.map((f) => f.text).join(" ")).not.toMatch(/before and after|gallery/i);
    }
    const row = compareGroups()
      .flatMap((g) => g.rows)
      .find((r) => r.label === FOUNDATION_PAIR_ITEM);
    expect(row?.cells).toEqual(Object.fromEntries(TIERS.map((t) => [t.id, true])));
    expect(row?.liveWhen).toBe("photo_links");
  });

  it("keeps the pricing FAQ consistent: no answer calls the pair unbuilt or left out of a plan", () => {
    const building = PRICING_PAGE.faq.find((f) => f.q === "What are you still building?")!.a;
    expect(building).toContain("None of these is included in any plan today.");
    expect(building).not.toMatch(/before and after|gallery|photo/i);
    for (const { q, a } of pricingFaq()) {
      expect(`${q} ${a}`, q).not.toMatch(/before and after|gallery/i);
    }
  });
});
