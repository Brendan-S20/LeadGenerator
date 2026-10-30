import { pageCapsForTier, tierById, type Tier, type TierId } from "@/lib/providers/billing";
import { COMMAND_SERVICE_ENABLED } from "@/app/_lib/command-service/flag";
import { FACT_CONFIRM_STEP_ENABLED } from "@/app/_lib/accounts/fact-confirm-flag";
import { realOwnerConditionsMet } from "@/app/_lib/photos/copy";
import { LEADS_REACH_OWNER, PHONE_EVERY_PAGE_CONFIRMED } from "@/app/control/_components/launch-flags";
import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { PRIVATE_LINK_ONLY, PURCHASE_INCLUDES_DOMAIN_FLOW } from "@/lib/render/html";
import { DEFAULT_CONTROL_DOMAIN } from "@/app/_lib/origin";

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
 * softened. `tierSummary` cuts it mechanically, in every billing mode: the
 * lineup tags the photo item Coming soon while `photo_links` is unmet, and the
 * ship line never claims what the lineup tags (PS1).
 */
export const FOUNDATION_PHOTO_SENTENCE = "We send you a link so you can add photos from your phone.";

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
 *   - `command_service`: `COMMAND_SERVICE_ENABLED` (issue #70). The quarterly
 *     refresh, ad landing pages and the quarterly call are built; owners see
 *     them, and the emails send, only once it is on.
 */
export type FeatureCondition = "leads_reach_owner" | "domain_flow" | "photo_links" | "fact_confirm" | "phone_every_page" | "command_service";
export type FeatureConditions = Readonly<Record<FeatureCondition, boolean>>;

/** Today's values. Tests pass their own to `tierLineup` and `compareGroups`. */
export const FEATURE_CONDITIONS: FeatureConditions = {
  leads_reach_owner: LEADS_REACH_OWNER,
  domain_flow: PURCHASE_INCLUDES_DOMAIN_FLOW,
  photo_links: realOwnerConditionsMet(),
  fact_confirm: FACT_CONFIRM_STEP_ENABLED,
  phone_every_page: PHONE_EVERY_PAGE_CONFIRMED,
  command_service: COMMAND_SERVICE_ENABLED,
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
  /**
   * Not built, and no switch exists that would make it true: tagged Coming
   * soon whatever the conditions. Comes off in the commit that ships it,
   * which gives the item a `liveWhen` if it ships behind a flag.
   */
  readonly notBuilt?: boolean;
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
  return `Up to ${caps.servicePages} service pages and ${caps.townPages} town pages`;
}

function pageCapCell(tier: TierId, kind: "servicePages" | "townPages"): string {
  return `Up to ${pageCapsForTier(tier)[kind]}`;
}

/** Section 10.3's three cards, as approved (INV-28 ruling, sprint gg, item 7). */
export const TIER_SUMMARIES: Readonly<Record<TierId, TierSummary>> = {
  foundation: {
    ship: `A site written for your business from the facts you confirm. We host it. ${FOUNDATION_PHOTO_SENTENCE}`,
    // Issue #53: Foundation is the only plan for sale, so its card lists no upcoming items. Brendan confirms on the PR.
    coming: null,
  },
  growth: {
    ship: "Everything in Foundation.",
    coming: `${COMING_PREFIX} Google Business Profile management.`,
  },
  command: {
    ship: "Everything in Growth.",
    coming: `${COMING_PREFIX} sites for more than one location.`,
  },
};

export const TIER_LINEUPS: Readonly<Record<TierId, TierLineup>> = {
  foundation: {
    // Issue #53: launch is call-only, so "sends you every request" cannot become true. The fallback is the promise.
    promise: "A site written from the facts you confirm, hosted by us.",
    leadIn: null,
    features: [
      // Issue #26: the waitlist form builds nothing, so no visitor sees a preview before paying yet.
      { text: "Preview of your finished site before you pay", key: true, notBuilt: true },
      { text: "Written only from facts you confirm", key: true, liveWhen: "fact_confirm" },
      { text: pageCapFeature("foundation"), key: true },
      // Issue #53 (Brendan, 2026-10-18): own domain, tap-to-call bar, quote form, request list, photos and
      // schema with sitemap are not built, so they are off Foundation rather than tagged Coming soon.
      // Keyed so the card keeps five key items once the unbuilt ones came off.
      { text: "Hosting and SSL", key: true },
      { text: "Reviews, license, insurance, warranty and financing shown from your facts" },
      { text: "Pricing ranges and FAQ sections" },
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
      { text: pageCapFeature("growth"), key: true },
      // Issue #26: Growth is not for sale, so each item past the page cap reads Coming soon.
      // Issue #66: the gallery is built (pairs in /account, drawn as the site is served). It reaches a real
      // owner only once the photo link may be minted for one (U2, U7, #58), so it waits on `photo_links`.
      { text: "Before and after gallery from your real jobs", key: true, liveWhen: "photo_links" },
      { text: "Two changes a month within 3 business days", key: true },
      { text: "A text to you for each new request", key: true, planned: true },
      // Issue #26: lead capture, review requests and profile work are not built, so each reads Coming soon.
      { text: "An instant reply to each customer who asks for a quote", key: true, notBuilt: true },
      // Issue #65: built behind REVIEW_REQUESTS_ENABLED (false) with no live outbound sender yet, so it stays Coming soon.
      { text: "Review request emails to your past customers", key: true, notBuilt: true },
      { text: "Seasonal offer or coupon banner", notBuilt: true },
      { text: "Google Business Profile kept current, once Google grants API access", notBuilt: true },
    ],
  },
  command: {
    // Issue #26: call tracking is Coming soon, so the promise does not describe it.
    promise: "Our largest plan.",
    leadIn: "Everything in Growth, plus",
    features: [
      { text: pageCapFeature("command"), key: true },
      // Issue #26: Command is not for sale, so each item past the page cap reads Coming soon.
      { text: "Four changes a month within 2 business days", key: true },
      // Issue #26: call tracking and review replies are not built, so each reads Coming soon.
      { text: "Local tracking number with a log of every call", key: true, notBuilt: true },
      { text: "A text back to callers you miss", key: true, planned: true },
      { text: "Two-way texting from your business number", key: true, planned: true },
      { text: "Drafted replies to your Google reviews", key: true, notBuilt: true },
      // Issue #70: built behind COMMAND_SERVICE_ENABLED (false), so each stays Coming soon until it is on.
      { text: "Seasonal refresh of your pages each quarter", liveWhen: "command_service" },
      { text: "Landing pages for your ad campaigns", liveWhen: "command_service" },
      { text: "A quarterly call with your named contact", liveWhen: "command_service" },
    ],
  },
};

/**
 * The lineup a surface renders for a tier (PS1, PS6). An item whose condition
 * is unmet is tagged Coming soon, and the promise falls back to `promiseUntil`
 * while its condition is unmet. Planned stays Planned whatever the conditions,
 * and a `notBuilt` item stays Coming soon whatever the conditions.
 */
export function tierLineup(id: TierId, conditions: FeatureConditions = FEATURE_CONDITIONS): ResolvedLineup {
  const lineup = TIER_LINEUPS[id];
  const until = lineup.promiseUntil;
  return {
    promise: until && !conditions[until.liveWhen] ? until.text : lineup.promise,
    leadIn: lineup.leadIn,
    features: lineup.features.map((feature): LineupItem => ({
      text: feature.text,
      key: feature.key === true,
      tag: feature.planned ? "planned" : waiting(feature, conditions) ? "coming_soon" : null,
    })),
  };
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
  return tier.highlighted && tierById(tier.id).available;
}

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
export const WAITLIST_BUTTON_LABEL = START_FORM_LIVE ? WAITLIST_BUTTON_START : WAITLIST_BUTTON_WAITLIST;

/** Above the fold, for a Stripe test session (Keeper's copy QA on PR #28). */
export const TEST_MODE_BANNER = "TEST MODE. Next is Stripe's test checkout page. Use a test card. No real card is charged.";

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
const fromGrowth = { foundation: false, growth: true, command: true } as const;
const commandOnly = { foundation: false, growth: false, command: true } as const;

/**
 * The landing band's copy around the cards (docs/03 section 12.7, K3-P2 to
 * K3-P5). Every comparison row restates a TIER_LINEUPS item; nothing here is
 * a new claim. Planned items stay Planned. A row carries its item's
 * `liveWhen`, and surfaces read rows through `compareGroups`, so the table
 * never marks included what the card tags Coming soon (PS6).
 */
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
      a: "Growth and Command are not for sale yet. Each plan opens for sale when its items work. An item tagged Coming soon is not included in your plan today.",
    },
    {
      q: "What does Planned mean?",
      a: "A Planned item is one we are still building. It is not included until it works.",
    },
    {
      q: "Do I see the site before I pay?",
      a: "That is the plan. When we open, you will see your site before you pay.",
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
        {
          label: "Town pages",
          cells: { foundation: pageCapCell("foundation", "townPages"), growth: pageCapCell("growth", "townPages"), command: pageCapCell("command", "townPages") },
        },
        { label: "Preview of your finished site before you pay", cells: all, notBuilt: true },
        { label: "Written only from facts you confirm", cells: all, liveWhen: "fact_confirm" },
        // Issue #53: the five unbuilt Foundation items came off with their card lines. Each row was `cells: all`.
        { label: "Hosting and SSL", cells: all },
        { label: "Reviews, license, insurance, warranty and financing shown from your facts", cells: all },
        { label: "Pricing ranges and FAQ sections", cells: all },
        // Issue #66: built; waits on the photo link reaching a real owner (U2, U7, #58), as the card item.
        { label: "Before and after gallery from your real jobs", cells: fromGrowth, liveWhen: "photo_links" },
        { label: "Seasonal offer or coupon banner", cells: fromGrowth, notBuilt: true },
        // Issue #70: as the card items, waiting on COMMAND_SERVICE_ENABLED.
        { label: "Seasonal refresh of your pages each quarter", cells: commandOnly, liveWhen: "command_service" },
        { label: "Landing pages for your ad campaigns", cells: commandOnly, liveWhen: "command_service" },
      ],
    },
    {
      title: "Requests and calls",
      rows: [
        { label: "An instant reply to each customer who asks for a quote", cells: fromGrowth, notBuilt: true },
        { label: "A text to you for each new request", cells: { foundation: false, growth: "planned", command: "planned" } },
        { label: "Local tracking number with a log of every call", cells: commandOnly, notBuilt: true },
        { label: "A text back to callers you miss", cells: { foundation: false, growth: false, command: "planned" } },
        { label: "Two-way texting from your business number", cells: { foundation: false, growth: false, command: "planned" } },
      ],
    },
    {
      title: "Reviews and Google",
      rows: [
        { label: "Review request emails to your past customers", cells: fromGrowth, notBuilt: true },
        { label: "Google Business Profile kept current, once Google grants API access", cells: fromGrowth, notBuilt: true },
        { label: "Drafted replies to your Google reviews", cells: commandOnly, notBuilt: true },
      ],
    },
    {
      title: "Changes and support",
      rows: [
        // Issue #63: the counts and turnaround match CHANGE_REQUEST_ALLOWANCE (allowance.ts); allowance.test.ts holds them together.
        { label: "Changes done by us", cells: { foundation: "1 a quarter", growth: "2 a month", command: "4 a month" } },
        { label: "Turnaround", cells: { foundation: "5 business days", growth: "3 business days", command: "2 business days" } },
        { label: "A quarterly call with your named contact", cells: commandOnly, liveWhen: "command_service" },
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
export function compareGroups(conditions: FeatureConditions = FEATURE_CONDITIONS): readonly CompareGroup[] {
  return PRICING_PAGE.groups.map((group) => ({
    title: group.title,
    rows: group.rows.map((row): CompareRow => {
      if (!waiting(row, conditions)) return row;
      const cells: Record<TierId, CompareCell> = { ...row.cells };
      for (const id of Object.keys(cells) as TierId[]) if (cells[id] === true) cells[id] = "coming_soon";
      return { ...row, cells };
    }),
  }));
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
