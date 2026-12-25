/**
 * Provider interfaces. ADR-0005.
 *
 * Nothing outside this directory may import a vendor SDK. Each interface is
 * ours, not the vendor's, because the vendors in this stack are documented to
 * be unstable: Google Business Profile posts, media, and every review operation
 * still live on legacy v4.9 and are being retired piecemeal, Cloudflare's
 * registrar API cannot yet renew or transfer, and promotional model pricing has
 * a published expiry.
 */

import type { ZodTypeAny } from "zod";
import type { PlaceSuggestion } from "./places/suggestion";
import type { BillingEventHandler } from "./billing/events";
import type { SubscriptionLifecycle } from "./billing/lifecycle";
import type { TierId } from "./billing/tiers";
import type { EmailMessage } from "./email/templates";

export interface ModelProvider {
  /** Returns validated JSON matching the caller's schema, or throws. */
  structured<T>(args: {
    stage: "plan" | "write" | "dress" | "qa" | "refresh";
    system: string;
    user: string;
    parse: (raw: unknown) => T;
    cachePrefix?: string;
    /**
     * The response shape, for providers that can hand it to the model. The live
     * provider sends it as a structured-output schema (or an auto tool, or text,
     * when the model refuses that), so the model sees the
     * exact field names and enums. `parse` stays the only authority: a provider
     * that ignores this (the fake, the handoff channel) behaves exactly as before.
     */
    schema?: ZodTypeAny;
  }): Promise<{ value: T; costUsd: number; ms: number }>;
}

/**
 * Places. ADR-0011, INV-21. Superseded the ADR-0003/INV-6 shape: there is no
 * cacheable "candidate with an expiry" anymore, because nothing Places returns
 * may be stored at all except the place id. A lookup answers one question,
 * which of these is you, and the response is request scoped: fetched inside
 * the request that renders it, and gone when the request ends.
 *
 * `PlaceSuggestion` is defined in `./places/suggestion` rather than inline,
 * because it is not a plain data shape: it is branded so that it cannot be
 * assigned to any `business_facts`-bound type, and every readable field is a
 * `ShownText` wrapper rather than a `string`, so a suggestion cannot be handed
 * to a persistence helper by accident. `placeIdOf(suggestion)` is the one
 * escape hatch, deliberately named so a reviewer can grep for it.
 */
export interface PlacesProvider {
  /**
   * Free text identity search, "which of these is you". Returns an empty
   * array rather than throwing when nothing matches. Never returns a
   * suggestion built from a cached or stored response.
   */
  searchByName(query: string): Promise<PlaceSuggestion[]>;
  /** One identity by place id, for a disambiguation step or a returning session. */
  getById(placeId: string): Promise<PlaceSuggestion>;
}

export type ActionClass = "posts" | "reviews" | "profile_info" | "listings" | "media";

/**
 * Google Business Profile. Every write takes a consent grant id. There is no
 * overload without one, because INV-1 is the invariant whose violation can
 * disable the Cloud project without warning, taking every tenant down at once.
 *
 * Issue #64 gave this its real shape. A location is addressed by the pair the
 * two APIs need: the Business Information API (v1) keys on `locations/{id}`,
 * and reviews, replies and posts still live on legacy v4.9, which keys on
 * `accounts/{a}/locations/{l}`. One connection row per location (issue #71).
 *
 * The adapter is `./gbp`. Nothing it returns is `business_facts`: profile
 * fields are read only to diff against the confirmed record, and reviews are
 * Business Profile Content under the 30-day rule (INV-6).
 */
export interface GbpLocationRef {
  /** Numeric account id, without the `accounts/` prefix. */
  readonly accountId: string;
  /** Numeric location id, without the `locations/` prefix. */
  readonly locationId: string;
}

/** The days the Business Information API names in `regularHours`, in week order. */
export const GBP_WEEK_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type GbpWeekDay = (typeof GBP_WEEK_DAYS)[number];

/**
 * Hours in the confirmed record's own notation: `"8:00-17:00"` per day, or
 * `"closed"`. A day missing from the map is closed. The adapter converts to and
 * from Google's `regularHours.periods`.
 */
export type GbpHours = Partial<Record<GbpWeekDay, string>>;

