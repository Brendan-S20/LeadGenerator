import type { Tier, TierId } from "@/lib/providers/billing";

/**
 * Funnel copy for billing and checkout. Canonical source:
 * `docs/copy-funnel-spec.md` (growth, sprint 2026-09-21-e).
 *
 * `src/lib/providers/billing/tiers.ts` (integrations-engineer's) carries the
 * ladder's numbers, id and highlight flag, the one place a price may drift;
 * it carries no marketing copy, so the card summaries live here instead.
 */

/** Serviceable. Business case 4.3's feature rows, condensed to one line each. Replace at growth's close pass. */
export const TIER_SUMMARIES: Record<TierId, string> = {
  foundation: "5 pages, hosted, SSL, custom domain. Google Business Profile setup and one post a week.",
  growth:
    "8 pages plus 2 new service pages a quarter. Photo program, drafted review replies, 60+ directories synced.",
  command: "Unlimited pages and landing pages, geo-grid rank tracking, weekly articles, up to 5 locations.",
};

/** Verbatim, section 4. */
export const CHECKOUT_BUTTON_LABEL = "Start My Site, Test Mode";

/** Verbatim, section 2: "Growth labeled 'Our recommendation' (attributed to
 * us, never dressed as a customer count)." */
export const GROWTH_RECOMMENDATION_LABEL = "Our recommendation";

/** Verbatim pattern, section 2: "Every button reads 'Choose {Tier}'." No
 * strikethroughs, no fake anchoring, anywhere near it. */
export function tierButtonLabel(tierName: string): string {
  return `Choose ${tierName}`;
}

/** Verbatim, section 4, above the fold. */
export const TEST_MODE_BANNER = "TEST MODE. No real card is charged. This confirms your plan and starts your site.";

/** Verbatim, `DISCLOSURE_FEE` in docs/copy-funnel-spec.md. Filled only from
 * the subscription record, never hand typed per surface: `${price}` and
 * `{tier}` both come from `Tier`. */
export function disclosureFee(tier: Tier): string {
  return `Northlight fee: $${tier.priceUsd}/mo, ${tier.name} plan. Month to month. Cancel anytime.`;
}

/** Verbatim, `DISCLOSURE_GBP` in docs/copy-funnel-spec.md. Identical
 * everywhere money is shown. */
export const DISCLOSURE_GBP =
  "A Google Business Profile is free to create and manage yourself. This fee is for the site, the writing, and the ongoing work, not for the profile itself.";
