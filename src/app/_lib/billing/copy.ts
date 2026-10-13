import { tierById, type Tier, type TierId } from "@/lib/providers/billing";
import { realOwnerConditionsMet } from "@/app/_lib/photos/copy";
import { PRIVATE_LINK_ONLY } from "@/lib/render/html";

/**
 * Funnel copy for billing and checkout. Canonical source:
 * `docs/copy-funnel-spec.md` (growth, sprint 2026-09-21-e).
 *
 * `src/lib/providers/billing/tiers.ts` (integrations-engineer's) carries the
 * ladder's numbers, id and highlight flag, the one place a price may drift;
 * it carries no marketing copy, so the card summaries live here instead.
 */

// ------------------------------------------------ the priced-surface rule

/**
 * INV-28 ruling 2026-09-27 (sprint gg) items 7 and 9, docs/copy-funnel-spec.md
 * section 10.3. PS1: a card states as included only what a buyer of that tier
 * has the day he pays. PS2: anything planned is named in a separate element
 * beginning with this prefix, visibly secondary, never merged into the ship
 * line. PS3: a Coming line names features and nothing else (no number,
 * cadence, date or "soon") and comes off in the commit that drops the feature
 * or turns its blocker into a refusal.
 */
export const COMING_PREFIX = "Coming, not included yet:";

/**
 * Shared by the ladder line, the account page's private-link line (item 3)
 * and the preview banner (GG-P1), so the three surfaces agree word for word.
 * Single source: the renderer's export, re-exported here as `DISCLOSURE_GBP`
 * is, because the renderer cannot import app code.
 */
export { PRIVATE_LINK_ONLY };

/**
 * Section 10.3's ladder line, approved as two elements. Renders once, above
 * the cards, on every surface the ladder renders, and comes off in the commit
 * that makes a paid site public, which re-rules the domain lines with it.
 */
export const LADDER_LINE = {
  ship: `Every plan, today: your site stays at a private link. ${PRIVATE_LINK_ONLY}`,
  coming: `${COMING_PREFIX} your own domain, and your site public on it.`,
} as const;

/**
 * Foundation's photo sentence. Growth's condition, bound by the ruling
 * (L10-gg2): if billing goes live before U2 and U7 are met, it is cut, not
 * softened. `tierSummary` cuts it mechanically.
 */
export const FOUNDATION_PHOTO_SENTENCE = "We send you a link so you can add photos from your phone.";

export interface TierSummary {
  /** What a buyer of this tier has the day he pays (PS1). */
  readonly ship: string;
  /** Planned features, beginning `COMING_PREFIX` (PS2, PS3), or null. */
  readonly coming: string | null;
}

export interface TierFeature {
  readonly text: string;
  readonly planned?: boolean;
}

export interface TierLineup {
  readonly promise: string;
  readonly leadIn: string | null;
  readonly features: readonly TierFeature[];
}

/** Section 10.3's three cards, as approved (INV-28 ruling, sprint gg, item 7). */
export const TIER_SUMMARIES: Readonly<Record<TierId, TierSummary>> = {
  foundation: {
    ship: `A site written for your business from the facts you confirm. We host it. ${FOUNDATION_PHOTO_SENTENCE}`,
    coming: `${COMING_PREFIX} your Google Business Profile kept current and posted to, review requests to your customers, and a report of your calls and clicks.`,
  },
  growth: {
    ship: "Everything in Foundation.",
    coming: null,
  },
  command: {
    ship: "Everything in Growth.",
    coming: `${COMING_PREFIX} sites for more than one location.`,
  },
};

export const TIER_LINEUPS: Readonly<Record<TierId, TierLineup>> = {
  foundation: {
    promise: "A site written from your facts that sends you every request.",
    leadIn: null,
    features: [
      { text: "Preview of your finished site before you pay" },
      { text: "Written only from facts you confirm" },
      { text: "Up to 5 service pages and 3 town pages" },
      { text: "Your own domain, hosting and SSL" },
      { text: "Fast on phones, with a tap-to-call bar" },
      { text: "Quote request form with an email for each request" },
      { text: "Request list with CSV export" },
      { text: "Reviews, license, insurance, warranty and financing shown from your facts" },
      { text: "Pricing ranges and FAQ sections" },
      { text: "Photos from your phone, checked before they go up" },
      { text: "Search-ready schema and sitemap" },
      { text: "One change a quarter, done by us within 5 business days" },
      { text: "Month to month, no setup fee, the domain is yours" },
    ],
  },
  growth: {
    promise: "More jobs from the customers and searches you already have.",
    leadIn: "Everything in Foundation",
    features: [
      { text: "Up to 10 service pages and 8 town pages" },
      { text: "Before and after gallery from your real jobs" },
      { text: "Two changes a month within 3 business days" },
      { text: "A text to you for each new request", planned: true },
      { text: "An instant reply to each customer who asks for a quote" },
      { text: "Review request emails to your past customers" },
      { text: "Seasonal offer or coupon banner" },
      { text: "Google Business Profile kept current, once Google grants API access" },
    ],
  },
  command: {
    promise: "Every call caught and counted.",
    leadIn: "Everything in Growth",
    features: [
      { text: "Up to 15 service pages and 15 town pages" },
      { text: "Four changes a month within 2 business days" },
      { text: "Local tracking number with a log of every call" },
      { text: "A text back to callers you miss", planned: true },
      { text: "Two-way texting from your business number", planned: true },
      { text: "Drafted replies to your Google reviews" },
      { text: "Seasonal refresh of your pages each quarter" },
      { text: "Landing pages for your ad campaigns" },
      { text: "A quarterly call with your named contact" },
    ],
  },
};