/** The fields of a location this product reads. */
export interface GbpLocation {
  readonly ref: GbpLocationRef;
  readonly title: string;
  readonly primaryPhone?: string;
  readonly websiteUri?: string;
  readonly hours?: GbpHours;
  /**
   * Set only when Google holds hours that cannot be converted (split or
   * overnight): the raw periods in a fixed order. Google Content: it is held in
   * memory for one plan, where it goes into the keyed `seen`, and is never
   * stored, logged or shown.
   */
  readonly unreadableHours?: string;
  /** Google's own review form for this location (`metadata.newReviewUri`). Used by review requests (#65). */
  readonly newReviewUri?: string;
  /** The location on Google Maps (`metadata.mapsUri`). The "Read them on Google" link. */
  readonly mapsUri?: string;
}

export interface GbpReview {
  readonly id: string;
  /** The reviewer's display name, or "A Google user" when Google marks the reviewer anonymous. */
  readonly author: string;
  readonly rating: 1 | 2 | 3 | 4 | 5;
  /** Empty when the reviewer left a rating and no text. */
  readonly comment: string;
  readonly createdAt: Date;
  readonly ownerReply?: string;
  /** When the reply was last modified, as Google reports it (`reviewReply.updateTime`). */
  readonly ownerReplyAt?: Date;
}

export interface GbpReviewPage {
  readonly reviews: readonly GbpReview[];
  readonly averageRating?: number;
  readonly totalReviewCount?: number;
}

/**
 * The profile fields a sync may write. Only these three: categories and the
 * service area need Google's own ids (category gcids, place ids for each area),
 * which the confirmed record does not hold, and fetching place ids from Places
 * to fill them is a decision INV-21 has not ruled on.
 */
export interface GbpProfilePatch {
  readonly phone?: string;
  readonly hours?: GbpHours;
  readonly websiteUri?: string;
}

/**
 * Where a review reply goes. `{ ref }` is the native form. `{ locationId }` is
 * the shape the pre-#64 interface had, which draft PR #143's publish step
 * calls; it must be the v4 resource name `accounts/{a}/locations/{l}`, since
 * a reply needs the account id, and anything else is refused before a request.
 */
export type GbpReplyTarget = { readonly ref: GbpLocationRef } | { readonly locationId: string };

/** The call-to-action buttons a Business Profile post may carry. `CALL` uses the profile's phone and takes no url. */
export const GBP_POST_ACTION_TYPES = ["BOOK", "ORDER", "SHOP", "LEARN_MORE", "SIGN_UP", "CALL"] as const;
export type GbpPostActionType = (typeof GBP_POST_ACTION_TYPES)[number];

/** The post kinds this product writes. `offer` and `event` both carry an event block; `offer` adds the coupon fields. */
export const GBP_POST_TOPICS = ["standard", "offer", "event"] as const;
export type GbpPostTopic = (typeof GBP_POST_TOPICS)[number];

/**
 * A date and optional time in the location's own zone, as Google's post
 * schedule takes them (`YYYY-MM-DD`, `HH:MM`). Strings, so no zone
 * conversion happens on the way to Google.
 */
export interface GbpPostMoment {
  readonly date: string;
  readonly time?: string;
}

/**
 * One Business Profile post (issue #179 extends #64's text-only post). The
 * body and the consent grant are required for every kind; the rest is
 * optional and checked by the adapter before any request.
 */
export interface GbpPostInput {
  readonly ref: GbpLocationRef;
  readonly body: string;
  readonly consentGrantId: string;
  /** Default `standard`. */
  readonly topic?: GbpPostTopic;
  /** One photo by https URL. Google fetches it; the owner supplied it (INV-14). */
  readonly photoUrl?: string;
  readonly callToAction?: { readonly actionType: GbpPostActionType; readonly url?: string };
  /** Required for `offer` and `event`; refused on `standard`. */
  readonly event?: { readonly title: string; readonly start: GbpPostMoment; readonly end: GbpPostMoment };
  /** `offer` only. Each field optional; an offer with none is a dated post. */
  readonly offer?: { readonly couponCode?: string; readonly redeemOnlineUrl?: string; readonly termsConditions?: string };
}

export interface GbpReadOptions {
  /** Asked after the token is in hand, with nothing but the request left. False drops the request unsent. */
  readonly beforeSend?: () => boolean | Promise<boolean>;
}

