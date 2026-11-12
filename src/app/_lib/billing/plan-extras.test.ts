import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compareGroups, PLAN_EXTRAS_COPY, pricingFaq, shopAddonNote, tierLineup } from "@/app/_lib/billing/copy";
import { PricingCompare } from "@/app/control/_components/pricing-compare";
import { TierLadder } from "@/app/control/_components/tier-ladder";
import { PLAN_EXTRAS_OFF, planExtrasOf, SHOP_ADDON_FIELD, shopAddonChosen, shopAddonOffered, type PlanExtras } from "./plan-extras";

/**
 * Issue #181: the store add-on and social posting on the pricing surfaces,
 * dark. With SHOP_ENABLED and SOCIAL_POSTING_LIVE off (the committed
 * default) every surface renders exactly what it rendered with no extras;
 * with them on in a test, the add-on says "$79 a month" everywhere it shows.
 */

const ON: PlanExtras = { shop: true, social: true };
const noop = async () => undefined;

/** The three pricing surfaces: the landing band (cards and table), the /account picker, and /claim's context ladder. */
function surfaces(extras?: PlanExtras, shopAddon = false): string[] {
  const x = extras ? { extras } : {};
  return [
    renderToStaticMarkup(createElement(TierLadder, { anchorTo: "/start", compact: true, ...x })),
    renderToStaticMarkup(createElement(PricingCompare, { ...x })),
    renderToStaticMarkup(createElement(TierLadder, { onAction: noop, sale: "every_tier", shopAddon, ...x })),
    renderToStaticMarkup(createElement(TierLadder, { ...x })),
  ];
}

afterEach(() => vi.unstubAllEnvs());

describe("flags off: the pricing surfaces are what they were", () => {
  it("both flags are off by default and read only an exact true", () => {
    expect(planExtrasOf({})).toEqual(PLAN_EXTRAS_OFF);
    expect(planExtrasOf({ SHOP_ENABLED: "TRUE", SOCIAL_POSTING_LIVE: "1" })).toEqual(PLAN_EXTRAS_OFF);
    expect(planExtrasOf({ SHOP_ENABLED: "true", SOCIAL_POSTING_LIVE: "true" })).toEqual(ON);
    expect(planExtrasOf()).toEqual(PLAN_EXTRAS_OFF);
  });

  it("each surface with today's env is byte-identical to the same surface with the extras explicitly off", () => {
    expect(surfaces()).toEqual(surfaces(PLAN_EXTRAS_OFF));
  });

  it("no surface carries a store or social word, a $79, an add-on box or the add-on style block", () => {
    for (const html of surfaces()) {
      expect(html).not.toContain("$79");
      expect(html).not.toContain(SHOP_ADDON_FIELD);
      expect(html).not.toMatch(/addon|Facebook|Instagram|auto-post|Store add-on/i);
    }
  });

  it("a stale shopAddon prop with the flag off still renders no box: the page passes shopAddonOffered, which is false", () => {
    expect(shopAddonOffered({ STRIPE_SECRET_KEY: "sk_test_x", BILLING_TEST_TIERS_OPEN: "true" })).toBe(false);
    const form = new FormData();
    form.set(SHOP_ADDON_FIELD, "yes");
    expect(shopAddonChosen(form, {})).toBe(false);
  });

  it("the copy helpers add nothing with the extras off", () => {
    expect(compareGroups(undefined, PLAN_EXTRAS_OFF).map((g) => g.title)).toEqual(["Your site", "Changes and support", "Billing"]);
    expect(shopAddonNote(PLAN_EXTRAS_OFF)).toBeNull();
    expect(pricingFaq(undefined, PLAN_EXTRAS_OFF)).toEqual(pricingFaq());
    for (const id of ["foundation", "growth", "command"] as const) expect(tierLineup(id, undefined, PLAN_EXTRAS_OFF)).toEqual(tierLineup(id));
  });
});

describe("flags on (tests only): the store add-on is $79 a month everywhere", () => {
  it("the note, the compare row, the box and the pricing question all say $79 a month, and no surface says another price for it", () => {
    const [landing = "", compare = "", account = ""] = surfaces(ON, true);
    expect(landing).toContain("Add a store to any plan for $79 a month. We take no cut of your sales.");
    expect(account).toContain("Add a store to any plan for $79 a month.");
    expect(account).toContain(`<input type="checkbox" name="${SHOP_ADDON_FIELD}" value="yes"/>`);
    expect(account).toContain("Add the store for $79 a month");
    // Unticked: INV-28 ROSCA (2) (c), no pre-selected add-on.
    expect(account).not.toMatch(/name="shop_addon"[^>]*checked/);
    expect(compare).toContain(PLAN_EXTRAS_COPY.shopRow);
    expect((compare.match(/\$79 a month/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(compare).toContain(PLAN_EXTRAS_COPY.shopFaq.q);
    for (const html of [landing, compare, account]) {
      expect(html).not.toMatch(/\$79\/mo|\$79 per month|\$79\.00|\$79 monthly/);
      expect(html).not.toMatch(/\u2014/);
    }
    for (const text of [PLAN_EXTRAS_COPY.shopNote, PLAN_EXTRAS_COPY.shopCheckbox, PLAN_EXTRAS_COPY.shopFaq.a]) expect(text).toContain("$79 a month");
  });

  it("the box renders only where checkout can sell the add-on: one per Choose form", () => {
    const [, , withBox = ""] = surfaces({ shop: true, social: false }, true);
    const [, , withoutBox = ""] = surfaces({ shop: true, social: false }, false);
    expect((withBox.match(/name="shop_addon"/g) ?? []).length).toBe(3);
    expect(withoutBox).not.toContain(SHOP_ADDON_FIELD);
  });

  it("social posting: one line on Growth's card, Command inherits it, Foundation has none; the table marks each plan", () => {
    const social: PlanExtras = { shop: false, social: true };
    expect(tierLineup("growth", undefined, social).features.map((f) => f.text)).toContain(PLAN_EXTRAS_COPY.socialFeature);
    expect(tierLineup("command", undefined, social).features.map((f) => f.text)).not.toContain(PLAN_EXTRAS_COPY.socialFeature);
    expect(tierLineup("foundation", undefined, social).features.map((f) => f.text)).not.toContain(PLAN_EXTRAS_COPY.socialFeature);
    const group = compareGroups(undefined, social).find((g) => g.title === "Social posting");
    expect(group?.rows.map((r) => [r.label, r.cells])).toEqual([
      [PLAN_EXTRAS_COPY.socialRow, { foundation: false, growth: true, command: true }],
      [PLAN_EXTRAS_COPY.socialApprovalRow, { foundation: false, growth: true, command: true }],
    ]);
    expect(pricingFaq(undefined, social).map((f) => f.q)).toContain(PLAN_EXTRAS_COPY.socialFaq.q);
    // Billing stays the last group.
    expect(compareGroups(undefined, ON).map((g) => g.title)).toEqual(["Your site", "Changes and support", "Store and social posting", "Billing"]);
  });

  it("reads the flags from the env at render", () => {
    vi.stubEnv("SHOP_ENABLED", "true");
    expect(renderToStaticMarkup(createElement(TierLadder, { anchorTo: "/start", compact: true }))).toContain("$79 a month");
    vi.stubEnv("SHOP_ENABLED", "");
    expect(renderToStaticMarkup(createElement(TierLadder, { anchorTo: "/start", compact: true }))).not.toContain("$79");
  });
});
