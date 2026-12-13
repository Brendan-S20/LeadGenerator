import { z } from "zod";
import type { BusinessFacts } from "@/lib/schemas/site";
import { tierIdOrDefault, type TierId } from "@/lib/billing/tier-caps";

/**
 * Issue #71: Command multi-location. One site, one page per location, each
 * with its own name, address and phone (NAP), hours, service area and Google
 * Business Profile. Brendan's decisions, Oct 24, 2026 (relayed by Helm):
 * Command includes 3 locations, at most 5 at launch, and the 4th and 5th are
 * $150 a month each, each adding 1 tracking number, 500 call minutes and 300
 * texts to the shared Command allowance (#12). Foundation and Growth stay at
 * exactly one.
 *
 * The table names, statuses, slug rule and the cap of 5 are kept in step with
 * supabase/migrations/0044_business_locations.sql
 * (business-locations-migration.test.ts).
 *
 * Nothing here calls a provider. Stripe quantities and Twilio numbers are
 * computed here and applied by the billing and telephony adapters (#62, #11).
 */

export const BUSINESS_LOCATIONS_TABLE = "business_locations";
export const LOCATION_EVENTS_TABLE = "location_events";
export const LOCATION_STATUSES = ["draft", "confirmed", "removed"] as const;
export type LocationStatus = (typeof LOCATION_STATUSES)[number];

/** The most locations any plan holds at launch. More needs a manual ops review. */
export const LOCATIONS_LAUNCH_MAX = 5;
export const INCLUDED_LOCATIONS: Readonly<Record<TierId, number>> = Object.freeze({ foundation: 1, growth: 1, command: 3 });
export const MAX_LOCATIONS: Readonly<Record<TierId, number>> = Object.freeze({ foundation: 1, growth: 1, command: LOCATIONS_LAUNCH_MAX });
export const EXTRA_LOCATION_PRICE_USD = 150;
/** The line name on the bill, and the Stripe sandbox price's nickname (#62). */
export const EXTRA_LOCATION_LINE = "Extra location";
/** What each extra location adds to the shared Command allowance (#12). */
export const EXTRA_LOCATION_ALLOWANCE = Object.freeze({ trackingNumbers: 1, callMinutes: 500, texts: 300 });

export const LOCATION_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const LOCATION_SLUG_MAX = 60;
export const LOCATION_PATH_PREFIX = "/locations/";

export const BusinessLocation = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  /** 1 is the main location: its phone is the header phone, and it cannot be removed. */
  position: z.number().int().min(1).max(LOCATIONS_LAUNCH_MAX),
  slug: z.string().max(LOCATION_SLUG_MAX).regex(LOCATION_SLUG),
  displayName: z.string().trim().min(1).max(120),
  serviceAreaOnly: z.boolean(),
  street: z.string().max(200).optional(),
  city: z.string().trim().min(1).max(80),
  region: z.string().trim().min(2).max(40),
  postalCode: z.string().regex(/^\d{5}(?:-\d{4})?$/).optional(),
  phone: z.string().trim().min(7).max(32),
  hours: z.record(z.string()).optional(),
  serviceArea: z.array(z.string()).default([]),
  services: z.array(z.string()).default([]),
  licenses: z.array(z.object({ kind: z.string(), number: z.string().optional() })).default([]),
  /** The owner's own profile, once connected through #64. Never a Places id (ADR-0011). */
  gbpLocationId: z.string().max(200).optional(),
  status: z.enum(LOCATION_STATUSES),
  confirmedBy: z.string().optional(),
  confirmedAt: z.string().optional(),
  removedBy: z.string().optional(),
  removedAt: z.string().optional(),
});
export type BusinessLocation = z.infer<typeof BusinessLocation>;

const live = (l: BusinessLocation) => l.status !== "removed";

/* ------------------------------------------------------------------ the tenant's set */

/**
 * The tenant's locations in position order. A tenant with no rows (a preview
 * prospect, or one 0044's backfill skipped) has one implicit location read
 * from its confirmed facts, so its site renders exactly as before.
 * Returns an empty list only when the facts carry no city, region or phone.
 */
export function locationsForTenant(rows: readonly BusinessLocation[], facts: BusinessFacts): BusinessLocation[] {
  if (rows.length > 0) return [...rows].sort((a, b) => a.position - b.position);
  const implicit = implicitLocation(facts);
  return implicit ? [implicit] : [];
}