/**
 * The card terms a surface renders for a tier. With live billing and the
 * owner photo link's delivery conditions (U2, U7) unmet, Foundation's photo
 * sentence is cut (L10-gg2). Test mode keeps it: no real buyer pays there.
 */
export function tierSummary(id: TierId, opts: { readonly billingLive: boolean }): TierSummary {
  const summary = TIER_SUMMARIES[id];
  if (id === "growth") {
    const growth = tierById("growth");
    return {
      ship: summary.ship,
      coming: `${COMING_PREFIX} Google Business Profile management. The price moves to $${growth.futurePriceUsd}/mo when it ships.`,
    };
  }
  if (id === "foundation" && opts.billingLive && !realOwnerConditionsMet()) {
    return { ...summary, ship: summary.ship.replace(` ${FOUNDATION_PHOTO_SENTENCE}`, "") };
  }
  return summary;
}

/**
 * PS5: "Our recommendation", or any mark singling out a tier, never sits on a
 * tier whose ship line is PS4's. The highlight flag in `tiers.ts` is a wish;
 * this decides whether any surface may act on it.
 */
export function mayRecommend(tier: Pick<Tier, "id" | "highlighted">): boolean {
  return tier.highlighted && tierById(tier.id).available;
}

/** Verbatim, section 4. */
export const CHECKOUT_BUTTON_LABEL = "Start My Site, Test Mode";

/** Verbatim, section 2: "Growth labeled 'Our recommendation' (attributed to
 * us, never dressed as a customer count)." Rendered only where `mayRecommend`
 * allows it (PS5), which today is no tier. */
export const GROWTH_RECOMMENDATION_LABEL = "Our recommendation";

/** Verbatim pattern, section 2: "Every button reads 'Choose {Tier}'." No
 * strikethroughs, no fake anchoring, anywhere near it. */
export function tierButtonLabel(tierName: string): string {
  return `Choose ${tierName}`;
}

/** Verbatim, section 4, above the fold. */
export const TEST_MODE_BANNER = "TEST MODE. No real card is charged. This confirms your plan and starts your site.";

/*
 * Section 4.1, live-mode checkout lines, approved verbatim (docs/03 INV-28,
 * "Ruling 2026-09-27 (sprint hh), the live billing lines"): banner A in body
 * colors, button A, and the back-without-paying line. Chosen by the checkout
 * session's own live flag; a session without one renders neither version
 * and cannot be submitted. Hosted Checkout only: embedded checkout, a trial
 * or a deferred first charge sends these back to growth.
 */

/** 4.1 banner A, in the test banner's place, in body colors. */
export const LIVE_CHECKOUT_BANNER = "Next, you enter your card on Stripe's checkout page. Nothing is charged until you confirm there.";

/** 4.1 button A. Title case, like Send My Link. */
export const LIVE_CHECKOUT_BUTTON_LABEL = "Continue to Payment";

/** 4.1, in the error slot, only when the provider read on the cancel return says the session is open or expired. */
export const CHECKOUT_LEFT_LINE = "You left the payment page. Nothing was charged.";

/** Verbatim, `DISCLOSURE_FEE` in docs/copy-funnel-spec.md. Filled only from
 * the subscription record, never hand typed per surface: `${price}` and
 * `{tier}` both come from `Tier`. */
export function disclosureFee(tier: Tier): string {
  return `CustomerReady fee: $${tier.priceUsd}/mo, ${tier.name} plan. Month to month. Cancel anytime.`;
}

/** Verbatim, `DISCLOSURE_GBP` in docs/copy-funnel-spec.md. Identical
 * everywhere money is shown. Single source: the renderer's export, so the
 * owner block and every money surface can never drift apart. */
export { DISCLOSURE_GBP } from "@/lib/render/html";
