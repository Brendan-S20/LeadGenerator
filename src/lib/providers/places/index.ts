/**
 * Public surface of the Places adapter. Everything a caller outside this
 * directory needs comes from here: the two provider constructors, the
 * `PlaceSuggestion` type and its readable pieces, the one escape hatch that
 * yields a plain string (`placeIdOf`), and the typed errors.
 *
 * Deliberately not exported: `createSuggestion` and `SuggestionInput`. Only
 * `google.ts` and `fake.ts` mint a suggestion, so attribution is always set by
 * code that knows where the data came from.
 */

export { googlePlacesProvider, type GooglePlacesOptions } from "./google";
export { fakePlacesProvider, type FakePlacesOptions, type FakeBusiness } from "./fake";

export {
  placeIdOf,
  isPlaceSuggestion,
  isFakeSuggestion,
  type PlaceSuggestion,
  type ShownText,
  type SuggestionAttribution,
  type SuggestionOrigin,
  type PlaceBusinessStatus,
  type ProviderCredit,
} from "./suggestion";

export { PlacesError, isPlacesError, isRetryable, type PlacesErrorKind, type PlacesErrorOptions } from "./errors";

export {
  defaultPlacesLogger,
  silentPlacesLogger,
  type PlacesLogger,
  type PlacesLogEvent,
  type PlacesLogRecord,
} from "./log";