export function implicitLocation(facts: BusinessFacts): BusinessLocation | null {
  const city = facts.city?.trim();
  const region = facts.region?.trim();
  const phone = facts.phone?.trim();
  if (!city || !region || region.length < 2 || !phone || phone.length < 7) return null;
  const street = facts.street?.trim() || undefined;
  const postal = facts.postalCode && /^\d{5}(?:-\d{4})?$/.test(facts.postalCode) ? facts.postalCode : undefined;
  return {
    id: `implicit:${facts.tenantId}`,
    tenantId: facts.tenantId,
    position: 1,
    slug: locationSlug(city, []),
    displayName: facts.displayName,
    serviceAreaOnly: street === undefined,
    ...(street ? { street } : {}),
    city,
    region,
    ...(postal ? { postalCode: postal } : {}),
    phone,
    ...(facts.hours ? { hours: facts.hours } : {}),
    serviceArea: facts.serviceArea,
    services: facts.services.map((s) => s.name),
    licenses: [],
    status: "confirmed",
  };
}

/** The main location: position 1 among those not removed. Its phone is the header phone. */
export function mainLocation(locations: readonly BusinessLocation[]): BusinessLocation | undefined {
  return locations.filter(live).sort((a, b) => a.position - b.position)[0];
}

/** A lowercase slug from the city, made unique against the slugs already taken. */
export function locationSlug(city: string, taken: readonly string[]): string {
  const base =
    city
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, LOCATION_SLUG_MAX - 3)
      .replace(/-+$/g, "") || "location";
  if (!taken.includes(base)) return base;
  for (let n = 2; n <= 99; n += 1) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
  throw new Error("locationSlug: no free slug");
}

/* ------------------------------------------------------------------ plan limits */

export type AddLocationVerdict =
  | { ok: true; extraCharge: boolean; priceLine: string | null }
  | { ok: false; reason: "command_only" | "contact_us"; message: string };

/** The /account copy for the add verdicts. Plain, no em dashes; Brendan's visual pass may re-cut it. */
export const ADD_LOCATION_COPY = {
  commandOnly: "More than one location is a Command feature.",
  contactUs: "Command holds 5 locations. Contact us to add more.",
  extraPrice: `$${EXTRA_LOCATION_PRICE_USD} a month`,
} as const;

/**
 * Whether a tenant on `tier` with `liveCount` locations may add one more, and
 * whether that one adds an "Extra location" charge. The /account screen shows
 * `priceLine` ("$150 a month") before the owner confirms a 4th or 5th.
 */
export function canAddLocation(tier: string | null | undefined, liveCount: number): AddLocationVerdict {
  const id = tierIdOrDefault(tier);
  const next = liveCount + 1;
  if (next > MAX_LOCATIONS[id]) {
    return id === "command"
      ? { ok: false, reason: "contact_us", message: ADD_LOCATION_COPY.contactUs }
      : { ok: false, reason: "command_only", message: ADD_LOCATION_COPY.commandOnly };
  }
  const extraCharge = next > INCLUDED_LOCATIONS[id];
  return { ok: true, extraCharge, priceLine: extraCharge ? ADD_LOCATION_COPY.extraPrice : null };
}

/** The "Extra location" quantity on the Command subscription for this many live locations. */
export function extraLocationQuantity(tier: string | null | undefined, liveCount: number): number {
  const id = tierIdOrDefault(tier);
  return Math.max(0, Math.min(liveCount, MAX_LOCATIONS[id]) - INCLUDED_LOCATIONS[id]);
}

/** A downgrade from Command needs the locations down to 1 first. /account says so before checkout. */
export function canChangeTier(target: string | null | undefined, liveCount: number): { ok: true } | { ok: false; message: string } {
  const id = tierIdOrDefault(target);
  if (liveCount <= MAX_LOCATIONS[id]) return { ok: true };
  return { ok: false, message: `Remove locations down to ${MAX_LOCATIONS[id]} before you change plans.` };
}

/* ------------------------------------------------------------------ allowance */

export interface ExtraLocationInterval {
  /** When the extra location's quantity was added. */
  readonly from: Date;
  /** When it was removed, or null while it is still on the plan. */
  readonly to: Date | null;
}

export interface Allowance {
  readonly trackingNumbers: number;
  readonly callMinutes: number;
  readonly texts: number;
}

/** When one saved location was on the site: from its first confirmation until its removal. */
export interface LocationSpan {
  readonly position: number;
  readonly from: Date;
  readonly to: Date | null;
}

