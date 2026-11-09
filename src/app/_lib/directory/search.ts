import type { DirectoryCandidate } from "@/lib/providers/db/directory";
import { buildProfile, type DirectoryProfile } from "./profile";
import { CITY_SLUG, citySlug, isDirectoryTrade, ZIP } from "./trades";

/**
 * Issue #125: search by trade and by city or ZIP, over listed tenants only.
 * A business matches a place when its confirmed city, postal code or service
 * area names it. Results are alphabetical by name: no ranking signal, no paid
 * placement, and nothing a business can buy moves it up.
 */

export interface DirectoryQuery {
  /** A trade id, or null for every trade. */
  readonly trade: string | null;
  /** A city slug (`ann-arbor`) or a five-digit ZIP, or null for everywhere. */
  readonly place: string | null;
}

export const QUERY_MAX = 80;

/** Parses the search form's raw values. Unknown trades and unreadable places become null, never an error. */
export function parseQuery(raw: { trade?: unknown; place?: unknown }): DirectoryQuery {
  const trade = typeof raw.trade === "string" && isDirectoryTrade(raw.trade) ? raw.trade : null;
  let place: string | null = null;
  if (typeof raw.place === "string") {
    const text = raw.place.slice(0, QUERY_MAX).trim();
    const zip = text.match(/^\d{5}/)?.[0];
    if (zip && ZIP.test(zip)) place = zip;
    else {
      // "Ann Arbor, MI" and "ann-arbor" both read as the city.
      const slug = citySlug(text.split(",")[0] ?? "");
      place = slug !== "" && CITY_SLUG.test(slug) ? slug : null;
    }
  }
  return { trade, place };
}

function placeMatches(candidate: DirectoryCandidate, place: string): boolean {
  const facts = candidate.facts;
  if (!facts) return false;
  if (ZIP.test(place)) {
    return facts.postalCode?.trim().slice(0, 5) === place || facts.serviceArea.some((a) => a.trim() === place);
  }
  const names = [facts.city, ...facts.serviceArea].filter((n): n is string => typeof n === "string" && n.trim() !== "");
  return names.some((n) => citySlug(n.split(",")[0] ?? "") === place);
}

export function matches(candidate: DirectoryCandidate, query: DirectoryQuery): boolean {
  if (query.trade !== null && candidate.listing.trade !== query.trade) return false;
  if (query.place !== null && !placeMatches(candidate, query.place)) return false;
  return true;
}

/** The profiles for `query`, alphabetical, from candidates already checked as listed. */
export function search(listed: readonly DirectoryCandidate[], query: DirectoryQuery, now: Date = new Date()): DirectoryProfile[] {
  return listed
    .filter((c) => matches(c, query))
    .map((c) => buildProfile(c, now))
    .filter((p): p is DirectoryProfile => p !== null)
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.slug.localeCompare(b.slug));
}

/** The cities with at least one listed business for a trade, for the trade page's links. */
export function citiesFor(listed: readonly DirectoryCandidate[], trade: string): { slug: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const c of listed) {
    if (c.listing.trade !== trade || !c.facts?.city) continue;
    const slug = citySlug(c.facts.city);
    if (slug !== "" && !seen.has(slug)) seen.set(slug, c.facts.city);
  }
  return [...seen.entries()].map(([slug, name]) => ({ slug, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The display name for a city slug, from the listed records, or null when no listed business names it. */
export function cityName(listed: readonly DirectoryCandidate[], slug: string): string | null {
  for (const c of listed) {
    const names = [c.facts?.city, ...(c.facts?.serviceArea ?? [])];
    for (const n of names) if (n && citySlug(n.split(",")[0] ?? "") === slug) return (n.split(",")[0] ?? n).trim();
  }
  return null;
}
