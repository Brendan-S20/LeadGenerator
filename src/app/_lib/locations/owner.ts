import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { BusinessLocation, canAddLocation, implicitLocation, locationSlug, ADD_LOCATION_COPY } from "@/lib/locations";
import type { BusinessFacts } from "@/lib/schemas/site";
import { LOCATIONS_LIVE } from "./flag";
import { locationsStore, type LocationsStore } from "./store";

/**
 * Issue #71: the owner's side of a second location, in /account.
 *
 * Location 1 is the business facts the owner already confirmed (the implicit
 * location); only its Google profile id can be saved here. Location 2 is a
 * saved row: its own name, city, state, phone and optional profile id. It is
 * a service-area location with no street, so no street is asked for, stored
 * or shown. The phone is that location's tracking number slot: nothing here
 * buys, provisions or calls a number. The profile id is what the owner types;
 * nothing here calls Google or fills it.
 *
 * Every rule is checked on the server: the flag first (false: refuse before
 * any read), the plan (Command on an active or past-due plan;
 * `canAddLocation` keeps Foundation and Growth at one), then the input.
 */

type Sub = Pick<SubscriptionRecord, "state" | "tier">;

export interface OwnerLocationsDeps {
  /** Tests only. Production reads `LOCATIONS_LIVE`. */
  readonly enabled?: boolean;
  /** Tests only. Production reads `locationsStore()`. */
  readonly store?: LocationsStore;
  readonly now?: () => Date;
}

export interface OwnerLocationItem {
  readonly position: number;
  readonly displayName: string;
  readonly city: string;
  readonly region: string;
  readonly phone: string;
  readonly gbpLocationId: string | null;
}

export type OwnerLocationsView =
  | { kind: "hidden" }
  | { kind: "single"; line: string }
  | { kind: "unavailable" }
  | { kind: "command"; locations: OwnerLocationItem[]; canAddSecond: boolean; defaultRegion: string; businessName: string };

export type LocationsMessageCode =
  | "saved"
  | "profile_saved"
  | "off"
  | "plan"
  | "no_main"
  | "invalid"
  | "phone"
  | "same_phone"
  | "profile"
  | "same_profile"
  | "error";

const enabledOf = (deps: OwnerLocationsDeps) => deps.enabled ?? LOCATIONS_LIVE;
const storeOf = (deps: OwnerLocationsDeps) => deps.store ?? locationsStore();
const nowOf = (deps: OwnerLocationsDeps) => (deps.now ?? (() => new Date()))();

const paid = (s: Sub) => s.state === "active" || s.state === "past_due";

/** Command, on an active or past-due plan. */
export function locationsPlanAllows(subscription: Sub): boolean {
  return paid(subscription) && subscription.tier === "command";
}

/** Ten digits, after an optional leading 1. Null when it is not a US number. */
export function tenDigits(phone: string): string | null {
  const d = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? d : null;
}

/**
 * A Business Profile location id as Google's API names it, `locations/<digits>`,
 * or the bare digits. Never a Places id (ADR-0011): those are not digits.
 * Empty is no id. Undefined when the text is not an id.
 */
export function profileIdOf(raw: string): string | null | undefined {
  const t = raw.trim();
  if (t === "") return null;
  const m = /^(?:locations\/)?(\d{6,30})$/.exec(t);
  return m ? `locations/${m[1]}` : undefined;
}

function itemOf(l: BusinessLocation): OwnerLocationItem {
  return { position: l.position, displayName: l.displayName, city: l.city, region: l.region, phone: l.phone, gbpLocationId: l.gbpLocationId ?? null };
}

/** Location 1 from the facts, with the profile id saved on row 1 if any. Null when the facts make none. */
function mainOf(rows: readonly BusinessLocation[], facts: BusinessFacts): BusinessLocation | null {
  const implicit = implicitLocation(facts);
  if (!implicit) return null;
  const saved = rows.find((r) => r.position === 1 && r.status !== "removed");
  return saved?.gbpLocationId ? { ...implicit, gbpLocationId: saved.gbpLocationId } : implicit;
}

const secondOf = (rows: readonly BusinessLocation[]) => rows.find((r) => r.position === 2 && r.status !== "removed") ?? null;

export async function ownerLocationsView(
  slug: string,
  subscription: Sub,
  facts: BusinessFacts | null | undefined,
  deps: OwnerLocationsDeps = {},
): Promise<OwnerLocationsView> {
  if (!enabledOf(deps) || !paid(subscription)) return { kind: "hidden" };
  if (!locationsPlanAllows(subscription)) return { kind: "single", line: ADD_LOCATION_COPY.commandOnly };
  if (!facts) return { kind: "unavailable" };
  try {
    const rows = await storeOf(deps).list(slug);
    const main = mainOf(rows, facts);
    if (!main) return { kind: "unavailable" };
    const second = secondOf(rows);
    const locations = second ? [itemOf(main), itemOf(second)] : [itemOf(main)];
    return {
      kind: "command",
      locations,
      canAddSecond: second !== null || canAddLocation(subscription.tier, 1).ok,
      defaultRegion: main.region,
      businessName: facts.displayName,
    };
  } catch {
    return { kind: "unavailable" };
  }
}

