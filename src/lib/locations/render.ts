import type { BusinessFacts } from "@/lib/schemas/site";
import type { PackId } from "@/lib/industry/packs";
import { schemaOrgBusinessType } from "@/lib/pipeline/dress";
import { formatHours, hoursInWeekOrder } from "@/lib/render/html";
import { locationPath, type BusinessLocation } from "./index";

/**
 * Issue #71: structured data and markup for location pages. Built only from
 * the location's confirmed row and the tenant's confirmed facts (INV-9): a
 * page states no hours, phone or address the owner did not confirm.
 *
 * Schema shape, per the issue: the home page carries an Organization with its
 * own `@id` and a `subOrganization` list of the locations; each location page
 * carries a LocalBusiness of the trade subtype with its own `@id`, address or
 * `areaServed`, telephone, openingHoursSpecification and `parentOrganization`
 * pointing at the home `@id`.
 */

export function organizationId(siteUrl: string): string {
  return `${siteUrl}/#organization`;
}

export function locationId(siteUrl: string, location: Pick<BusinessLocation, "slug">): string {
  return `${siteUrl}${locationPath(location)}#business`;
}

const DAY_SCHEMA: Record<string, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/**
 * openingHoursSpecification from stored hours. Only the unambiguous 24 hour
 * `H:MM-H:MM` shape becomes structured data; anything else ("by appointment")
 * is left off the markup rather than guessed, and still shows on the page.
 */
export function openingHoursSpecification(hours: Record<string, string> | undefined): Array<Record<string, string>> {
  if (!hours) return [];
  const out: Array<Record<string, string>> = [];
  const range = /^(\d{1,2}):(\d{2})\s*(?:-|\u2013|to)\s*(\d{1,2}):(\d{2})$/i;
  for (const [day, value] of hoursInWeekOrder(hours)) {
    const dayOfWeek = DAY_SCHEMA[day.toLowerCase().slice(0, 3)];
    if (!dayOfWeek) continue;
    for (const part of value.split(/\s*,\s*/)) {
      const m = range.exec(part.trim());
      if (!m) continue;
      const pad = (h: string, mm: string) => `${h.padStart(2, "0")}:${mm}`;
      out.push({ "@type": "OpeningHoursSpecification", dayOfWeek, opens: pad(m[1]!, m[2]!), closes: pad(m[3]!, m[4]!) });
    }
  }
  return out;
}

export function locationJsonLd(location: BusinessLocation, facts: BusinessFacts, packId: PackId, siteUrl: string): Record<string, unknown> {
  const json: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": schemaOrgBusinessType(facts, packId),
    "@id": locationId(siteUrl, location),
    name: location.displayName,
    url: `${siteUrl}${locationPath(location)}`,
    telephone: location.phone,
    parentOrganization: { "@id": organizationId(siteUrl) },
  };
  if (location.serviceAreaOnly) {
    const towns = location.serviceArea.length > 0 ? location.serviceArea : [location.city];
    json.areaServed = towns.map((name) => ({ "@type": "Place", name }));
  } else {
    json.address = {
      "@type": "PostalAddress",
      streetAddress: location.street,
      addressLocality: location.city,
      addressRegion: location.region,
      ...(location.postalCode ? { postalCode: location.postalCode } : {}),
      addressCountry: "US",
    };
    if (location.serviceArea.length > 0) json.areaServed = location.serviceArea.map((name) => ({ "@type": "Place", name }));
  }
  const spec = openingHoursSpecification(location.hours);
  if (spec.length > 0) json.openingHoursSpecification = spec;
  return json;
}

export function organizationJsonLd(facts: BusinessFacts, locations: readonly BusinessLocation[], siteUrl: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": organizationId(siteUrl),
    name: facts.displayName,
    legalName: facts.legalName,
    url: siteUrl,
    subOrganization: locations.map((l) => ({
      "@id": locationId(siteUrl, l),
      name: l.displayName,
      url: `${siteUrl}${locationPath(l)}`,
    })),
  };
}

/* ------------------------------------------------------------------ markup */

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/** The address line, or the town and state for a service-area location (no street, per Google's rule). */
export function addressLine(location: BusinessLocation): string {
  const town = `${location.city}, ${location.region}${location.postalCode && !location.serviceAreaOnly ? ` ${location.postalCode}` : ""}`;
  return location.serviceAreaOnly || !location.street ? town : `${location.street}, ${town}`;
}

/** A link that opens the address in a map app. A link, never an embed, and never for a service-area location. */
export function mapLink(location: BusinessLocation): string | null {
  if (location.serviceAreaOnly || !location.street) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressLine(location))}`;
}

/** The body of one location page: NAP, hours, service area, services, map link. */
export function locationPageBody(location: BusinessLocation): string {
  const parts: string[] = [];
  parts.push(`<section class="location" aria-labelledby="loc-h"><h1 id="loc-h">${esc(location.displayName)} in ${esc(location.city)}</h1>`);
  parts.push(`<p class="nap"><span class="nap-address">${esc(addressLine(location))}</span><br><a class="nap-phone" href="${esc(telHref(location.phone))}">${esc(location.phone)}</a></p>`);
  const map = mapLink(location);
  if (map) parts.push(`<p><a href="${esc(map)}" rel="noopener">Get directions</a></p>`);
  if (location.serviceAreaOnly) parts.push(`<p>We come to you. This location has no storefront.</p>`);
  if (location.hours && Object.keys(location.hours).length > 0) {
    const rows = hoursInWeekOrder(location.hours)
      .map(([day, value]) => `<tr><th scope="row">${esc(DAY_SCHEMA[day.toLowerCase().slice(0, 3)] ?? day)}</th><td>${esc(formatHours(value))}</td></tr>`)
      .join("");
    parts.push(`<h2>Hours</h2><table class="hours">${rows}</table>`);
  }
  if (location.serviceArea.length > 0) parts.push(`<h2>Towns we serve from here</h2><ul>${location.serviceArea.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`);
  if (location.services.length > 0) parts.push(`<h2>Services at this location</h2><ul>${location.services.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>`);
  parts.push(`</section>`);
  return parts.join("");
}

/** The home page's list of every published location with its NAP. Empty for a single-location tenant. */
export function homeLocationsList(locations: readonly BusinessLocation[]): string {
  if (locations.length < 2) return "";
  const items = locations
    .map(
      (l) =>
        `<li><a href="${esc(locationPath(l))}">${esc(l.city)}</a><br><span>${esc(addressLine(l))}</span><br><a href="${esc(telHref(l.phone))}">${esc(l.phone)}</a></li>`,
    )
    .join("");
  return `<section class="locations" aria-labelledby="locs-h"><h2 id="locs-h">Our locations</h2><ul>${items}</ul></section>`;
}