export interface GbpProvider {
  getLocation(ref: GbpLocationRef, opts?: GbpReadOptions): Promise<GbpLocation>;
  listReviews(ref: GbpLocationRef, opts?: GbpReadOptions): Promise<GbpReviewPage>;
  /** One review as Google holds it now. Throws, never answers from a cache, when it cannot be read. */
  getReview(ref: GbpLocationRef, reviewId: string, opts?: GbpReadOptions): Promise<GbpReview>;
  replyToReview(args: GbpReplyTarget & { reviewId: string; body: string; consentGrantId: string }, opts?: GbpReadOptions): Promise<void>;
  createPost(args: GbpPostInput, opts?: GbpReadOptions): Promise<{ name: string }>;
  updateInfo(args: { ref: GbpLocationRef; patch: GbpProfilePatch; consentGrantId: string }, opts?: GbpReadOptions): Promise<void>;
  /** Surfaced to the operator and the customer. Never auto-discarded. INV-3. */
  listSuggestedEdits(ref: GbpLocationRef, opts?: GbpReadOptions): Promise<Array<{ field: string }>>;
  /**
   * Whether this token's account `ref.accountId` holds location `ref.locationId`,
   * read from the account's own location list. A location readable by id alone
   * proves nothing about the account it is filed under.
   */
  accountHoldsLocation(ref: GbpLocationRef): Promise<boolean>;
}

export interface DomainProvider {
  available(domain: string): Promise<boolean>;
  register(args: { domain: string; years: number; registrant: Registrant }): Promise<{ orderId: string }>;
  setNameservers(domain: string, nameservers: string[]): Promise<void>;
}

export interface Registrant {
  name: string;
  email: string;
  street: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}

export interface CheckoutSessionResult {
  readonly sessionId: string;
  /**
   * Where the caller sends the customer next. The fake points inside our own
   * app (`/checkout/fake/<sessionId>`, a stand-in hosted page); the live
   * Stripe adapter would set this to the Checkout Session's own `url`
   * (`https://checkout.stripe.com/...`), which is a full external URL rather
   * than a path despite the field's name, because that is what a real
   * Checkout redirect target is. The field name stays `redirectPath` across
   * both because the caller's job, "send the browser here next", is the same
   * either way.
   */
  readonly redirectPath: string;
  /**
   * The session's own mode at the provider: Stripe's `livemode` on the
   * Checkout Session it created, true live, false test. The fake opens TEST
   * sessions only and always answers false. The checkout page keys its
   * mode-worded lines on this, recorded when the session is created, never on
   * the environment, the key or the host (docs/03 INV-28, sprint hh ruling).
   */
  readonly live: boolean;
}

/**
 * A checkout session's status as the provider reads it now (Stripe's
 * Checkout Session `status`): still open, paid and complete, or expired. The
 * back-without-paying line renders only on `open` or `expired`
 * (`src/app/_lib/billing/checkout-lines.ts`).
 */
export type CheckoutSessionStatus = "open" | "complete" | "expired";

/**
 * Billing. `TIERS` (`./billing/tiers`) is the one place the pricing ladder is
 * defined; this interface only ever accepts a `TierId` from it, never a raw
 * amount, so a price can't drift between what Checkout charges and what the
 * ladder advertises.
 *
 * There is no `refund` method here. A cancellation Stripe or a customer
 * initiates still arrives as an event (`subscription.canceled`); an operator
 * initiated cancel, pause or resume (console slice 6, ADR-0022 decision 6d)
 * is a call, through `subscriptions` (`./billing/lifecycle`), gated so that
 * nothing moves real money until BILLING_LIVE_ENABLED is `true`.
 */
