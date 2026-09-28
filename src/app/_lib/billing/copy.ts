import type { Tier, TierId } from "@/lib/providers/billing";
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

/** PS4, verbatim: a tier whose ship line adds nothing to a cheaper tier's says so. */
export const NOTHING_MORE_YET = "Everything in Foundation. Nothing more is included yet.";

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

/** Section 10.3's three cards, as approved (INV-28 ruling, sprint gg, item 7). */
export const TIER_SUMMARIES: Readonly<Record<TierId, TierSummary>> = {
  foundation: {
    ship: `A site written for your business from the facts you confirm. We host it. ${FOUNDATION_PHOTO_SENTENCE}`,
    coming: `${COMING_PREFIX} your Google Business Profile kept current and posted to, review requests to your customers, and a report of your calls and clicks.`,
  },
  growth: {
    ship: NOTHING_MORE_YET,
    coming: `${COMING_PREFIX} new service pages, drafted replies to your Google reviews, your business listed the same way on other directories, and articles for your site.`,
  },
  command: {
    ship: NOTHING_MORE_YET,
    coming: `${COMING_PREFIX} sites for more than one location, and more articles.`,
  },
};

/**
 * The card terms a surface renders for a tier. With live billing and the
 * owner photo link's delivery conditions (U2, U7) unmet, Foundation's photo
 * sentence is cut (L10-gg2). Test mode keeps it: no real buyer pays there.
 */
export function tierSummary(id: TierId, opts: { readonly billingLive: boolean }): TierSummary {
  const summary = TIER_SUMMARIES[id];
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
  return tier.highlighted && TIER_SUMMARIES[tier.id].ship !== NOTHING_MORE_YET;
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