/**
 * When the tenant had a 4th, and a 5th, location. Extra is a matter of how
 * many are live, not which: with the 2nd removed, the 4th is included. One
 * interval each time a slot fills. Location 1 is always live (it may have no
 * row), so position 1 is not read. A removal and an add at the same instant
 * cancel out. A proposal until approved (#62).
 */
export function extraLocationIntervals(spans: readonly LocationSpan[]): ExtraLocationInterval[] {
  const changes = new Map<number, number>();
  const change = (at: Date, by: number) => changes.set(at.getTime(), (changes.get(at.getTime()) ?? 0) + by);
  for (const s of spans) {
    if (s.position === 1 || (s.to !== null && s.to <= s.from)) continue;
    change(s.from, 1);
    if (s.to !== null) change(s.to, -1);
  }
  const out: ExtraLocationInterval[] = [];
  const open: Array<Date | undefined> = Array.from({ length: MAX_LOCATIONS.command - INCLUDED_LOCATIONS.command });
  let live = 1;
  for (const [time, by] of [...changes].sort((a, b) => a[0] - b[0])) {
    live += by;
    const at = new Date(time);
    for (let slot = 0; slot < open.length; slot += 1) {
      const filled = live > INCLUDED_LOCATIONS.command + slot;
      const from = open[slot];
      if (filled && !from) open[slot] = at;
      else if (!filled && from) {
        out.push({ from, to: at });
        open[slot] = undefined;
      }
    }
  }
  for (const from of open) if (from) out.push({ from, to: null });
  return out;
}

/**
 * The extra allowance the 4th and 5th locations add to one billing period.
 *
 * In plain words: an extra location added partway through a period adds its
 * 500 call minutes and 300 texts in proportion to the part of the period it
 * was on the plan, rounded down to whole minutes and texts. That is the same
 * proportion Stripe prorates its $150 charge by. Removing one partway through
 * keeps the share it earned up to the removal and drops the rest. Tracking
 * numbers are whole: a number is held while the location is on the plan and
 * released when it is removed, so the count is the extra locations on the
 * plan at the end of the period (or now, inside it).
 */
export function extraAllowanceForPeriod(
  intervals: readonly ExtraLocationInterval[],
  period: { readonly start: Date; readonly end: Date },
  now: Date = period.end,
): Allowance {
  const span = period.end.getTime() - period.start.getTime();
  if (!(span > 0)) throw new Error("extraAllowanceForPeriod: the period must have a length");
  let share = 0;
  let numbers = 0;
  const at = Math.min(Math.max(now.getTime(), period.start.getTime()), period.end.getTime());
  for (const i of intervals) {
    const from = Math.max(i.from.getTime(), period.start.getTime());
    const to = Math.min(i.to ? i.to.getTime() : period.end.getTime(), period.end.getTime());
    if (to > from) share += (to - from) / span;
    const heldAt = i.from.getTime() <= at && (i.to === null || i.to.getTime() > at);
    if (heldAt) numbers += EXTRA_LOCATION_ALLOWANCE.trackingNumbers;
  }
  return {
    trackingNumbers: numbers,
    callMinutes: Math.floor(share * EXTRA_LOCATION_ALLOWANCE.callMinutes + 1e-9),
    texts: Math.floor(share * EXTRA_LOCATION_ALLOWANCE.texts + 1e-9),
  };
}

/* ------------------------------------------------------------------ NAP rules */

export type NapIssue =
  | "name_differs_from_business"
  | "service_area_with_street"
  | "storefront_without_street"
  | "mailbox_address"
  | "phone_not_ten_digits";

const MAILBOX = /\b(?:p\.?\s*o\.?\s*box|post\s+office\s+box|pmb|private\s+mailbox|mail\s*box|virtual\s+office)\b/i;

/**
 * Google's chain rules (support.google.com/business/answer/3038177, "Chains &
 * brands" and "Address"): the same business name on every location, with no
 * city or keyword added; a service-area business shows no street address; no
 * mailbox or virtual office, a location must be staffed. The staffed rule is
 * the owner's attestation at confirm; this catches what text can show.
 */
export function napIssues(location: BusinessLocation, businessName: string): NapIssue[] {
  const issues: NapIssue[] = [];
  if (location.displayName.trim() !== businessName.trim()) issues.push("name_differs_from_business");
  if (location.serviceAreaOnly && location.street) issues.push("service_area_with_street");
  if (!location.serviceAreaOnly && !location.street?.trim()) issues.push("storefront_without_street");
  if (location.street && MAILBOX.test(location.street)) issues.push("mailbox_address");
  const digits = location.phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (digits.length !== 10) issues.push("phone_not_ten_digits");
  return issues;
}

