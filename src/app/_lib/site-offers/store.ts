import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { checkOfferBanner, type OfferReason } from "@/lib/pipeline/offer-banner";
import type { BusinessFacts } from "@/lib/schemas/site";
import type { PackId } from "@/lib/industry/packs";
import type { SiteOfferRow, SiteOffersTable } from "@/lib/providers/db";
import { daysBetween, isCalendarDate, SITE_OFFER_MAX_DAYS, SITE_OFFER_PRICE_MAX, SITE_OFFER_TERMS_MAX, SITE_OFFER_TEXT_MAX } from "@/lib/providers/db/site-offers";
import { memorySiteOffers } from "./memory";

/**
 * Issue #67: the owner's one seasonal offer banner. Growth and Command only,
 * on an active or past-due plan (a past-due site still serves, 0035).
 * Foundation, an unpaid prospect and a canceled plan can neither set nor show
 * one. Dates are calendar days in the business's own time zone.
 */

const BACKEND = selectDataBackend();

export function siteOfferStore(): SiteOffersTable {
  return BACKEND === "postgres" ? storeDb().siteOffers : memorySiteOffers();
}

export function offerBannerAvailable(subscription: Pick<SubscriptionRecord, "state" | "tier">): boolean {
  return (
    (subscription.state === "active" || subscription.state === "past_due") &&
    (subscription.tier === "growth" || subscription.tier === "command")
  );
}

/** The calendar day it is at `at` in `timeZone`, YYYY-MM-DD. */
export function dayIn(timeZone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Showing on `today`: from its first day through its last, both inclusive. */
export function offerShowsOn(offer: Pick<SiteOfferRow, "startsOn" | "endsOn">, today: string): boolean {
  return offer.startsOn <= today && today <= offer.endsOn;
}

export type OfferRefusal = "unavailable" | "dates" | "length" | "claims";

export type SaveOfferResult = { ok: true; row: SiteOfferRow } | { ok: false; reason: OfferRefusal; reasons?: OfferReason[] };

export interface SaveOfferInput {
  readonly offerText: string;
  /** Issue #196: the amount line of the hero coupon, optional. */
  readonly price?: string;
  readonly terms: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly setBy: string;
}

/**
 * Saves the owner's offer after the tier gate, the date rules and the claims
 * check. Nothing is written on a refusal. `today` is the business's own day.
 */
export async function saveOwnerOffer(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  input: SaveOfferInput,
  ctx: { facts: BusinessFacts; packId?: PackId; today: string; now?: Date; store?: SiteOffersTable },
): Promise<SaveOfferResult> {
  if (!offerBannerAvailable(subscription)) return { ok: false, reason: "unavailable" };
  const offerText = input.offerText.trim();
  const terms = input.terms.trim();
  const price = (input.price ?? "").trim();
  if (
    offerText.length < 1 ||
    offerText.length > SITE_OFFER_TEXT_MAX ||
    terms.length > SITE_OFFER_TERMS_MAX ||
    price.length > SITE_OFFER_PRICE_MAX ||
    /[\r\n]/.test(offerText + terms + price)
  ) {
    return { ok: false, reason: "length" };
  }
  const { startsOn, endsOn } = input;
  if (
    !isCalendarDate(startsOn) ||
    !isCalendarDate(endsOn) ||
    endsOn < ctx.today ||
    daysBetween(startsOn, endsOn) < 0 ||
    daysBetween(startsOn, endsOn) > SITE_OFFER_MAX_DAYS
  ) {
    return { ok: false, reason: "dates" };
  }
  const now = ctx.now ?? new Date();
  const check = checkOfferBanner({ offerText, terms: terms || null, price: price || null }, ctx.facts, ctx.packId, now);
  if (!check.ok) return { ok: false, reason: "claims", reasons: check.reasons };
  const row = await (ctx.store ?? siteOfferStore()).put(slug, { offerText, price: price || null, terms: terms || null, startsOn, endsOn, setBy: input.setBy, at: now });
  return { ok: true, row };
}

export type OfferStatus = "showing" | "scheduled" | "ended";

export interface OwnerOfferView {
  readonly today: string;
  readonly offer: SiteOfferRow | null;
  readonly status: OfferStatus | null;
}

export function offerStatus(offer: Pick<SiteOfferRow, "startsOn" | "endsOn">, today: string): OfferStatus {
  return today < offer.startsOn ? "scheduled" : today > offer.endsOn ? "ended" : "showing";
}

/** What /account shows: null where the plan has no offer banner. `today` is the business's own day. */
export async function ownerOfferView(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  today: string,
  store: SiteOffersTable = siteOfferStore(),
): Promise<OwnerOfferView | null> {
  if (!offerBannerAvailable(subscription)) return null;
  const offer = await store.get(slug);
  return { today, offer, status: offer ? offerStatus(offer, today) : null };
}
