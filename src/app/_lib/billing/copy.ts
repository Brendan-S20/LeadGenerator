import { pageCapsForTier, SHOP_ADDON_PLAN, shopAddonPriceLine, SOCIAL_POSTING_BY_TIER, tierById, type Tier, type TierId } from "@/lib/providers/billing";
import { planExtrasOf, type PlanExtras } from "@/app/_lib/billing/plan-extras";
import { COMMAND_SERVICE_ENABLED } from "@/app/_lib/command-service/flag";
import { FACT_CONFIRM_STEP_ENABLED } from "@/app/_lib/accounts/fact-confirm-flag";
import { realOwnerConditionsMet } from "@/app/_lib/photos/copy";
import { CONTACT_INBOX_LIVE, LEADS_REACH_OWNER, PHONE_EVERY_PAGE_CONFIRMED } from "@/app/control/_components/launch-flags";
import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { PRIVATE_LINK_ONLY, PURCHASE_INCLUDES_DOMAIN_FLOW } from "@/lib/render/html";
import { DEFAULT_CONTROL_DOMAIN } from "@/app/_lib/origin";
import { slotsFor } from "@/lib/photos/slots";
import type { PackId } from "@/lib/industry/packs";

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
 * the cards, on every surface the ladder renders.
 *
 * Issue #153: `ship` no longer says every site stays at a private link, since
 * PUBLISH_LIVE is on. It names each case with the home How it works facts,
 * word for word: the preview link before you pay, an outreach site on a
 * customerready.app address with the take-down promise (`STEP_BUILD`,
 * `STEP_LOOK`), and what changes after you pay (`STEP_AFTER.stays`). Terms
 * section 1 carries the same sentences.
 */
export const LADDER_LINE_PREVIEW = `Before you pay, your site's preview is at a private link. ${PRIVATE_LINK_ONLY}`;
export const LADDER_LINE_OUTREACH =
  "We may also publish your site on a customerready.app address, before anyone talks to you. The site says you have not reviewed it, and search engines are told not to list it. If you ask us to take it down, we aim to do that within 5 business days of confirming the request is from your business. If you ask us to remove one photo, we replace it with a plain placeholder right away while we look into it.";
export const LADDER_LINE_AFTER =
  "If we published your site before you paid, the note saying you have not reviewed it comes off. Nothing new goes public until you look it over and confirm.";
export const LADDER_LINE = {
  ship: `${LADDER_LINE_PREVIEW} ${LADDER_LINE_OUTREACH} ${LADDER_LINE_AFTER}`,
  coming: `${COMING_PREFIX} your own domain, and your site public on it.`,
} as const;

/**
 * Foundation's photo sentence. Growth's condition, bound by the ruling
 * (L10-gg2): if billing goes live before U2 and U7 are met, it is cut, not
 * softened. `tierSummary` cuts it mechanically, in every billing mode: the
 * lineup tags the photo item Coming soon while `photo_links` is unmet, and the
 * ship line never claims what the lineup tags (PS1).
 */
export const FOUNDATION_PHOTO_SENTENCE = "We send you a link so you can add photos from your phone.";

/**
 * Issue #66 (Brendan, 2026-11-16, via Helm): the before and after pair is back
 * on the Foundation card, so through "Everything in Foundation" it is on every
 * plan. The pricing FAQ must never list it as unbuilt or left out.
 *
 * Product GATE on PR #234 and the compliance check (PS1): only packs whose
 * photo slots ask for a before and after can fill a pair. Issue #307 (option 1,
 * Brendan, 2026-11-28): every pack now asks for one pair
 * (`src/lib/photos/slots.ts`), so the line names no trades. A buyer whose pack
 * is known and takes no pairs still does not see it (`packTakesPairs`, read by
 * `tierLineup` and `compareGroups`), which keeps the line honest if a pack is
 * ever added without a pair.
 */
export const FOUNDATION_PAIR_ITEM = "One before and after pair from your own job photos";

/** The comparison cell for Growth and Command: they get the owner gallery, not one pair (issue #66). */
export const GALLERY_PAIR_CELL = "Full before and after gallery";

/**
 * True when the pack's photo slots ask for a before and after, so a pair can be
 * filled. A pure read of `slotsFor`, so this module loads no database layer.
 */
export function packTakesPairs(pack: PackId): boolean {
  const kinds = new Set(slotsFor(pack).map((slot) => slot.kind));
  return kinds.has("job_before") && kinds.has("job_after");
}

/**
 * Whether an item that needs pairs shows for this buyer. `pack` is undefined
 * or null on the public page and for a buyer whose pack is not known: the line
 * shows, since every pack takes a pair (issue #307). A known pack shows it only when it
 * takes pairs.
 */
function pairsShownFor(pack: PackId | null | undefined): boolean {
  return pack === undefined || pack === null || packTakesPairs(pack);
}