export interface BillingProvider {
  createCheckoutSession(args: { tenantSlug: string; tier: TierId }): Promise<CheckoutSessionResult>;
  /**
   * Cancel (with an explicit timing), pause collection, and resume collection
   * of the subscription a Checkout Session started. See `SubscriptionLifecycle`
   * for the gate and the refusals.
   *
   * Optional on this interface for one wave only: a sentinel test double in
   * `src/app/_lib/billing/bootstrap.test.ts` (not this directory's path)
   * builds a `BillingProvider` without it. Both adapters always set it, and
   * their own types (`FakeBillingProvider`, `StripeBillingProvider`) declare it
   * required. Callers should not reach it through `providers().billing`
   * anyway: `subscriptionLifecycleFromEnv` (`./billing/select`) is the entry
   * point, because it never hands out the fake under DATA_BACKEND=postgres.
   * Make this required once that double carries it.
   */
  readonly subscriptions?: SubscriptionLifecycle;
  /**
   * Reads a checkout session's status now, behind the lifecycle's live gate:
   * a live-mode key, session id or session refuses `live_disabled` while
   * BILLING_LIVE_ENABLED is not `true`. Unknown session `unknown_session`;
   * any other failure throws, and a caller reads a throw as "not known",
   * never as open. Optional on this interface for the same reason as
   * `subscriptions` (the app's sentinel doubles); both adapters set it and
   * declare it required on their own types.
   */
  readonly checkoutSessionStatus?: (sessionId: string) => Promise<CheckoutSessionStatus>;
  /**
   * Registers the handler the app uses to react to billing events. Replaces
   * any handler registered before it: there is one webhook endpoint per
   * environment in the real integration, so there is one handler slot here,
   * not a subscribe/unsubscribe list to keep in sync.
   */
  onEvent(handler: BillingEventHandler): void;
}

/**
 * Two email systems that must never be confused. INV-8. The transactional
 * provider's terms forbid cold outreach and terminate accounts over complaint
 * rates; outbound runs on separate domains through a provider that permits
 * it. `EmailMessage` (`./email/templates`) is a closed, transactional-only
 * template union for exactly this reason: there is no template here a cold
 * send could use, and there never will be.
 */
export interface TransactionalEmail {
  readonly kind: "transactional";
  send(message: EmailMessage): Promise<void>;
}

/**
 * Outbound (cold) email, INV-8 and INV-25. Declared in `./outbound/types`
 * and re-exported here so `Providers` can name it. Supersedes the old
 * `OutboundEmail` stub (send with a raw to, subject, html and prospect id),
 * which had no suppression check and no required footer and is removed
 * rather than extended: a send takes only a message `composeOutbound` built,
 * the provider cannot be constructed without a `SuppressionGate`, and a
 * suppressed recipient resolves to a typed refusal.
 */
export type {
  OutboundEmailProvider,
  OutboundMessage,
  OutboundSendArgs,
  OutboundSendResult,
  RecipientSource,
  SuppressionGate,
} from "./outbound/types";

/**
 * The database, ADR-0005 and ADR-0017. Declared in `./db/types` with one
 * namespace per table; re-exported here so `Providers` can name it. Types
 * only: this line pulls in no runtime code, so the server-only guard in
 * `./db/client` is not evaluated by anything that imports this file.
 */
export type { Db } from "./db/types";

/**
 * The stock bytes store, ADR-0019 decision 3, ADR-0020 decision 3, INV-29 S8:
 * the private `stock-photos` bucket behind the sanitizing re-encode, the
 * photographer and Pexels page written into every rendition. And the owner
 * photo store, ADR-0019 decisions 3 and 7: the private `owner-photos` bucket
 * behind the same kind of re-encode, with nothing written back in. Declared in
 * `./storage/types` and re-exported here so `Providers` can name it. Types
 * only: the native codec and the server-only guard load from
 * `./storage/index`, never from this line.
 */
export type {
  StockBytesStore,
  StockBytesPut,
  StockBytesContentType,
  StockCredit,
  StockRendition,
  StockRenditionName,
  StockVariantFormat,
  StockVariantWidth,
  StockVariantObject,
  OwnerBytesStore,
  OwnerPhotoPut,
  OwnerPhotoRef,
  OwnerPhotoStored,
  OwnerThumbnailReader,
  OwnerVariantsWritten,
} from "./storage/types";

/**
 * Stock photos, INV-14 and docs/09-imagery.md: the second rung of the imagery
 * ladder, after the owner's own photos, never scraped. Declared in
 * `./stock/types` and re-exported here so `Providers` can name it. Types
 * only. INV-29 rules Pexels the only live provider (self-hosted, credited,
 * reviewed); Unsplash and Pixabay refuse, and keyless dev runs the fake.
 */
export type {
  StockProvider,
  StockProviderName,
  LiveStockProviderName,
  StockOrientation,
  StockSearchArgs,
  StockCandidate,
  StockLicense,
  StockPhotographer,
  StockDuties,
  StockServePolicy,
  StockAttributionDuty,
  StockAttributionLink,
  StockDownloadTrigger,
  StockProvenance,
  StockFetchResult,
  StockImageContentType,
  StockSearchPage,
  StockRateLimit,
  StockProviderProfile,
} from "./stock/types";
