/**
 * The Places suggestion type. INV-21, ADR-0011.
 *
 * A suggestion answers one question, which of these candidates is you. It is
 * fetched inside the request that displays it, rendered with attribution, and
 * dropped when the request ends. The only value in it that may outlive the
 * request is the place id, and the only way to get the place id out is
 * `placeIdOf`, which is a deliberate act a reviewer can grep for.
 *
 * The type is built to make the wrong thing hard rather than to document it:
 *
 * 1. A brand on a symbol key that this module does not export, so no other file
 *    can name the type's shape or construct a value that satisfies it.
 * 2. The place id lives on a symbol key too, so `insert({ place_id: s.placeId })`
 *    does not compile. `placeIdOf(s)` is the one exit.
 * 3. Every readable value is a `ShownText` wrapper, not a `string`, so a
 *    suggestion's name cannot be handed to a parameter typed `string` and a
 *    suggestion cannot be assigned to a facts-shaped record by accident, even
 *    when the field names happen to match.
 * 4. It is an `interface` with no index signature, so it is not assignable to
 *    `Record<string, unknown>`, which is the shape most generic persistence
 *    helpers take.
 * 5. `toJSON` throws. `JSON.stringify` is how a value reaches a log line, a
 *    fixture, a cache entry, a request body, or a Server to Client Component
 *    prop, and every one of those is forbidden here.
 *
 * None of this stops a determined caller from reading `.text` and writing it
 * down. It stops the accident, which is the failure mode that actually happens.
 */

declare const suggestionBrand: unique symbol;
declare const shownTextBrand: unique symbol;

/** Not exported. The place id is reachable only through `placeIdOf`. */
const PLACE_ID: unique symbol = Symbol("northlight.places.placeId");

/**
 * A value that may be shown to the customer on the screen that fetched it, and
 * that may not be stored, hashed, logged, or copied into a form field by us.
 * Read `.text` to render it.
 */
export interface ShownText {
  readonly [shownTextBrand]: true;
  readonly text: string;
}

/** Where a suggestion came from. Drives what the screen must say next to it. */
export type SuggestionOrigin = "google_places" | "fake";

/** Business status as Places (New) spells it. Identity disambiguation only. */
export type PlaceBusinessStatus =
  | "BUSINESS_STATUS_UNSPECIFIED"
  | "OPERATIONAL"
  | "CLOSED_TEMPORARILY"
  | "CLOSED_PERMANENTLY"
  | "FUTURE_OPENING";

/** A third-party data provider credit carried in the Places response. */
export interface ProviderCredit {
  readonly name: string;
  readonly uri: string | null;
}

/**
 * Everything the confirmation screen needs to attribute the panel correctly.
 * INV-21, display duties.
 *
 * `requiredMark` is the exact, unlocalized text the Places policy requires when
 * the Google Maps logo is not used: "Google Maps", Roboto, 12sp to 16sp, in
 * white, `#1F1F1F` or `#5E5E5E`, not wrapped, `translate="no"`. It is null for
 * fake data, because putting Google's mark on data Google never sent is a false
 * attribution, which is its own problem rather than a smaller version of this
 * one. A screen that renders a suggestion with `requiredMark === null` must say
 * plainly that the data is sample data, which is what `sampleDataNotice` is for.
 *
 * `providerCredits` are the response's own `attributions`. The policy requires
 * them next to the content they belong to, so the adapter carries them rather
 * than leaving the screen to invent them.
 */
export interface SuggestionAttribution {
  readonly origin: SuggestionOrigin;
  readonly requiredMark: "Google Maps" | null;
  readonly sampleDataNotice: string | null;
  readonly providerCredits: readonly ProviderCredit[];
}

/**
 * One candidate identity. Identity fields only: no rating, no review, no photo,
 * no summary, no opening hours, no coordinates. Hours are a class A fact the
 * customer types, and a field here would be an invitation to pre-fill a form,
 * which ADR-0011 decision 3 forbids.
 */
