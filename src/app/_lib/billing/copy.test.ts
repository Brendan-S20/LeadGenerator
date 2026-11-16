import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { TIERS } from "@/lib/providers/billing";
import { PACK_IDS } from "@/lib/industry/packs";
import { slotsFor } from "@/lib/photos/slots";
import { realOwnerConditionsMet } from "@/app/_lib/photos/copy";
import { TierLadder } from "@/app/control/_components/tier-ladder";
import {
  FEATURE_CONDITIONS,
  FOUNDATION_PAIR_ITEM,
  GALLERY_PAIR_CELL,
  PRICING_PAGE,
  TIER_LINEUPS,
  compareGroups,
  packTakesPairs,
  pricingFaq,
  tierLineup,
  type FeatureConditions,
} from "./copy";

/**
 * Issue #66 (Brendan, 2026-11-16, via Helm): "yes, put the before and after
 * pair back on the Foundation card". Product GATE on PR #234 and the
 * compliance check (PS1): only packs whose photo slots ask for a before and
 * after can fill one, so the public line names those trades, a signed-in
 * buyer whose pack takes no pairs does not see it, and the table says Growth
 * and Command get the full gallery.
 */
const PAIR_PACKS = PACK_IDS.filter((pack) => slotsFor(pack).some((s) => s.kind === "job_before") && slotsFor(pack).some((s) => s.kind === "job_after"));
const NO_PAIR_PACKS = PACK_IDS.filter((pack) => !PAIR_PACKS.includes(pack));
const OFF: FeatureConditions = { leads_reach_owner: false, domain_flow: false, photo_links: false, fact_confirm: false, phone_every_page: false, command_service: false };
const pairRow = (pack?: Parameters<typeof compareGroups>[2], conditions: FeatureConditions = FEATURE_CONDITIONS) =>
  compareGroups(conditions, undefined, pack)
    .flatMap((g) => g.rows)
    .find((r) => r.label === FOUNDATION_PAIR_ITEM);

describe("the Foundation before and after pair (issue #66)", () => {
  it("pins the card line, scoped to the trades that take pairs, keyed and behind the photo link", () => {
    expect(FOUNDATION_PAIR_ITEM).toBe("One before and after pair from your own job photos (roofing, siding, windows and remodeling)");
    const item = TIER_LINEUPS.foundation.features.find((f) => f.text === FOUNDATION_PAIR_ITEM);
    expect(item).toEqual({ text: FOUNDATION_PAIR_ITEM, key: true, liveWhen: "photo_links", needsPairs: true });
    expect(FEATURE_CONDITIONS.photo_links).toBe(realOwnerConditionsMet());
    expect(FEATURE_CONDITIONS.photo_links).toBe(true);
    expect(tierLineup("foundation").features.find((f) => f.text === FOUNDATION_PAIR_ITEM)).toEqual({ text: FOUNDATION_PAIR_ITEM, key: true, tag: null });
  });

  it("only trades_replacement takes pairs today, and the scoped line names exactly its trades", () => {
    expect(PAIR_PACKS).toEqual(["trades_replacement"]);
    for (const pack of PACK_IDS) expect(packTakesPairs(pack), pack).toBe(PAIR_PACKS.includes(pack));
    expect(NO_PAIR_PACKS.length).toBeGreaterThan(0);
  });

  it("a signed-in buyer whose pack takes no pairs sees no pair line on the card or in the table", () => {
    for (const pack of NO_PAIR_PACKS) {
      for (const tier of TIERS) {
        expect(tierLineup(tier.id, FEATURE_CONDITIONS, undefined, pack).features.map((f) => f.text).join(" "), `${pack} ${tier.id}`).not.toMatch(/before and after|gallery/i);
      }
      expect(pairRow(pack), pack).toBeUndefined();
      const html = renderToStaticMarkup(createElement(TierLadder, { pack }));
      expect(html, pack).not.toMatch(/before and after/i);
    }
  });

  it("a buyer whose pack takes pairs, an unknown pack and the public page all show the line", () => {
    for (const pack of [...PAIR_PACKS, null, undefined]) {
      const shown = tierLineup("foundation", FEATURE_CONDITIONS, undefined, pack).features.find((f) => f.text === FOUNDATION_PAIR_ITEM);
      expect(shown, String(pack)).toEqual({ text: FOUNDATION_PAIR_ITEM, key: true, tag: null });
      expect(pairRow(pack), String(pack)).toBeDefined();
      expect(renderToStaticMarkup(createElement(TierLadder, { pack })), String(pack)).toContain(FOUNDATION_PAIR_ITEM);
    }
  });

  it("is on every plan: Growth and Command inherit the line, and the table says they get the full gallery", () => {
    expect(TIER_LINEUPS.growth.leadIn).toBe("Everything in Foundation, plus");
    expect(TIER_LINEUPS.command.leadIn).toBe("Everything in Growth, plus");
    for (const id of ["growth", "command"] as const) {
      expect(TIER_LINEUPS[id].features.map((f) => f.text).join(" ")).not.toMatch(/before and after|gallery/i);
    }
    expect(GALLERY_PAIR_CELL).toBe("Full before and after gallery");
    expect(pairRow()?.cells).toEqual({ foundation: true, growth: GALLERY_PAIR_CELL, command: GALLERY_PAIR_CELL });
    expect(pairRow()?.liveWhen).toBe("photo_links");
  });

  it("while the photo link cannot reach a real owner, every cell of the row reads Coming soon, the gallery cells included", () => {
    expect(pairRow(undefined, OFF)?.cells).toEqual({ foundation: "coming_soon", growth: "coming_soon", command: "coming_soon" });
    expect(tierLineup("foundation", OFF).features.find((f) => f.text === FOUNDATION_PAIR_ITEM)?.tag).toBe("coming_soon");
  });

  it("keeps the pricing FAQ consistent: no answer calls the pair unbuilt or left out of a plan", () => {
    const building = PRICING_PAGE.faq.find((f) => f.q === "What are you still building?")!.a;
    expect(building).toContain("None of these is included in any plan today.");
    expect(building).not.toMatch(/before and after|gallery|photo/i);
    for (const pack of [undefined, ...PACK_IDS]) {
      for (const { q, a } of pricingFaq(FEATURE_CONDITIONS, undefined, pack)) expect(`${q} ${a}`, `${String(pack)} ${q}`).not.toMatch(/before and after|gallery/i);
    }
  });
});