export interface SecondLocationInput {
  readonly displayName: string;
  readonly city: string;
  readonly region: string;
  readonly phone: string;
  readonly gbpLocationId: string;
  readonly userId: string;
}

/**
 * A saved location's name after location 1, or null: none saved, or the flag
 * off (read nothing). For the Business Profile steps (issue #474).
 */
export async function savedLocationName(slug: string, position: number, deps: OwnerLocationsDeps = {}): Promise<string | null> {
  if (!enabledOf(deps)) return null;
  const row = (await storeOf(deps).list(slug)).find((l) => l.position === position && l.status !== "removed");
  return row?.displayName.trim() || null;
}

/** Add or change location 2. */
export async function saveSecondLocation(
  slug: string,
  subscription: Sub,
  facts: BusinessFacts | null | undefined,
  input: SecondLocationInput,
  deps: OwnerLocationsDeps = {},
): Promise<LocationsMessageCode> {
  if (!enabledOf(deps)) return "off";
  if (!locationsPlanAllows(subscription)) return "plan";
  if (!facts) return "no_main";
  try {
    const store = storeOf(deps);
    const rows = await store.list(slug);
    const main = mainOf(rows, facts);
    if (!main) return "no_main";
    const existing = secondOf(rows);
    if (!existing && !canAddLocation(subscription.tier, 1).ok) return "plan";

    const phone = tenDigits(input.phone);
    if (!phone) return "phone";
    if (phone === tenDigits(main.phone)) return "same_phone";
    const profile = profileIdOf(input.gbpLocationId);
    if (profile === undefined) return "profile";
    if (profile !== null && profile === main.gbpLocationId) return "same_profile";

    const city = input.city.trim();
    const parsed = BusinessLocation.safeParse({
      id: existing?.id ?? `loc:${slug}:2`,
      tenantId: facts.tenantId,
      position: 2,
      slug: locationSlug(city || "location", [main.slug]),
      displayName: input.displayName.trim() || facts.displayName,
      serviceAreaOnly: true,
      city,
      region: input.region.trim().toUpperCase(),
      phone: `(${phone.slice(0, 3)}) ${phone.slice(3, 6)}-${phone.slice(6)}`,
      serviceArea: existing?.serviceArea ?? (city ? [city] : []),
      services: existing?.services ?? facts.services.map((s) => s.name),
      ...(profile ? { gbpLocationId: profile } : {}),
      status: "confirmed",
      confirmedBy: input.userId,
      confirmedAt: nowOf(deps).toISOString(),
    });
    if (!parsed.success) return "invalid";
    await store.put(slug, parsed.data);
    return "saved";
  } catch {
    return "error";
  }
}

/** Save (or clear) location 1's Google profile id. The rest of location 1 stays the business facts. */
export async function saveMainProfileId(
  slug: string,
  subscription: Sub,
  facts: BusinessFacts | null | undefined,
  input: { readonly gbpLocationId: string; readonly userId: string },
  deps: OwnerLocationsDeps = {},
): Promise<LocationsMessageCode> {
  if (!enabledOf(deps)) return "off";
  if (!locationsPlanAllows(subscription)) return "plan";
  if (!facts) return "no_main";
  try {
    const store = storeOf(deps);
    const rows = await store.list(slug);
    const implicit = implicitLocation(facts);
    if (!implicit) return "no_main";
    const profile = profileIdOf(input.gbpLocationId);
    if (profile === undefined) return "profile";
    if (profile !== null && profile === secondOf(rows)?.gbpLocationId) return "same_profile";
    const { gbpLocationId: _drop, ...base } = implicit;
    void _drop;
    await store.put(slug, {
      ...base,
      id: `loc:${slug}:1`,
      ...(profile ? { gbpLocationId: profile } : {}),
      confirmedBy: input.userId,
      confirmedAt: nowOf(deps).toISOString(),
    });
    return "profile_saved";
  } catch {
    return "error";
  }
}

export const LOCATIONS_MESSAGES: Readonly<Record<LocationsMessageCode, { tone: "ok" | "error"; line: string }>> = {
  saved: { tone: "ok", line: "Location 2 is saved." },
  profile_saved: { tone: "ok", line: "Location 1's Google profile id is saved." },
  off: { tone: "error", line: "Locations can't be changed right now." },
  plan: { tone: "error", line: ADD_LOCATION_COPY.commandOnly },
  no_main: { tone: "error", line: "Confirm your business's city, state and phone first." },
  invalid: { tone: "error", line: "Check the name, city and state, then save again." },
  phone: { tone: "error", line: "Enter a 10 digit phone number for this location." },
  same_phone: { tone: "error", line: "Each location needs its own phone number." },
  profile: { tone: "error", line: "That isn't a Google Business Profile location id. It looks like locations/1234567890." },
  same_profile: { tone: "error", line: "Each location needs its own Google profile." },
  error: { tone: "error", line: "Your locations can't be saved right now. Try again in a minute." },
};

export function locationsMessage(code: string | undefined): { tone: "ok" | "error"; line: string } | undefined {
  return code && Object.hasOwn(LOCATIONS_MESSAGES, code) ? LOCATIONS_MESSAGES[code as LocationsMessageCode] : undefined;
}