export interface TierSummary {
  /** What a buyer of this tier has the day he pays (PS1). */
  readonly ship: string;
  /** Planned features, beginning `COMING_PREFIX` (PS2, PS3), or null. */
  readonly coming: string | null;
}

/**
 * The real condition a lineup item waits on (PS1, PS6). Each reads a code
 * constant, so the card turns complete in the commit that flips the flag,
 * with no copy edit:
 *   - `leads_reach_owner`: `LEADS_REACH_OWNER` in launch-flags.ts, lead
 *     capture live and a paid site public. That file rules that every line
 *     telling a buyer requests reach him renders only under it.
 *   - `domain_flow`: `PURCHASE_INCLUDES_DOMAIN_FLOW` in the renderer. Until it
 *     is on, a paid site stays at a private link.
 *   - `photo_links`: `realOwnerConditionsMet()` in photos/copy.ts, U2 and U7.
 *     Until both hold, the photo link mint refuses a real owner.
 *   - `fact_confirm`: `FACT_CONFIRM_STEP_ENABLED`, the owner's confirm step
 *     that gates checkout.
 *   - `phone_every_page`: `PHONE_EVERY_PAGE_CONFIRMED` in launch-flags.ts.
 *     The renderer draws the call bar only for a tenant with a phone, and
 *     nothing yet refuses a tenant without one.
 *   - `command_service`: `commandServiceOn()` in command-service/store.ts,
 *     `COMMAND_SERVICE_ENABLED` and `CONTACT_INBOX_LIVE` (issues #70, #129).
 *     The quarterly refresh, ad landing pages and the quarterly call are
 *     built; owners see them, and the emails send, only once both are on.
 *     Read from the two flags here because store.ts loads the database layer.
 */
export type FeatureCondition = "leads_reach_owner" | "domain_flow" | "photo_links" | "fact_confirm" | "phone_every_page" | "command_service" | GoogleCondition;
export type FeatureConditions = Readonly<Record<FeatureCondition, boolean>>;

/**
 * The Google lines' conditions (approved Dec 24, 2026). Each turns true only in
 * a reviewed commit, once that feature works on a real profile. They are code
 * constants and read no switch: turning Google on for a test publishes nothing.
 */
export type GoogleCondition = "gbp_profile_changes" | "gbp_site_reviews" | "gbp_reply_drafts";
export const GBP_PROFILE_CHANGES_PROVEN = false as boolean;
export const GBP_SITE_REVIEWS_PROVEN = false as boolean;
export const GBP_REPLY_DRAFTS_PROVEN = false as boolean;

const PROFILE_CHANGES_ITEM = "Phone, hours and website link on your Google Business Profile, updated when you approve";
const SITE_REVIEWS_ITEM = "Your Google reviews on your site (not for health practices)";
const REPLY_DRAFTS_ITEM = "Drafted replies to your Google reviews. You approve each one (not for health practices)";

/** Today's values. Tests pass their own to `tierLineup` and `compareGroups`. */
export const FEATURE_CONDITIONS: FeatureConditions = {
  leads_reach_owner: LEADS_REACH_OWNER,
  domain_flow: PURCHASE_INCLUDES_DOMAIN_FLOW,
  photo_links: realOwnerConditionsMet(),
  fact_confirm: FACT_CONFIRM_STEP_ENABLED,
  phone_every_page: PHONE_EVERY_PAGE_CONFIRMED,
  command_service: COMMAND_SERVICE_ENABLED && CONTACT_INBOX_LIVE,
  gbp_profile_changes: GBP_PROFILE_CHANGES_PROVEN,
  gbp_site_reviews: GBP_SITE_REVIEWS_PROVEN,
  gbp_reply_drafts: GBP_REPLY_DRAFTS_PROVEN,
};

/** The tag beside an item that is not included today. Same place, same visibly secondary style. */
export type FeatureTag = "planned" | "coming_soon";
export const FEATURE_TAG_LABELS: Readonly<Record<FeatureTag, string>> = {
  planned: "Planned",
  coming_soon: "Coming soon",
};

export interface TierFeature {
  readonly text: string;
  readonly planned?: boolean;
  /** Shown on the card; every item shows in the comparison table. */
  readonly key?: boolean;
  /** Included only while this condition holds; tagged Coming soon otherwise. */
  readonly liveWhen?: FeatureCondition;
  /** Left out altogether, not tagged, while this condition is unmet. */
  readonly onlyWhen?: FeatureCondition;
  /**
   * Not built, and no switch exists that would make it true: tagged Coming
   * soon whatever the conditions. Comes off in the commit that ships it,
   * which gives the item a `liveWhen` if it ships behind a flag.
   */
  readonly notBuilt?: boolean;
  /** Only for a pack whose photo slots ask for a before and after; left out for a known pack that does not. */
  readonly needsPairs?: boolean;
}

