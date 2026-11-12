import { DbError } from "./errors";
import { isValidInstant } from "./rules";
import type { SiteOfferInput } from "./types";

/**
 * Issue #67: the owner's one seasonal offer, shown as a banner on every page
 * of a Growth or Command site from `startsOn` through `endsOn`. One row per
 * tenant; saving replaces it. The table name, the lengths and the span cap are
 * kept in step with 0037_site_offers.sql (site-offers-migration.test.ts).
 */

export const SITE_OFFERS_TABLE = "site_offers";

export const SITE_OFFER_TEXT_MAX = 90;
export const SITE_OFFER_TERMS_MAX = 160;
/** Issue #196: the amount line of the hero coupon, "$50 off" or "from $189". Kept in step with 0060. */
export const SITE_OFFER_PRICE_MAX = 24;
export const SITE_OFFER_ACTOR_MAX = 128;
/** The longest an offer may run, start to end, inclusive of neither bound. A season, not a standing price. */
export const SITE_OFFER_MAX_DAYS = 92;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A calendar date as YYYY-MM-DD that names a real day. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !DAY.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Whole days from `a` to `b`, both YYYY-MM-DD. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00.000Z`) - Date.parse(`${a}T00:00:00.000Z`)) / 86_400_000);
}

function oneLine(op: string, value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new DbError("invalid_request", op, {}, `${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max || /[\0\r\n]/.test(trimmed)) {
    throw new DbError("invalid_request", op, {}, `${field} is outside its allowed length.`);
  }
  return trimmed;
}

export function validSiteOffer(op: string, input: SiteOfferInput): SiteOfferInput {
  if (!(input.at instanceof Date) || !isValidInstant(input.at)) {
    throw new DbError("invalid_request", op, {}, "at must be a valid instant.");
  }
  if (!isCalendarDate(input.startsOn) || !isCalendarDate(input.endsOn)) {
    throw new DbError("invalid_request", op, {}, "startsOn and endsOn must be calendar dates.");
  }
  const span = daysBetween(input.startsOn, input.endsOn);
  if (span < 0 || span > SITE_OFFER_MAX_DAYS) {
    throw new DbError("invalid_request", op, {}, `endsOn must fall on or after startsOn and within ${SITE_OFFER_MAX_DAYS} days of it.`);
  }
  const terms = input.terms === null || input.terms.trim() === "" ? null : oneLine(op, input.terms, "terms", SITE_OFFER_TERMS_MAX);
  const price = input.price === undefined || input.price === null || input.price.trim() === "" ? null : oneLine(op, input.price, "price", SITE_OFFER_PRICE_MAX);
  return {
    offerText: oneLine(op, input.offerText, "offerText", SITE_OFFER_TEXT_MAX),
    price,
    terms,
    startsOn: input.startsOn,
    endsOn: input.endsOn,
    setBy: oneLine(op, input.setBy, "setBy", SITE_OFFER_ACTOR_MAX),
    at: input.at,
  };
}
