/**
 * Input validation shared by the live and fake adapters, so the two agree on
 * what a caller may pass without duplicating the rule in two files that could
 * drift.
 */

import { PlacesError } from "./errors";

const MAX_QUERY_LENGTH = 300;
/** Place ids are base64url text. Anything else is a caller bug or an attack. */
const PLACE_ID_SHAPE = /^[A-Za-z0-9_-]{4,512}$/;

/** Trims and validates a free text search query. Throws `PlacesError`. */
export function assertQuery(query: string): string {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    throw new PlacesError("invalid_request", "Places searchByName needs a non-empty query");
  }
  if (trimmed.length > MAX_QUERY_LENGTH) {
    throw new PlacesError(
      "invalid_request",
      `Places searchByName query exceeds ${MAX_QUERY_LENGTH} characters`,
    );
  }
  return trimmed;
}

/** Trims and validates a place id shape. Throws `PlacesError`. */
export function assertPlaceId(placeId: string): string {
  const trimmed = placeId.trim();
  if (!PLACE_ID_SHAPE.test(trimmed)) {
    throw new PlacesError("invalid_request", "Places getById needs a base64url place id");
  }
  return trimmed;
}