export interface TierLineup {
  /** The promise once `promiseUntil`'s condition holds (or always, without one). */
  readonly promise: string;
  /** While `liveWhen` is unmet, `text` renders in the promise's place (PS1). */
  readonly promiseUntil?: { readonly liveWhen: FeatureCondition; readonly text: string };
  readonly leadIn: string | null;
  readonly features: readonly TierFeature[];
}

/** A lineup item as a surface renders it: its tag, or null when included today. */
export interface LineupItem {
  readonly text: string;
  readonly key: boolean;
  readonly tag: FeatureTag | null;
}

export interface ResolvedLineup {
  readonly promise: string;
  readonly leadIn: string | null;
  readonly features: readonly LineupItem[];
}

function pageCapFeature(tier: TierId): string {
  const caps = pageCapsForTier(tier);
  // Town pages are not verifiably live (no town page in any sitemap), so the plans do not list them
  // until they ship (#487; restore with the verified launch).
  return `Up to ${caps.servicePages} service pages`;
}

function pageCapCell(tier: TierId, kind: "servicePages"): string {
  return `Up to ${pageCapsForTier(tier)[kind]}`;
}

/** Section 10.3's three cards, as approved (INV-28 ruling, sprint gg, item 7). */
export const TIER_SUMMARIES: Readonly<Record<TierId, TierSummary>> = {
  foundation: {
    ship: `A site written for your business from the facts you confirm. We host it. ${FOUNDATION_PHOTO_SENTENCE}`,
    // Issue #53: Foundation is the only plan for sale, so its card lists no upcoming items. Brendan confirms on the PR.
    coming: null,
  },
  // Issue #129: Growth and Command are for sale, so their cards name only what a buyer has today.
  // Profile management and multi-location sites moved to the pricing FAQ.
  growth: {
    ship: "Everything in Foundation.",
    coming: null,
  },
  command: {
    ship: "Everything in Growth.",
    coming: null,
  },
};

export const TIER_LINEUPS: Readonly<Record<TierId, TierLineup>> = {
  foundation: {
    // Issue #53: launch is call-only, so "sends you every request" cannot become true. The fallback is the promise.
    promise: "A site written from the facts you confirm, hosted by us.",
    leadIn: null,
    features: [
      // Issue #139: shipped. A plan is chosen only on /account for a claimed site, reached from its preview
      // link, and checkout waits on the owner confirming its facts. "Finished" came off: the public render
      // the owner reviews before publishing opens only after purchase (ADR-0034 decision 3).
      { text: "See your site before you pay", key: true },
      { text: "Written only from facts you confirm", key: true, liveWhen: "fact_confirm" },
      { text: pageCapFeature("foundation"), key: true },
      // Issue #53 (Brendan, 2026-10-18): own domain, tap-to-call bar, quote form, request list, photos and
      // schema with sitemap are not built, so they are off Foundation rather than tagged Coming soon.
      // Keyed so the card keeps five key items once the unbuilt ones came off.
      { text: "Hosting and SSL", key: true },
      { text: "Reviews, license, insurance, warranty and financing shown from your facts" },
      { text: "Pricing ranges and FAQ sections" },
      // Issue #66 (Brendan, 2026-11-16): back on the card. The operator's promote places one owner pair, but
      // only packs whose photo slots ask for a before and after can fill it. Issue #307: every pack asks for one
      // (slots.ts), so the line names no trades; a known pack without pairs would still drop it (Product GATE on PR #234, PS1).
      // It rides `photo_links`, since a real owner's photos arrive only through the photo link.
      { text: FOUNDATION_PAIR_ITEM, key: true, liveWhen: "photo_links", needsPairs: true },
      { text: "One change a quarter, done by us within 5 business days", key: true },
      // The domain clause left with the private link: there is no domain to own until `domain_flow`.
      { text: "Month to month, no setup fee" },
    ],
  },
  growth: {
    // Issue #26: the promise states what the plan holds, not a result (Terms section 4).
    promise: "More pages and more changes each month.",
    leadIn: "Everything in Foundation, plus",
    features: [
      // Issue #129: Growth is for sale, so the card lists only what is included today. Request texts, instant quote replies, review request emails (#65),
      // the offer banner and Google Business Profile work came off the card and the table until each ships.
      // Issue #66: the gallery is built and `photo_links` holds; its pair reaches Growth through "Everything in Foundation".
      { text: pageCapFeature("growth"), key: true },
      { text: "Two changes a month within 3 business days", key: true },
      { text: PROFILE_CHANGES_ITEM, key: true, onlyWhen: "gbp_profile_changes" },
      { text: SITE_REVIEWS_ITEM, key: true, onlyWhen: "gbp_site_reviews" },
    ],
  },
  command: {
    // Issue #26: call tracking is Coming soon, so the promise does not describe it.
    promise: "Our largest plan.",
    leadIn: "Everything in Growth, plus",
    features: [
      // Issue #129: Command is for sale, so the card lists only what is included today. Call tracking (#11),
      // missed-call and two-way texting (#12) and drafted review replies came off the card and the table until each ships.
      // The quarterly refresh, ad landing pages and quarterly call (#70) came off too: owners get them only once
      // `command_service` holds, which waits on CONTACT_INBOX_LIVE. Each returns with `liveWhen: "command_service"`
      // in the commit that flips that flag.
      { text: pageCapFeature("command"), key: true },
      { text: "Four changes a month within 2 business days", key: true },
      { text: REPLY_DRAFTS_ITEM, key: true, onlyWhen: "gbp_reply_drafts" },
    ],
  },
};

