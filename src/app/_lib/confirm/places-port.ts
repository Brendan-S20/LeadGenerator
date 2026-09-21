import { providers } from "@/lib/providers";
import {
  isFakeSuggestion,
  placeIdOf,
  type PlaceSuggestion,
} from "@/lib/providers/places";
import { ADOPTABLE_KEYS, type FactKey } from "./fields";

/**
 * The slice of the Places adapter that CONFIRM needs, expressed as our own
 * interface, and the one place a real `PlaceSuggestion` is unwrapped into a
 * plain, request-scoped, React-prop-safe value.
 *
 * `src/lib/providers/places/` (integrations-engineer, landed this sprint)
 * deliberately makes `PlaceSuggestion` hard to move: it is symbol-branded, has
 * no index signature, every readable field is a frozen `ShownText` object read
 * through `.text` rather than a plain string, the place id is reachable only
 * through `placeIdOf`, and `toJSON` throws so it cannot cross a serialization
 * boundary by accident, which a Server-to-Client Component prop is. This
 * module is the one place that unwraps those fields, and it does so onto an
 * allowlist: only the fact keys the confirmation form collects, and only
 * `ShownText.text`, never the branded object itself. Everything downstream of
 * `normalizeSuggestion` sees the plain `IdentitySuggestion` shape below and
 * never the real `PlaceSuggestion`. INV-21, ADR-0011.
 *
 * Nothing in this file writes, caches, memoizes or logs a suggestion. The
 * value lives in the request that fetched it and in the DOM of the page that
 * request produced, and nowhere else.
 */

export interface IdentitySuggestion {
  /** The one Google value that may ever persist. Service Specific Terms A.3. */
  readonly placeId: string;
  /** One line shown in the picker, e.g. "Iron Creek Plumbing, 411 S Main St". */
  readonly label: string;
  /**
   * Request-scoped display values, keyed by the fact key they speak to.
   * Only keys in `ADOPTABLE_KEYS` are ever populated: today that is
   * `displayName` and `phone`. The real adapter returns one combined
   * `formattedAddress` line, not separate street/city/region/postalCode
   * fields, so address components stay typed-only; see `addressLine` for the
   * reference-only, non-adoptable text.
   */
  readonly fields: Readonly<Partial<Record<FactKey, string>>>;
  /** The suggestion's one-line address, for the visitor to read, never to adopt. */
  readonly addressLine: string | null;
  /**
   * Whether this suggestion may be attributed to Google, or must be labeled
   * as sample data instead. `requiredMark` is `"Google Maps"` only for real
   * Places data; the fake adapter used in development and tests sets it to
   * `null` and supplies `sampleDataNotice` instead, so a screen never credits
   * Google for data Google never sent.
   */
  readonly attribution: {
    readonly requiredMark: "Google Maps" | null;
    readonly sampleDataNotice: string | null;
  };
}

export interface PlacesIdentityPort {
  searchByName(query: string): Promise<readonly IdentitySuggestion[]>;
  getById(placeId: string): Promise<IdentitySuggestion | null>;
}

let injected: PlacesIdentityPort | null = null;

/** Test and local-development seam. Never called from a request path. */
export function setConfirmPlacesPort(port: PlacesIdentityPort | null): void {
  injected = port;
}

/**
 * Returns the port, or null when no Places adapter is configured.
 *
 * Null is a supported state, not an error. With no adapter the screen renders
 * the form alone, every confirmed field records `no_suggestion_shown`, and the
 * customer types. That is the degraded mode and it is fully compliant; the
 * suggestion panel is an accelerator, never a dependency.
 */
export function confirmPlacesPort(): PlacesIdentityPort | null {
  if (injected) return injected;
  try {
    // `providers()` throws until `setProviders` runs at startup, which is
    // expected: this screen must render before any provider registry is
    // configured in some environments (e.g. a bare `next build`).
    return wrapProvider(providers().places);
  } catch {
    return null;
  }
}

interface MinimalPlacesProvider {
  searchByName(query: string): Promise<PlaceSuggestion[]>;
  getById(placeId: string): Promise<PlaceSuggestion>;
}

/** Exported for the local-development bootstrap only; not a request-path API. */
export function wrapProvider(provider: MinimalPlacesProvider): PlacesIdentityPort {
  return {
    async searchByName(query: string) {
      const raw = await provider.searchByName(query);
      return raw.map(normalizeSuggestion);
    },
    async getById(placeId: string) {
      try {
        return normalizeSuggestion(await provider.getById(placeId));
      } catch {
        // Not found, rate limited, upstream failure: all degrade to "no
        // suggestion", the same posture as no adapter configured at all.
        return null;
      }
    },
  };
}

/**
 * Projects a real `PlaceSuggestion` onto the allowlist this screen collects.
 *
 * Only `displayName` and `phone` are adoptable today, because the adapter
 * exposes one combined `formattedAddress` line rather than street, city,
 * region and postal code separately, and address stays a plain typed field
 * in v1 regardless (no map, no Autocomplete widget on this screen). Rating,
 * review, photo, editorial summary and place-type data are not fields on
 * `PlaceSuggestion` at all, so there is nothing here for them to leak through.
 */
export function normalizeSuggestion(suggestion: PlaceSuggestion): IdentitySuggestion {
  const fields: Partial<Record<FactKey, string>> = {};
  for (const key of ADOPTABLE_KEYS) {
    const text = readAdoptableField(suggestion, key);
    if (text) fields[key] = text;
  }

  const addressLine = suggestion.formattedAddress?.text ?? null;
  const label = [suggestion.displayName.text, addressLine].filter(Boolean).join(", ");

  return {
    placeId: placeIdOf(suggestion),
    label,
    fields,
    addressLine,
    attribution: {
      requiredMark: suggestion.attribution.requiredMark,
      sampleDataNotice: isFakeSuggestion(suggestion)
        ? (suggestion.attribution.sampleDataNotice ?? "Sample data. Not from Google Maps.")
        : suggestion.attribution.sampleDataNotice,
    },
  };
}

function readAdoptableField(suggestion: PlaceSuggestion, key: FactKey): string | null {
  switch (key) {
    case "displayName":
      return suggestion.displayName.text;
    case "phone":
      return suggestion.nationalPhoneNumber?.text ?? null;
    default:
      // legalName, street, city, region, postalCode, email, description: not
      // adoptable, and `PlaceSuggestion` has no field for most of them
      // anyway. This default keeps the switch exhaustive-in-spirit without
      // requiring a case for every non-adoptable key.
      return null;
  }
}