export interface ProfileNap {
  readonly name: string;
  readonly street?: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode?: string;
  readonly phone: string;
}

/**
 * QA flag: fields where the location's page would differ from its connected
 * Google Business Profile. Compared after collapsing case, spacing and
 * punctuation, and phones by their ten digits.
 */
export function napDiffersFromProfile(location: BusinessLocation, profile: ProfileNap): Array<keyof ProfileNap> {
  const norm = (v: string | undefined) => (v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const tel = (v: string) => v.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const out: Array<keyof ProfileNap> = [];
  if (norm(location.displayName) !== norm(profile.name)) out.push("name");
  if (!location.serviceAreaOnly && norm(location.street) !== norm(profile.street)) out.push("street");
  if (norm(location.city) !== norm(profile.city)) out.push("city");
  if (norm(location.region) !== norm(profile.region)) out.push("region");
  if (!location.serviceAreaOnly && norm(location.postalCode) !== norm(profile.postalCode)) out.push("postalCode");
  if (tel(location.phone) !== tel(profile.phone)) out.push("phone");
  return out;
}

/** A location page publishes only once its NAP is confirmed and clean. */
export function canPublishLocationPage(location: BusinessLocation, businessName: string): { publishable: boolean; missing: string[] } {
  const missing: string[] = [];
  if (location.status !== "confirmed" || !location.confirmedAt) missing.push("the owner's confirmation of this location's name, address and phone");
  for (const issue of napIssues(location, businessName)) missing.push(issue);
  return { publishable: missing.length === 0, missing };
}

/* ------------------------------------------------------------------ pages */

export function locationPath(location: Pick<BusinessLocation, "slug">): string {
  return `${LOCATION_PATH_PREFIX}${location.slug}`;
}

export type LocationRoute =
  | { kind: "page"; location: BusinessLocation }
  | { kind: "gone" }
  | { kind: "not_found" }
  | { kind: "not_a_location_path" };

/**
 * What `/locations/<slug>` answers. A publishable location is its page. A
 * slug only a removed location held answers 410, so search engines drop it.
 * A draft, an unconfirmed or an unknown slug is 404.
 */
export function resolveLocationPath(locations: readonly BusinessLocation[], businessName: string, path: string): LocationRoute {
  if (!path.startsWith(LOCATION_PATH_PREFIX)) return { kind: "not_a_location_path" };
  const slug = path.slice(LOCATION_PATH_PREFIX.length).replace(/\/+$/, "");
  if (!LOCATION_SLUG.test(slug)) return { kind: "not_found" };
  const current = locations.find((l) => live(l) && l.slug === slug);
  if (current) return canPublishLocationPage(current, businessName).publishable ? { kind: "page", location: current } : { kind: "not_found" };
  return locations.some((l) => l.status === "removed" && l.slug === slug) ? { kind: "gone" } : { kind: "not_found" };
}

/**
 * The locations that get a page, nav entry, sitemap entry and home list row.
 * One location renders as today with no location pages: the pages begin at two.
 */
export function publishedLocations(locations: readonly BusinessLocation[], businessName: string): BusinessLocation[] {
  const out = locations.filter((l) => live(l) && canPublishLocationPage(l, businessName).publishable).sort((a, b) => a.position - b.position);
  return out.length > 1 ? out : [];
}

export function locationSitemapPaths(locations: readonly BusinessLocation[], businessName: string): string[] {
  return publishedLocations(locations, businessName).map(locationPath);
}

const sameTown = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The location a town page links to. We hold no coordinates, so "nearest" is
 * read from what the owner confirmed: a location in that town first, then a
 * location whose service area lists it, by position. Undefined when no
 * published location serves the town.
 */
export function locationForTown(locations: readonly BusinessLocation[], businessName: string, town: string): BusinessLocation | undefined {
  const pub = publishedLocations(locations, businessName);
  return pub.find((l) => sameTown(l.city, town)) ?? pub.find((l) => l.serviceArea.some((t) => sameTown(t, town)));
}

/** The published locations that offer a service, for the service page's list. */
export function locationsOfferingService(locations: readonly BusinessLocation[], businessName: string, service: string): BusinessLocation[] {
  return publishedLocations(locations, businessName).filter((l) => l.services.some((s) => sameTown(s, service)));
}