/**
 * The lineup a surface renders for a tier (PS1, PS6). An item whose condition
 * is unmet is tagged Coming soon, and the promise falls back to `promiseUntil`
 * while its condition is unmet. Planned stays Planned whatever the conditions,
 * and a `notBuilt` item stays Coming soon whatever the conditions.
 */
export function tierLineup(
  id: TierId,
  conditions: FeatureConditions = FEATURE_CONDITIONS,
  extras: PlanExtras = planExtrasOf(),
  pack?: PackId | null,
): ResolvedLineup {
  const lineup = TIER_LINEUPS[id];
  const until = lineup.promiseUntil;
  const pairs = pairsShownFor(pack);
  const features = lineup.features.filter((feature) => (pairs || feature.needsPairs !== true) && offered(feature, conditions)).map((feature): LineupItem => ({
    text: feature.text,
    key: feature.key === true,
    tag: feature.planned ? "planned" : waiting(feature, conditions) ? "coming_soon" : null,
  }));
  return {
    promise: until && !conditions[until.liveWhen] ? until.text : lineup.promise,
    leadIn: lineup.leadIn,
    features: [...features, ...extraLineupItems(id, extras)],
  };
}

// ------------------------------------------------ the store add-on and social posting (issue #181)

/**
 * Issue #181, dark: every line below renders only while its flag is on
 * (`plan-extras.ts`). Prices read `SHOP_ADDON_PLAN` and `shopAddonPriceLine`,
 * so the add-on says "$79 a month" everywhere it appears. Brendan's
 * decisions on #173: the store is an add-on on any plan with no sales cut, at
 * $79 a month, on the business's own Standard Stripe account; each business
 * chooses approve-first or auto-post, and starts on approve-first. Which
 * plans include social posting is `SOCIAL_POSTING_BY_TIER`, pending his
 * sign-off.
 */
export const PLAN_EXTRAS_COPY = {
  socialFeature: "Posts to Google, Facebook and Instagram. You approve each one, or turn on auto-post.",
  socialRow: "Posts to Google, Facebook and Instagram",
  socialApprovalRow: "Approve each post, or post automatically",
  shopRow: "Store add-on, no cut of your sales",
  shopNote: `Add a store to any plan for ${shopAddonPriceLine()}. We take no cut of your sales. Stripe bills its processing fees, and Stripe Tax if you turn it on, to your own Stripe account.`,
  shopCheckbox: `Add the store for ${shopAddonPriceLine()}`,
  shopFaq: {
    q: "What does the store add-on cost?",
    a: `${shopAddonPriceLine()} on any plan, billed with your plan. We take no cut of your sales. Payments go to your own Stripe account, and Stripe bills you its processing fees, plus Stripe Tax if you turn it on.`,
  },
  socialFaq: {
    q: "Do you post to my pages without asking?",
    a: "Not unless you choose to. Every business starts on approving each post before it goes out. You can switch to posting automatically, and back, at any time in your account.",
  },
} as const;

/** The card items a flag adds to a tier: the posting line on the plans that include it, keyed so the landing card shows it. */
function extraLineupItems(id: TierId, extras: PlanExtras): readonly LineupItem[] {
  if (!extras.social || !SOCIAL_POSTING_BY_TIER[id]) return [];
  // A plan whose lead-in already says "Everything in <a plan with posting>" does not repeat it.
  const inherited = id === "command" && SOCIAL_POSTING_BY_TIER.growth;
  return inherited ? [] : [{ text: PLAN_EXTRAS_COPY.socialFeature, key: true, tag: null }];
}

/** The compare group a flag adds, or none with both flags off. */
function extraCompareGroup(extras: PlanExtras): CompareGroup | null {
  const rows: CompareRow[] = [];
  if (extras.social) {
    rows.push({ label: PLAN_EXTRAS_COPY.socialRow, cells: { ...SOCIAL_POSTING_BY_TIER } });
    rows.push({ label: PLAN_EXTRAS_COPY.socialApprovalRow, cells: { ...SOCIAL_POSTING_BY_TIER } });
  }
  if (extras.shop) {
    const price = shopAddonPriceLine();
    rows.push({ label: PLAN_EXTRAS_COPY.shopRow, cells: { foundation: price, growth: price, command: price } });
  }
  if (rows.length === 0) return null;
  const title = extras.shop && extras.social ? "Store and social posting" : extras.social ? "Social posting" : "Store";
  return { title, rows };
}

