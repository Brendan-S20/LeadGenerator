import { unsupportedOffers } from "@/lib/industry/offers";
import { localBusinessJsonLd } from "@/lib/pipeline/dress";
import type { DirectoryCandidate, DirectoryFacts } from "@/lib/providers/db/directory";
import { BusinessFacts } from "@/lib/schemas/site";
import { canonicalUrl } from "@/app/_lib/page-meta";
import { DIRECTORY_BASE_PATH } from "./brand";
import { citySlug, directoryTrade } from "./trades";

/**
 * Issue #125, ADR-0048: a directory profile, built from the tenant's confirmed
 * facts (business_facts) and nothing else (ADR-0003, INV-9). Photos are not
 * shown in Phase 1: only owner uploads or generated images may be, and the
 * gallery read is not wired here yet.
 *
 * Every free-text fact that reaches the page (a service description) goes
 * through the claims gate, `unsupportedOffers`, against the same record; a
 * string the record does not back is dropped, not rewritten. Names, places,
 * hours and licence lines are shown as the owner confirmed them.
 *
 * No rating, review count or AggregateRating appears in Phase 1: directory
 * reviews do not exist yet, and no third-party review data is ever read.
 */

export interface DirectoryProfile {
  readonly slug: string;
  readonly name: string;
  readonly trade: { readonly id: string; readonly label: string };
  readonly city: string | null;
  readonly region: string | null;
  readonly place: string | null;
  readonly phone: string | null;
  readonly serviceArea: readonly string[];
  readonly hours: readonly { readonly day: string; readonly time: string }[];
  readonly services: readonly { readonly name: string; readonly description: string | null }[];
  readonly licenses: readonly string[];
  readonly yearFounded: number | null;
  /** The tenant's own site, linked out from the profile. */
  readonly siteUrl: string;
  /** This profile's own URL: the profile is its own canonical (Brendan, 2026-11-09). */
  readonly canonical: string;
  readonly path: string;
}

export function profilePath(slug: string): string {
  return `${DIRECTORY_BASE_PATH}/b/${slug}`;
}

export function tradePath(trade: string): string {
  return `${DIRECTORY_BASE_PATH}/${trade}`;
}

export function tradeCityPath(trade: string, city: string): string {
  return `${DIRECTORY_BASE_PATH}/${trade}/${citySlug(city)}`;
}

/** The tenant's published address on the product root. The profile links here. */
export function tenantSiteUrl(slug: string, root: string = process.env.TENANT_ROOT_DOMAIN ?? "customerready.app"): string {
  return `https://${slug}.${root}/`;
}

const ZERO_UUID = "00000000-0000-4000-8000-000000000000";

/**
 * The facts as the claims gate reads them. Only the fields the directory read
 * are present, so anything a description claims beyond them is unsupported:
 * the safe direction.
 */
export function gateFacts(facts: DirectoryFacts): BusinessFacts | null {
  const parsed = BusinessFacts.safeParse({
    tenantId: ZERO_UUID,
    legalName: facts.displayName,
    displayName: facts.displayName,
    ...(facts.phone ? { phone: facts.phone } : {}),
    ...(facts.city ? { city: facts.city } : {}),
    ...(facts.region ? { region: facts.region } : {}),
    ...(facts.postalCode ? { postalCode: facts.postalCode } : {}),
    serviceArea: [...facts.serviceArea],
    ...(facts.hours ? { hours: { ...facts.hours } } : {}),
    services: facts.services.map((s) => ({ name: s.name, ...(s.description ? { description: s.description } : {}) })),
    licenses: facts.licenses.map((l) => ({ kind: l.kind, ...(l.number ? { number: l.number } : {}) })),
    ...(facts.yearFounded ? { yearFounded: facts.yearFounded } : {}),
  });
  return parsed.success ? parsed.data : null;
}

/** True when the record backs every claim in `text` (the claims gate, src/lib/industry/offers.ts). */
export function passesClaimsGate(text: string, facts: BusinessFacts, now: Date = new Date()): boolean {
  return unsupportedOffers(text, facts, now).length === 0;
}

const DAY_ORDER = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

function hoursList(hours: Readonly<Record<string, string>> | null): { day: string; time: string }[] {
  if (!hours) return [];
  const rank = (d: string) => {
    const i = DAY_ORDER.findIndex((name) => d.toLowerCase().startsWith(name.slice(0, 3)));
    return i === -1 ? 99 : i;
  };
  return Object.entries(hours)
    .filter(([day, time]) => day.trim() !== "" && typeof time === "string" && time.trim() !== "")
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([day, time]) => ({ day: day.charAt(0).toUpperCase() + day.slice(1), time }));
}

export function placeLine(city: string | null, region: string | null): string | null {
  if (city && region) return `${city}, ${region}`;
  return city ?? region ?? null;
}

/** The profile for a listed candidate, or null when the record cannot be read as facts. */
export function buildProfile(candidate: DirectoryCandidate, now: Date = new Date()): DirectoryProfile | null {
  const facts = candidate.facts;
  const trade = directoryTrade(candidate.listing.trade);
  if (!facts || !trade) return null;
  const gate = gateFacts(facts);
  if (!gate) return null;
  const slug = candidate.listing.slug;
  const path = profilePath(slug);
  return {
    slug,
    name: facts.displayName,
    trade: { id: trade.id, label: trade.label },
    city: facts.city,
    region: facts.region,
    place: placeLine(facts.city, facts.region),
    phone: facts.phone,
    serviceArea: facts.serviceArea.filter((a) => a.trim() !== ""),
    hours: hoursList(facts.hours),
    services: facts.services
      .filter((s) => s.name.trim() !== "" && passesClaimsGate(s.name, gate, now))
      .map((s) => ({ name: s.name, description: s.description && passesClaimsGate(s.description, gate, now) ? s.description : null })),
    licenses: facts.licenses.filter((l) => l.kind.trim() !== "").map((l) => (l.number ? `${l.kind} ${l.number}` : l.kind)),
    yearFounded: facts.yearFounded,
    siteUrl: tenantSiteUrl(slug),
    canonical: canonicalUrl(path),
    path,
  };
}

/**
 * schema.org for the profile: the LocalBusiness subtype `dress.ts` backs for
 * the trade's pack, built from the same confirmed facts. `url` is the
 * tenant's own site; `@id` and `mainEntityOfPage` are this profile. No
 * `legalName` (the directory does not read it) and no AggregateRating: there
 * are no directory reviews in Phase 1.
 */
export function profileJsonLd(profile: DirectoryProfile, candidate: DirectoryCandidate): Record<string, unknown> | null {
  const trade = directoryTrade(candidate.listing.trade);
  const gate = candidate.facts ? gateFacts(candidate.facts) : null;
  if (!trade || !gate) return null;
  const json = localBusinessJsonLd({ ...gate, services: profile.services.map((s) => ({ name: s.name, ...(s.description ? { description: s.description } : {}) })) }, profile.siteUrl, trade.pack);
  delete json.legalName;
  return { ...json, "@id": `${profile.canonical}#business`, mainEntityOfPage: profile.canonical };
}

/**
 * JSON for a `<script type="application/ld+json">` body. `<` is escaped so a
 * fact holding `</script>` cannot close the element.
 */
export function jsonLdScript(value: Record<string, unknown>): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}
