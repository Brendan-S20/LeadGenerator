import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { loadProspect } from "@/app/_lib/sites/store";
import { BusinessLocation, LOCATION_PATH_PREFIX, LOCATION_SLUG, implicitLocation, publishedLocations } from "@/lib/locations";
import { locationPageBody } from "@/lib/locations/render";
import type { BusinessFacts } from "@/lib/schemas/site";
import { LOCATIONS_LIVE } from "./flag";
import { locationsPlanAllows } from "./owner";
import { locationsStore, type LocationsStore } from "./store";

/**
 * Issue #71: the public page for each location of a Command site,
 * `/locations/<slug>`, built per request inside the home page's chrome from
 * `locationPageBody` and gated by `canPublishLocationPage` (through
 * `publishedLocations`).
 *
 * WHILE `LOCATIONS_LIVE` IS FALSE every call answers null before any read:
 * the tenant route carries on exactly as for an unknown path (the page 404),
 * and nothing here reads the subscription, the facts, `business_locations`
 * or `gbp_connections`. With the flag on, a store read that fails (a
 * misconfigured backend, a timeout) is answered as the same 404, never an
 * error page. 0044 was applied on Nov 9, 2026; with 0 rows a tenant has one
 * implicit location, so no location page exists.
 *
 * Pages begin at two: a tenant with one publishable location has no location
 * page. Only Command on an active or past-due plan has a second location
 * (`locationsPlanAllows`, `canAddLocation`). The page shows no street (the
 * owner's second location is a service-area location with none; location 1's
 * street is left off the location page too), no Google profile id and no
 * price. No structured data, sitemap entry or 410 is served from here.
 * Nothing here calls Twilio, Google, email or text.
 */

export interface LocationServeDeps {
  readonly enabled: boolean;
  readonly store: () => LocationsStore;
  subscription(slug: string): Promise<Pick<SubscriptionRecord, "state" | "tier">>;
  facts(slug: string): Promise<BusinessFacts | null>;
}

export function defaultLocationServeDeps(): LocationServeDeps {
  return {
    enabled: LOCATIONS_LIVE,
    store: locationsStore,
    subscription: (slug) => loadSubscription(slug),
    facts: async (slug) => (await loadProspect(slug))?.facts ?? null,
  };
}

let override: LocationServeDeps | undefined;
/** Tests only. `undefined` restores the real deps. */
export function setLocationServeDepsForTests(deps: LocationServeDeps | undefined): void {
  override = deps;
}
const depsOf = () => override ?? defaultLocationServeDeps();

/**
 * Location 1's NAP is the business facts the site already serves; the owner
 * confirmed them before the site went live, so it carries this stamp rather
 * than a row's. Location 2 and later carry the owner's own confirmation.
 */
export const SITE_FACTS_CONFIRMATION = "site-facts";

/** The tenant's locations in position order: location 1 from the facts, then the saved rows after it. */
export function publicLocations(rows: readonly BusinessLocation[], facts: BusinessFacts): BusinessLocation[] {
  const implicit = implicitLocation(facts);
  if (!implicit) return [];
  const main: BusinessLocation = { ...implicit, confirmedAt: SITE_FACTS_CONFIRMATION };
  const rest = rows.filter((r) => r.position > 1 && r.status !== "removed");
  return [main, ...rest].sort((a, b) => a.position - b.position);
}

/** The slug in `/locations/<slug>`, or null for any other path. */
export function locationSlugOf(path: string): string | null {
  if (!path.startsWith(LOCATION_PATH_PREFIX)) return null;
  const slug = path.slice(LOCATION_PATH_PREFIX.length).replace(/\/+$/, "");
  return LOCATION_SLUG.test(slug) ? slug : null;
}

const MAIN_OPEN = '<main id="main">';

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Every `+1` link and shown copy of `from` becomes `to`. Unchanged unless both are US numbers that differ. */
function withPhone(html: string, from: string | undefined, to: string): string {
  const ten = (phone: string) => phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (!from || ten(from).length !== 10 || ten(to).length !== 10 || ten(from) === ten(to)) return html;
  return html.split(`+1${ten(from)}`).join(`+1${ten(to)}`).split(esc(from)).join(esc(to));
}

/**
 * The location body inside the home page's chrome, with its own title,
 * description and canonical path, and no structured data. `streets` (the
 * main location's, from the facts) are taken out of the chrome too, so the
 * footer's address shows the town and state only on a location page.
 * `mainPhone` (the facts') is swapped for the location's own in the chrome, so
 * the header and call bar dial this location (issue #474).
 */
export function locationDocument(home: string, location: BusinessLocation, streets: readonly string[] = [], mainPhone?: string): string | null {
  const open = home.indexOf(MAIN_OPEN);
  const close = home.indexOf("</main>", open);
  if (open === -1 || close === -1 || !home.includes("</head>") || !/<title>[\s\S]*?<\/title>/.test(home)) return null;
  // No street on a location page: the town and state stand for the address, and no map link is drawn.
  const shown: BusinessLocation = { ...location, street: undefined, gbpLocationId: undefined };
  const chrome = (part: string) => withPhone(part, mainPhone, location.phone);
  let out = `${chrome(home.slice(0, open))}${MAIN_OPEN}\n${locationPageBody(shown)}\n</main>${chrome(home.slice(close + "</main>".length))}`;
  const title = `${location.displayName} in ${location.city}, ${location.region}`;
  out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
  out = out.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(`${title}. Call ${location.phone}.`)}">`);
  out = out.replace(/<link rel="canonical" href="([^"]*)">/, (_w, href: string) => `<link rel="canonical" href="${href.replace(/\/$/, "")}${LOCATION_PATH_PREFIX}${esc(location.slug)}">`);
  out = out.replace(/\n?<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "");
  out = out.replace(/<a [^>]*href="https:\/\/www\.google\.com\/maps[^"]*"[^>]*>[\s\S]*?<\/a>/g, "");
  for (const street of streets.map((s) => s.trim()).filter((s) => s.length > 0)) out = out.split(`${esc(street)}<br>`).join("").split(esc(street)).join("");
  return out.replace(/\n?<aside class="ownerblock"[\s\S]*?<\/aside>/, "");
}

export type LocationServe = { readonly kind: "page"; readonly html: string } | { readonly kind: "not_found" };

/**
 * The answer for `path`, or null when the caller should carry on as for any
 * other path: the flag is off (checked first, before any read), or the path
 * is not a location path. A read that fails answers not_found, so production
 * never shows an error page for a failed read.
 */
export async function serveLocationPage(slug: string, path: string, home: string, deps: LocationServeDeps = depsOf()): Promise<LocationServe | null> {
  if (!deps.enabled) return null;
  const want = locationSlugOf(path);
  if (want === null) return path.startsWith(LOCATION_PATH_PREFIX) ? { kind: "not_found" } : null;
  try {
    if (!locationsPlanAllows(await deps.subscription(slug))) return { kind: "not_found" };
    const facts = await deps.facts(slug);
    if (!facts) return { kind: "not_found" };
    const rows = await deps.store().list(slug);
    const location = publishedLocations(publicLocations(rows, facts), facts.displayName).find((l) => l.slug === want);
    if (!location) return { kind: "not_found" };
    const html = locationDocument(home, location, facts.street ? [facts.street] : [], facts.phone);
    return html === null ? { kind: "not_found" } : { kind: "page", html };
  } catch {
    return { kind: "not_found" };
  }
}