/** The pricing questions a flag adds. */
function extraFaq(extras: PlanExtras): readonly { readonly q: string; readonly a: string }[] {
  return [...(extras.shop ? [PLAN_EXTRAS_COPY.shopFaq] : []), ...(extras.social ? [PLAN_EXTRAS_COPY.socialFaq] : [])];
}

/** The note under the cards while SHOP_ENABLED is on, or null. */
export function shopAddonNote(extras: PlanExtras = planExtrasOf()): string | null {
  return extras.shop && SHOP_ADDON_PLAN.onAnyTier ? PLAN_EXTRAS_COPY.shopNote : null;
}

function offered(item: { readonly onlyWhen?: FeatureCondition }, conditions: FeatureConditions): boolean {
  return item.onlyWhen === undefined || conditions[item.onlyWhen];
}

function waiting(item: { readonly liveWhen?: FeatureCondition; readonly notBuilt?: boolean }, conditions: FeatureConditions): boolean {
  return item.notBuilt === true || (item.liveWhen !== undefined && !conditions[item.liveWhen]);
}

/**
 * The card terms a surface renders for a tier. While the owner photo link's
 * delivery conditions (U2, U7) are unmet, Foundation's photo sentence is cut
 * (L10-gg2), in test mode too: the lineup tags the photo item Coming soon, and
 * the ship line never states as included what the lineup tags (PS1).
 */
