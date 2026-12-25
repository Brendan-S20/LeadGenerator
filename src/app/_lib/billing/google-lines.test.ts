import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Landing } from "@/app/control/_components/landing";
import { landingStateFromEnv } from "@/app/control/_components/landing-conditions";
import { LISTING_PROFILE, listingProfileLine } from "@/app/control/_components/landing-copy";
import { PricingCompare } from "@/app/control/_components/pricing-compare";
import { TierLadder, TIER_NOT_FOR_SALE } from "@/app/control/_components/tier-ladder";
import { compareGroups, FEATURE_CONDITIONS, PRICING_PAGE, pricingFaq, tierLineup, type FeatureConditions } from "./copy";

/** The Google lines on the plan page: ready, and off until each feature works on a real profile. */

const PROFILE_CARD = "Phone, hours and website link on your Google Business Profile, updated when you approve";
const REVIEWS_CARD = "Your Google reviews on your site (not for health practices)";
const DRAFTS_CARD = "Drafted replies to your Google reviews. You approve each one (not for health practices)";
const PROFILE_LINE = "On Growth and Command we update its phone, hours and website link when you approve.";
const NO_WORK = "No plan includes work on your profile today.";
const BUILDING =
  "Google Business Profile updates, review request emails, an instant reply to quote requests, a seasonal offer banner, texts for new requests, call tracking, a text back to missed callers, two-way texting, drafted review replies and sites for more than one location. None of these is included in any plan today. We add an item to a plan only once it works.";
const WITHOUT_PROFILE =
  "Review request emails, an instant reply to quote requests, a seasonal offer banner, texts for new requests, call tracking, a text back to missed callers, two-way texting, drafted review replies and sites for more than one location. None of these is included in any plan today. We add an item to a plan only once it works.";
const WITHOUT_DRAFTS =
  "Google Business Profile updates, review request emails, an instant reply to quote requests, a seasonal offer banner, texts for new requests, call tracking, a text back to missed callers, two-way texting and sites for more than one location. None of these is included in any plan today. We add an item to a plan only once it works.";

const KEYS = ["gbp_profile_changes", "gbp_site_reviews", "gbp_reply_drafts"] as const;
const with_ = (...on: (typeof KEYS)[number][]): FeatureConditions => ({ ...FEATURE_CONDITIONS, ...Object.fromEntries(on.map((k) => [k, true])) });
const cardTexts = (tier: "foundation" | "growth" | "command", c: FeatureConditions) => tierLineup(tier, c).features.map((f) => f.text);
const rows = (c: FeatureConditions) => compareGroups(c).flatMap((g) => g.rows);
const building = (c: FeatureConditions) => pricingFaq(c).find((f) => f.q === "What are you still building?")!.a;

const text = (html: string) => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const planPage = (c: FeatureConditions) => text(renderToStaticMarkup(createElement(TierLadder, { conditions: c })) + renderToStaticMarkup(createElement(PricingCompare, { conditions: c })));
const homePage = (c: FeatureConditions) => text(renderToStaticMarkup(createElement(Landing, { state: { ...landingStateFromEnv({ sent: false }, {}), conditions: c } })));

afterEach(() => vi.unstubAllEnvs());

describe("today", () => {
  it("has all three off", () => {
    for (const key of KEYS) expect(FEATURE_CONDITIONS[key]).toBe(false);
  });

  it("stays off whatever the Google switches say", async () => {
    vi.stubEnv("GBP_ENABLED", "true");
    vi.stubEnv("REVIEW_REPLIES_LIVE", "true");
    vi.stubEnv("GBP_TEST_SITES", "some-site");
    vi.resetModules();
    const fresh = await import("./copy");
    for (const key of KEYS) expect(fresh.FEATURE_CONDITIONS[key]).toBe(false);
  });

  it("shows none of the new words and keeps the old ones", () => {
    for (const page of [planPage(FEATURE_CONDITIONS), homePage(FEATURE_CONDITIONS)]) {
      for (const line of [PROFILE_CARD, REVIEWS_CARD, DRAFTS_CARD, PROFILE_LINE]) expect(page).not.toContain(line);
      expect(page).toContain(BUILDING);
    }
    expect(homePage(FEATURE_CONDITIONS)).toContain(NO_WORK);
    expect(PRICING_PAGE.faq.map((f) => f.a)).toContain(BUILDING);
  });
});

describe("each condition on", () => {
  it("profile changes: the Growth line, its row, the profile line, and the question drops profile updates", () => {
    const c = with_("gbp_profile_changes");
    expect(cardTexts("growth", c)).toContain(PROFILE_CARD);
    expect(cardTexts("growth", c)).not.toContain(REVIEWS_CARD);
    expect(rows(c).find((r) => r.label === PROFILE_CARD)!.cells).toEqual({ foundation: false, growth: true, command: true });
    expect(building(c)).toBe(WITHOUT_PROFILE);
    const home = homePage(c);
    expect(home).toContain(`${LISTING_PROFILE.label}`);
    expect(home).toContain(PROFILE_LINE);
    expect(home).not.toContain(NO_WORK);
    expect(home).toContain(PROFILE_CARD);
  });

  it("website reviews: only the reviews line", () => {
    const c = with_("gbp_site_reviews");
    expect(cardTexts("growth", c)).toContain(REVIEWS_CARD);
    expect(cardTexts("growth", c)).not.toContain(PROFILE_CARD);
    expect(rows(c).find((r) => r.label === REVIEWS_CARD)!.cells).toEqual({ foundation: false, growth: true, command: true });
    expect(building(c)).toBe(BUILDING);
    expect(homePage(c)).toContain(NO_WORK);
    expect(homePage(c)).not.toContain(PROFILE_LINE);
  });

  it("reply drafting: the Command line, and the question drops drafted replies", () => {
    const c = with_("gbp_reply_drafts");
    expect(cardTexts("command", c)).toContain(DRAFTS_CARD);
    expect(cardTexts("growth", c)).not.toContain(DRAFTS_CARD);
    expect(rows(c).find((r) => r.label === DRAFTS_CARD)!.cells).toEqual({ foundation: false, growth: false, command: true });
    expect(building(c)).toBe(WITHOUT_DRAFTS);
    expect(homePage(c)).toContain(NO_WORK);
  });

  it.each([[[]], [["gbp_profile_changes"]], [["gbp_site_reviews"]], [["gbp_reply_drafts"]], [[...KEYS]]] as const)(
    "%j: no Coming soon from these, Foundation unchanged, Growth and Command still not for sale",
    (on) => {
      const c = with_(...on);
      for (const tier of ["foundation", "growth", "command"] as const) expect(tierLineup(tier, c).features.filter((f) => f.tag)).toEqual(tierLineup(tier, FEATURE_CONDITIONS).features.filter((f) => f.tag));
      expect(cardTexts("foundation", c)).toEqual(cardTexts("foundation", FEATURE_CONDITIONS));
      const cards = renderToStaticMarkup(createElement(TierLadder, { conditions: c }));
      for (const tier of ["growth", "command"]) {
        const card = cards.slice(cards.indexOf(`data-tier="${tier}"`)).split("</li><li class=\"tier ")[0]!;
        expect(card).toContain(TIER_NOT_FOR_SALE);
      }
      const table = renderToStaticMarkup(createElement(PricingCompare, { conditions: c }));
      expect(table.split(TIER_NOT_FOR_SALE)).toHaveLength(3);
    },
  );

  it("says the approved profile line", () => {
    expect(listingProfileLine(true)).toBe(PROFILE_LINE);
    expect(listingProfileLine(false)).toBe(NO_WORK);
  });
});
