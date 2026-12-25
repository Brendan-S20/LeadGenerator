import { billingGateOf, type BillingEnv, type BillingGate } from "@/lib/providers/billing";
import { FEATURE_CONDITIONS, FOUNDATION_PHOTO_SENTENCE, tierSummary, type FeatureConditions } from "@/app/_lib/billing/copy";
import { FACT_CONFIRM_STEP_ENABLED } from "@/app/_lib/accounts/fact-confirm-flag";
import {
  ASSUMED_NAME_FILING_RECORDED,
  contactInbox,
  LEAD_CAPTURE_LIVE,
  LEAD_COUNT_LIVE,
  LEADS_REACH_OWNER,
  PHONE_EVERY_PAGE_CONFIRMED,
  PRIVACY_PAGE_APPROVED,
  SAMPLES_GALLERY_APPROVED,
  TERMS_PAGE_APPROVED,
} from "./launch-flags";
import { SAMPLE_SHOTS, type SampleShot } from "./sample-shots";

/**
 * The couplings in docs/03 "Ruling 2026-09-29 (sprint kk3): landing v2 copy".
 * Each approved line that ships only under a condition reads the condition
 * from here, so the page and `../page.test.ts` decide from the same place.
 *
 * The three confirmation flags are code constants, like `./launch-flags`:
 * turning one on is a reviewed commit that cites the journal line the ruling
 * names. `as boolean` keeps both branches type checked while false.
 */

/**
 * K3-D2 "Ships after the pipeline-engineer's journal line confirming the
 * page-set rule." No such line in `.claude/hive/JOURNAL.md` as of 2026-09-29.
 */
export const PAGE_SET_RULE_CONFIRMED = false as boolean;

/**
 * K3-D4 and K3-Q3 "Ships after the pipeline-engineer confirms the gate runs
 * on every page of every site." No such line as of 2026-09-29.
 */
export const QA_EVERY_PAGE_CONFIRMED = false as boolean;

/**
 * K3-D3's condition. Defined in `./launch-flags` so the pricing lineup can
 * read it without importing this file, which imports the pricing copy.
 */
export { PHONE_EVERY_PAGE_CONFIRMED };
export const NO_PHONE_REFUSAL_TEST = "src/app/control/claim/no-phone-refusal.test.ts";

/**
 * Whether the checkout path can create a Stripe checkout session at all.
 * On since 2026-10-17 (ADR-0031): `stripeBillingProvider().createCheckoutSession`
 * opens a subscription-mode session, and the signed webhook moves the plan.
 * `page.test.ts` reads stripe.ts and fails if this is on while the old
 * `not_configured` throw is there. On its own this changes nothing a visitor
 * sees: K3-W1 also needs the gate at `live`, which needs a live key and
 * BILLING_LIVE_ENABLED=true, so K3-W2 renders until Brendan turns live
 * billing on.
 */
export const STRIPE_CHECKOUT_BUILT = true as boolean;

/**
 * K3-W1: the live step renders "only when the lifecycle's live gate would
 * create a live checkout session, never keyed on NODE_ENV or the host". The
 * gate must be `live` and a live session must be creatable.
 */
export function liveCheckoutWouldOpen(gate: BillingGate, stripeCheckoutBuilt: boolean = STRIPE_CHECKOUT_BUILT): boolean {
  return gate === "live" && stripeCheckoutBuilt;
}

/**
 * K3-D6 and the photo sentence in K3-W3 ride on `FOUNDATION_PHOTO_SENTENCE`'s
 * condition (L10-gg2), `photo_links`, in every billing mode. Read from
 * `tierSummary`, the function that already cuts it from the Foundation card,
 * so the page and the card cannot disagree.
 */
export function photoLinkShips(photoLinks: boolean): boolean {
  return tierSummary("foundation", { ...FEATURE_CONDITIONS, photo_links: photoLinks }).ship.includes(FOUNDATION_PHOTO_SENTENCE);
}

/** Everything the landing view decides from, computed once per request by the page. */
export interface LandingState {
  readonly sent: boolean;
  readonly gate: BillingGate;
  readonly stripeCheckoutBuilt: boolean;
  readonly privacyPage: boolean;
  readonly termsPage: boolean;
  readonly pageSetConfirmed: boolean;
  readonly qaEveryPageConfirmed: boolean;
  readonly phoneEveryPageConfirmed: boolean;
  /** The sample row (band 4), the hero product shot (FX2) and the nav item. Nothing of them renders while false. */
  readonly samplesGallery: boolean;
  /** The shots those surfaces may show, read only while `samplesGallery` is true. Empty until the flip (MM1-F2). */
  readonly sampleShots: readonly SampleShot[];
  /**
   * The contact inbox, or null while `CONTACT_INBOX_LIVE` is off (KK10-C1).
   * The footer renders it, and K3-Q8's full answer renders only when it is
   * non-null ("only while a confirmed-read address renders on the page").
   */
  readonly inbox: string | null;
  /** KK10-E2 and its brand line in place of E1, only once the filing is recorded. */
  readonly dbaFiled: boolean;
  /** V5-W1 to V5-W4 (ll1): the confirm step gates checkout. */
  readonly factConfirmStep: boolean;
  /** V5-N1 (ll1). */
  readonly leadCaptureLive: boolean;
  /** V5-P8, V5-P9 and V5-Q2 need this and `leadsReachOwner` both. */
  readonly leadCountLive: boolean;
  /** 14.0's derived condition: V5-H1, P6, P7, W5, D1. */
  readonly leadsReachOwner: boolean;
  /** Whether profile management is active enough to render the 7 business day handback line. */
  readonly profileManagement: boolean;
  /** Tests only: the plan page's conditions. Today's when absent. */
  readonly conditions?: FeatureConditions;
  /** The pricing lineup's `photo_links`: K3-D6 and the photo sentence render only while it holds. */
  readonly photoLinks: boolean;
}

export function landingStateFromEnv(opts: { sent: boolean }, env: BillingEnv = process.env): LandingState {
  return {
    sent: opts.sent,
    gate: billingGateOf(env),
    stripeCheckoutBuilt: STRIPE_CHECKOUT_BUILT,
    privacyPage: PRIVACY_PAGE_APPROVED,
    termsPage: TERMS_PAGE_APPROVED,
    pageSetConfirmed: PAGE_SET_RULE_CONFIRMED,
    qaEveryPageConfirmed: QA_EVERY_PAGE_CONFIRMED,
    phoneEveryPageConfirmed: PHONE_EVERY_PAGE_CONFIRMED,
    samplesGallery: SAMPLES_GALLERY_APPROVED,
    sampleShots: SAMPLE_SHOTS,
    inbox: contactInbox(),
    dbaFiled: ASSUMED_NAME_FILING_RECORDED,
    factConfirmStep: FACT_CONFIRM_STEP_ENABLED,
    leadCaptureLive: LEAD_CAPTURE_LIVE,
    leadCountLive: LEAD_COUNT_LIVE,
    leadsReachOwner: LEADS_REACH_OWNER,
    profileManagement: false,
    photoLinks: FEATURE_CONDITIONS.photo_links,
  };
}