export function tierSummary(id: TierId, conditions: FeatureConditions = FEATURE_CONDITIONS): TierSummary {
  const summary = TIER_SUMMARIES[id];
  if (id === "foundation" && !conditions.photo_links) {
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
  return RECOMMENDATION_APPROVED && tier.highlighted && tierById(tier.id).available;
}

/**
 * Issue #129 opened Growth for sale with a rescoped card. Whether that card
 * still earns "Our recommendation" is Brendan's call, not a side effect of
 * `available`, so the badge stays off until he approves it on the rescoped card.
 */
export const RECOMMENDATION_APPROVED = false as boolean;

/** A Stripe test session's button (Keeper's copy QA on PR #28): it opens Stripe's test checkout page, so it starts nothing. */
export const CHECKOUT_BUTTON_LABEL = "Continue to Payment, Test Mode";

/** The fake's button (files mode, local runs only): it confirms a test plan on our own page, and no Stripe page follows. */
export const FAKE_CHECKOUT_BUTTON_LABEL = "Confirm Plan, Test Mode";

/**
 * Above the checkout button in every mode (Keeper's copy QA on PR #28, item
 * 4). Issue #52 (Brendan, 2026-10-18): the owner's cancel runs to the end of
 * the paid period, and Terms section 8 refunds no part of a paid month.
 */
export const CANCEL_TERMS_LINE =
  "Cancel anytime from your account. Your plan and your site run to the end of the month you paid for. We do not refund any part of a month you already paid for.";

/**
 * Issue #55: directly above the pay button whenever there is one, so the
 * buyer is told before paying that paying is agreeing. Both links are the
 * product domain's own pages, so the words match what Stripe's required box
 * points to once `STRIPE_TERMS_URL_SET` is on.
 */
export const CHECKOUT_TERMS_CONSENT = {
  before: "By paying you agree to our ",
  terms: "Terms",
  between: " and ",
  privacy: "Privacy notice",
  after: ".",
  termsHref: `https://${DEFAULT_CONTROL_DOMAIN}/terms`,
  privacyHref: `https://${DEFAULT_CONTROL_DOMAIN}/privacy`,
} as const;

/** The consent line as one sentence, for tests and any plain-text surface. */
export function checkoutTermsConsentText(): string {
  const c = CHECKOUT_TERMS_CONSENT;
  return `${c.before}${c.terms}${c.between}${c.privacy}${c.after}`;
}

/** Verbatim, section 2: "Growth labeled 'Our recommendation' (attributed to
 * us, never dressed as a customer count)." Rendered only where `mayRecommend`
 * allows it (PS5), which today is no tier. */
export const GROWTH_RECOMMENDATION_LABEL = "Our recommendation";

/** Verbatim pattern, section 2: "Every button reads 'Choose {Tier}'." No
 * strikethroughs, no fake anchoring, anywhere near it. */
export function tierButtonLabel(tierName: string): string {
  return `Choose ${tierName}`;
}

/**
 * Issue #26: the landing card's button only scrolls to the waitlist form, so it says that.
 * Issue #53: once `START_FORM_LIVE` is on it opens /start, so it says that instead.
 */
export const WAITLIST_BUTTON_WAITLIST = "Join the waitlist";
export const WAITLIST_BUTTON_START = "Get your site started";
/** Issue #476: under each plan card's button while it opens /start. */
export const START_BUTTON_NOTE = "Sending the form is free. You pay only if you want the site.";
export const WAITLIST_BUTTON_LABEL = START_FORM_LIVE ? WAITLIST_BUTTON_START : WAITLIST_BUTTON_WAITLIST;
/**
 * Issue #131, Path A: with live billing on, the open pill reads "For sale now",
 * so the anchor beside it may not say waitlist. It still lands on the
 * `#get-started` request form until /start opens, so it asks for a request.
 */
export const WAITLIST_BUTTON_SALE = "Request your site";

/**
 * The anonymous anchor's label, read from the same two inputs as
 * `openStatusLabel`, so the pill and the button cannot disagree: the start
 * form once it is live, the request form while billing is live, and the
 * waitlist otherwise.
 */
export function anchorButtonLabel(billingLive: boolean, startFormLive: boolean = START_FORM_LIVE): string {
  if (startFormLive) return WAITLIST_BUTTON_START;
  return billingLive ? WAITLIST_BUTTON_SALE : WAITLIST_BUTTON_WAITLIST;
}

/** Above the fold, for a Stripe test session (Keeper's copy QA on PR #28). */
export const TEST_MODE_BANNER = "TEST MODE. Next is a test checkout page run by the company that takes card payments. Use a test card. No real card is charged.";

/** Above the fold, for the fake's session: no Stripe page follows, and no card is asked for. */
export const FAKE_TEST_MODE_BANNER = "TEST MODE. No card is asked for and no real card is charged. This confirms a test plan.";

/*
 * Section 4.1, live-mode checkout lines, approved verbatim (docs/03 INV-28,
 * "Ruling 2026-09-27 (sprint hh), the live billing lines"): banner A in body
 * colors, button A, and the back-without-paying line. Chosen by the checkout
 * session's own live flag; a session without one renders neither version
 * and cannot be submitted. Hosted Checkout only: embedded checkout, a trial
 * or a deferred first charge sends these back to growth.
 */

/** 4.1 banner A, in the test banner's place, in body colors. */
export const LIVE_CHECKOUT_BANNER = "Next, you enter your card on a checkout page run by the company that takes card payments. Nothing is charged until you confirm there.";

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

// ------------------------------------------------ the landing pricing band

/** A comparison cell: included, not included, a value, Planned, or Coming soon. */
export type CompareCell = true | false | "planned" | "coming_soon" | string;

export interface CompareRow {
  readonly label: string;
  readonly cells: Readonly<Record<TierId, CompareCell>>;
  /** As `TierFeature.liveWhen`: while unmet, every included cell renders Coming soon. */
  readonly liveWhen?: FeatureCondition;
  /** As `TierFeature.notBuilt`: every included cell renders Coming soon. */
  readonly notBuilt?: boolean;
  /** As `TierFeature.needsPairs`: the row is left out for a known pack that takes no pairs. */
  readonly needsPairs?: boolean;
  /** As `TierFeature.onlyWhen`: the row is left out while unmet. */
  readonly onlyWhen?: FeatureCondition;
}

/** A trust row item. One with `liveWhen` is left out, not tagged, while its condition is unmet. */
export interface TrustItem {
  readonly text: string;
  readonly liveWhen?: FeatureCondition;
}

export interface CompareGroup {
  readonly title: string;
  readonly rows: readonly CompareRow[];
}

const all = { foundation: true, growth: true, command: true } as const;

/**
 * The landing band's copy around the cards (docs/03 section 12.7, K3-P2 to
 * K3-P5). Every comparison row restates a TIER_LINEUPS item; nothing here is
 * a new claim. Planned items stay Planned. A row carries its item's
 * `liveWhen`, and surfaces read rows through `compareGroups`, so the table
 * never marks included what the card tags Coming soon (PS6).
 */
const STILL_BUILDING_QUESTION = "What are you still building?";

/** The unbuilt list, less each Google item once it works. */
function stillBuildingAnswer(conditions: FeatureConditions): string {
  const items = [
    ...(conditions.gbp_profile_changes ? [] : ["Google Business Profile updates"]),
    "review request emails",
    "an instant reply to quote requests",
    "a seasonal offer banner",
    "texts for new requests",
    "call tracking",
    "a text back to missed callers",
    "two-way texting",
    ...(conditions.gbp_reply_drafts ? [] : ["drafted review replies"]),
  ];
  const list = `${items.join(", ")} and sites for more than one location`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}. None of these is included in any plan today. We add an item to a plan only once it works.`;
}

export const PRICING_PAGE = {
  compareHeading: "Compare every feature",
  compareFirstColumn: "Feature",
  // The pill matches the button beside it: the landing's anchor goes to the waitlist form; a real Choose button (/account) posts to checkout.
  statusOpen: "Waitlist open",
  // Issue #62: a plan sold in Stripe test mode only, on /account, while it is not for sale live.
  statusTestOnly: "Test mode",
  // Issue #53: the open plan's pill once live billing is on. Chosen by `openStatusLabel`.
  statusForSaleNow: "For sale now",
  // Issue #75: the open plan's pill while the start form is live and billing is not. Chosen by `openStatusLabel`.
  statusTakingRequests: "Taking requests",
  statusForSale: "Open",
  included: "Included",
  notIncluded: "Not included",
  // "Your domain is yours" cannot be true while a paid site has no domain, so it renders only under `domain_flow`.
  trust: [{ text: "Month to month" }, { text: "No setup fee" }, { text: "Your domain is yours", liveWhen: "domain_flow" }] as readonly TrustItem[],
  faqHeading: "Pricing questions",
  faq: [
    {
      q: "What does Coming soon mean?",
      a: "An item tagged Coming soon is not included in your plan today. We add it only once it works.",
    },
    {
      // Issue #72: the quarterly refresh, ad landing pages and quarterly call (#70) reach Command owners now that
      // COMMAND_SERVICE_ENABLED and CONTACT_INBOX_LIVE are both on (#134), so they are no longer listed as unbuilt.
      // Whether they return to the Command card is Brendan's call (the #129 test keeps them off it).
      // Issue #66: the before and after gallery is built (Growth and Command, drawn at serve), so it is no longer listed.
      // Issue #66 (Brendan, 2026-11-16): one pair is on every plan (FOUNDATION_PAIR_ITEM), so no answer may call it unbuilt.
      q: STILL_BUILDING_QUESTION,
      a: stillBuildingAnswer(FEATURE_CONDITIONS),
    },
    {
      q: "Do I see the site before I pay?",
      // Issue #139: true today. Checkout needs a site already built and its facts confirmed.
      a: "Yes. We build your site first. You look at it and check its facts before you choose a plan.",
    },
    {
      q: "Is there a setup fee or a contract?",
      a: "No setup fee and no contract. Plans are month to month.",
    },
  ],
  groups: [
    {
      title: "Your site",
      rows: [
        {
          label: "Service pages",
          cells: { foundation: pageCapCell("foundation", "servicePages"), growth: pageCapCell("growth", "servicePages"), command: pageCapCell("command", "servicePages") },
        },
        // Town pages row removed until town pages are verifiably live (see pageCapFeature).
        { label: "See your site before you pay", cells: all },
        { label: "Written only from facts you confirm", cells: all, liveWhen: "fact_confirm" },
        // Issue #53: the five unbuilt Foundation items came off with their card lines. Each row was `cells: all`.
        { label: "Hosting and SSL", cells: all },
        { label: "Reviews, license, insurance, warranty and financing shown from your facts", cells: all },
        { label: "Pricing ranges and FAQ sections", cells: all },
        // Issue #66 (Brendan, 2026-11-16): the pair is back on every plan, so its row restates the Foundation line.
        // Growth and Command get the owner gallery, not one pair, so their cells say so (Product GATE on PR #234).
        {
          label: FOUNDATION_PAIR_ITEM,
          cells: { foundation: true, growth: GALLERY_PAIR_CELL, command: GALLERY_PAIR_CELL },
          liveWhen: "photo_links",
          needsPairs: true,
        },
        // Issue #129: the offer banner came off with its card line.
        // Issue #129: the two #70 rows came off with their card lines until `command_service` holds.
        { label: PROFILE_CHANGES_ITEM, cells: { foundation: false, growth: true, command: true }, onlyWhen: "gbp_profile_changes" },
        { label: SITE_REVIEWS_ITEM, cells: { foundation: false, growth: true, command: true }, onlyWhen: "gbp_site_reviews" },
        { label: REPLY_DRAFTS_ITEM, cells: { foundation: false, growth: false, command: true }, onlyWhen: "gbp_reply_drafts" },
      ],
    },
    // Issue #129: "Requests and calls" and "Reviews and Google" held only unbuilt or planned rows, so both groups came off.
    {
      title: "Changes and support",
      rows: [
        // Issue #63: the counts and turnaround match CHANGE_REQUEST_ALLOWANCE (allowance.ts); allowance.test.ts holds them together.
        { label: "Changes done by us", cells: { foundation: "1 a quarter", growth: "2 a month", command: "4 a month" } },
        { label: "Turnaround", cells: { foundation: "5 business days", growth: "3 business days", command: "2 business days" } },
      ],
    },
    {
      title: "Billing",
      rows: [{ label: "Month to month, no setup fee", cells: all }],
    },
  ] as readonly CompareGroup[],
} as const;

/**
 * The comparison groups a surface renders: a row whose condition is unmet, or
 * that is not built, shows Coming soon in every cell that would say included.
 */
export function compareGroups(
  conditions: FeatureConditions = FEATURE_CONDITIONS,
  extras: PlanExtras = planExtrasOf(),
  pack?: PackId | null,
): readonly CompareGroup[] {
  const extra = extraCompareGroup(extras);
  const pairs = pairsShownFor(pack);
  // Issue #181: the store and social group sits above Billing, the last group; with both flags off it is absent.
  const groups = extra === null ? PRICING_PAGE.groups : [...PRICING_PAGE.groups.slice(0, -1), extra, ...PRICING_PAGE.groups.slice(-1)];
  return groups.map((group) => ({
    title: group.title,
    rows: group.rows.filter((row) => (pairs || row.needsPairs !== true) && offered(row, conditions)).map((row): CompareRow => {
      if (!waiting(row, conditions)) return row;
      const cells: Record<TierId, CompareCell> = { ...row.cells };
      // A waiting row's value cells wait too (issue #66: the gallery cell rides `photo_links` with the pair).
      for (const id of Object.keys(cells) as TierId[]) if (cells[id] !== false && cells[id] !== "planned") cells[id] = "coming_soon";
      return { ...row, cells };
    }),
  }));
}

/**
 * The pricing questions a surface renders. A "What does <tag> mean?" question
 * renders only while some card or table cell on the page shows that tag
 * (issue #72: no orphan Coming soon question over three plans that are all
 * for sale). The answers are unchanged, so a tag that returns when a switch
 * turns off (fact_confirm) is still explained.
 */
export function pricingFaq(
  conditions: FeatureConditions = FEATURE_CONDITIONS,
  extras: PlanExtras = planExtrasOf(),
  pack?: PackId | null,
): readonly { readonly q: string; readonly a: string }[] {
  const shown = new Set<FeatureTag>();
  for (const id of Object.keys(TIER_LINEUPS) as TierId[]) for (const f of tierLineup(id, conditions, extras, pack).features) if (f.tag) shown.add(f.tag);
  for (const row of compareGroups(conditions, extras, pack).flatMap((g) => g.rows)) {
    for (const cell of Object.values(row.cells)) if (cell === "planned" || cell === "coming_soon") shown.add(cell);
  }
  const tagQuestion = new Map((Object.keys(FEATURE_TAG_LABELS) as FeatureTag[]).map((tag) => [`What does ${FEATURE_TAG_LABELS[tag]} mean?`, tag]));
  const base = PRICING_PAGE.faq.filter((item) => {
    const tag = tagQuestion.get(item.q);
    return tag === undefined || shown.has(tag);
  });
  const current = base.map((item) => (item.q === STILL_BUILDING_QUESTION ? { q: item.q, a: stillBuildingAnswer(conditions) } : item));
  return [...current, ...extraFaq(extras)];
}

/**
 * The open plan's status pill beside the landing's anchor button and over the
 * comparison table: "For sale now" only while live billing is on (issue #53).
 * Otherwise "Taking requests" once `START_FORM_LIVE` is on, so the pill never
 * says waitlist beside "Get your site started" (issue #75), and the shipped
 * "Waitlist open" while it is off.
 */
export function openStatusLabel(billingLive: boolean, startFormLive: boolean = START_FORM_LIVE): string {
  if (billingLive) return PRICING_PAGE.statusForSaleNow;
  return startFormLive ? PRICING_PAGE.statusTakingRequests : PRICING_PAGE.statusOpen;
}

/** The trust row a surface renders: an item whose condition is unmet is left out. */
export function trustItems(conditions: FeatureConditions = FEATURE_CONDITIONS): readonly string[] {
  return PRICING_PAGE.trust.filter((item) => !item.liveWhen || conditions[item.liveWhen]).map((item) => item.text);
}

/** Every visible string PRICING_PAGE can render, for the approved-copy test. */
export function pricingPageLines(): string[] {
  const out: string[] = [
    PRICING_PAGE.compareHeading,
    PRICING_PAGE.compareFirstColumn,
    PRICING_PAGE.statusOpen,
    PRICING_PAGE.statusForSaleNow,
    PRICING_PAGE.statusTakingRequests,
    PRICING_PAGE.statusForSale,
    PRICING_PAGE.included,
    PRICING_PAGE.notIncluded,
    ...PRICING_PAGE.trust.map((item) => item.text),
    PRICING_PAGE.faqHeading,
  ];
  for (const item of PRICING_PAGE.faq) out.push(item.q, item.a);
  for (const group of PRICING_PAGE.groups) {
    out.push(group.title);
    for (const row of group.rows) {
      out.push(row.label);
      for (const cell of Object.values(row.cells)) if (typeof cell === "string" && cell !== "planned" && cell !== "coming_soon") out.push(cell);
    }
  }
  return [...new Set(out)];
}