export interface PlaceSuggestion {
  readonly [suggestionBrand]: "northlight.places.suggestion";
  readonly [PLACE_ID]: string;

  /** The business name as the source spells it. Render, never store. */
  readonly displayName: ShownText;
  /** One line address. Render, never store. */
  readonly formattedAddress: ShownText | null;
  /** National format phone. Render, never store. */
  readonly nationalPhoneNumber: ShownText | null;
  /**
   * The website the source lists.
   *
   * Display only, and specifically not a crawl seed. INV-22 seeds previews from
   * non-Google sources, and a URL taken from a Places response is a Google
   * Maps Content derivative until the compliance officer rules otherwise. A
   * prospect who types their own URL is a different thing entirely.
   */
  readonly websiteUri: ShownText | null;
  /** Disambiguation only. A closed listing is usually the wrong candidate. */
  readonly businessStatus: PlaceBusinessStatus;
  /** Category tags, for telling two same-named businesses apart. */
  readonly types: readonly ShownText[];
  readonly attribution: SuggestionAttribution;

  /** Always throws. Serializing a suggestion is the forbidden act. INV-21. */
  toJSON(): never;
}

/** The one value that may persist. INV-21, place id and nothing else. */
export function placeIdOf(suggestion: PlaceSuggestion): string {
  return suggestion[PLACE_ID];
}

export function isPlaceSuggestion(value: unknown): value is PlaceSuggestion {
  return typeof value === "object" && value !== null && PLACE_ID in value;
}

/** Is this fake data, so the screen must say so rather than credit Google. */
export function isFakeSuggestion(suggestion: PlaceSuggestion): boolean {
  return suggestion.attribution.origin === "fake";
}

const SAMPLE_NOTICE = "Sample data. Not from Google Maps.";

function shown(text: string): ShownText {
  return Object.freeze({ text } as unknown as ShownText);
}

function shownOrNull(text: string | null | undefined): ShownText | null {
  const trimmed = typeof text === "string" ? text.trim() : "";
  return trimmed.length > 0 ? shown(trimmed) : null;
}

export interface SuggestionInput {
  placeId: string;
  origin: SuggestionOrigin;
  displayName: string;
  formattedAddress?: string | null;
  nationalPhoneNumber?: string | null;
  websiteUri?: string | null;
  businessStatus?: PlaceBusinessStatus | null;
  types?: readonly string[];
  providerCredits?: readonly ProviderCredit[];
}

/**
 * Internal to `src/lib/providers/places/`. Not re-exported from the package
 * index: nothing outside this directory mints a suggestion, because a
 * suggestion minted elsewhere is a suggestion whose attribution nobody
 * checked. `google.ts` and `fake.ts` are the only callers.
 */
export function createSuggestion(input: SuggestionInput): PlaceSuggestion {
  const isFake = input.origin === "fake";
  const attribution: SuggestionAttribution = Object.freeze({
    origin: input.origin,
    requiredMark: isFake ? null : ("Google Maps" as const),
    sampleDataNotice: isFake ? SAMPLE_NOTICE : null,
    providerCredits: Object.freeze(
      (input.providerCredits ?? []).map((credit) =>
        Object.freeze({ name: credit.name, uri: credit.uri ?? null }),
      ),
    ),
  });

  const suggestion = {
    [PLACE_ID]: input.placeId,
    displayName: shown(input.displayName),
    formattedAddress: shownOrNull(input.formattedAddress),
    nationalPhoneNumber: shownOrNull(input.nationalPhoneNumber),
    websiteUri: shownOrNull(input.websiteUri),
    businessStatus: input.businessStatus ?? "BUSINESS_STATUS_UNSPECIFIED",
    types: Object.freeze((input.types ?? []).map(shown)),
    attribution,
    toJSON(): never {
      throw new Error(
        "INV-21: a PlaceSuggestion may not be serialized. Render it in the request that fetched it, " +
          "and persist placeIdOf(suggestion) alone.",
      );
    },
  };

  return Object.freeze(suggestion) as unknown as PlaceSuggestion;
}
