/**
 * The live Places adapter: Places API (New), REST.
 *
 * Endpoints and field mask names verified against developers.google.com on
 * 2026-09-21 (Text Search and Place Details reference pages, plus the Place
 * resource reference for field shapes):
 *   Text Search   POST https://places.googleapis.com/v1/places:searchText
 *                 field mask entries prefixed `places.`
 *   Place Details GET  https://places.googleapis.com/v1/places/{PLACE_ID}
 *                 field mask entries unprefixed
 *   Headers: X-Goog-Api-Key, X-Goog-FieldMask, Content-Type.
 *   `attributions` is an array of `{ provider: string, providerUri: string }`.
 *   `businessStatus` is one of BUSINESS_STATUS_UNSPECIFIED, OPERATIONAL,
 *   CLOSED_TEMPORARILY, CLOSED_PERMANENTLY, FUTURE_OPENING.
 *   `displayName` is `{ text: string, languageCode?: string }`.
 *
 * This file is unexercised: no `GOOGLE_PLACES_API_KEY` has ever been issued,
 * so nothing here has made a real HTTP call. The shape above is verified
 * against current documentation rather than memory, but "verified against the
 * docs" and "exercised against the live service" are different claims and this
 * is only the first one.
 *
 * Two rules from INV-21 shape the whole file.
 *
 * **The field mask is the enforcement, not a preference.** Content Google's
 * users authored, or Google authored, may not enter `business_facts` under any
 * confirmation theory: reviews, ratings, rating counts, photos, editorial and
 * AI summaries, popular times, price level. The mask is narrow enough that they
 * never arrive, so there is no code path that could pass one on. Opening hours
 * are absent for a different reason: hours are a fact the customer types, and a
 * field here would tempt a caller to pre-fill the form, which ADR-0011
 * decision 3 forbids. Coordinates are absent because we have no use for them
 * and because they are the one Places value with a 30-day storage allowance,
 * which is an obligation rather than a permission.
 *
 * **Nothing is cached.** No module-scope map, no memoization, no
 * `next: { revalidate }`. `cache: "no-store"` on every request. Each call is a
 * live request inside the request that renders it. A cached suggestion is a
 * stored suggestion.
 */

import { z } from "zod";
import { PlacesError, isRetryable, type PlacesErrorKind } from "./errors";
import { defaultPlacesLogger, type PlacesLogger } from "./log";
import {
  createSuggestion,
  type PlaceBusinessStatus,
  type PlaceSuggestion,
  type ProviderCredit,
} from "./suggestion";
import { assertPlaceId, assertQuery } from "./validate";
import type { PlacesProvider } from "../types";

const TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
const DETAILS_BASE_URL = "https://places.googleapis.com/v1/places/";

/** Identity fields only. Every addition to this list needs a compliance ruling. */
const IDENTITY_FIELDS = [
  "id",
  "displayName",
  "formattedAddress",
  "nationalPhoneNumber",
  "websiteUri",
  "businessStatus",
  "types",
  "attributions",
] as const;

const SEARCH_FIELD_MASK = IDENTITY_FIELDS.map((f) => `places.${f}`).join(",");
const DETAILS_FIELD_MASK = IDENTITY_FIELDS.join(",");

/** Enough candidates to disambiguate, few enough to read on a phone. */
const MAX_RESULTS = 5;
const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 4_000;

const BUSINESS_STATUSES: ReadonlySet<string> = new Set([
  "BUSINESS_STATUS_UNSPECIFIED",
  "OPERATIONAL",
  "CLOSED_TEMPORARILY",
  "CLOSED_PERMANENTLY",
  "FUTURE_OPENING",
]);

/**
 * Zod strips what it does not name, so a response that grows a `reviews` or a
 * `rating` field, whether by a Google change or by someone widening the mask,
 * loses it here as well as at the mask. Two independent barriers, because the
 * cost of one failing is the Cloud project for every tenant at once.
 */
const PlaceBody = z.object({
  id: z.string().min(1),
  displayName: z.object({ text: z.string(), languageCode: z.string().optional() }).optional(),
  formattedAddress: z.string().optional(),
  nationalPhoneNumber: z.string().optional(),
  websiteUri: z.string().optional(),
  businessStatus: z.string().optional(),
  types: z.array(z.string()).optional(),
  attributions: z
    .array(z.object({ provider: z.string().optional(), providerUri: z.string().optional() }))
    .optional(),
});

const TextSearchBody = z.object({ places: z.array(PlaceBody).optional() });

type PlaceBody = z.infer<typeof PlaceBody>;

type Op = "searchByName" | "getById";

export interface GooglePlacesOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxAttempts?: number;
  logger?: PlacesLogger;
  /** Injected so the retry schedule is testable without real waiting. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected so jitter is testable. Returns [0, 1). */
  random?: () => number;
}

export function googlePlacesProvider(options: GooglePlacesOptions = {}): PlacesProvider {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const log = options.logger ?? defaultPlacesLogger;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = options.random ?? Math.random;

  function apiKey(): string {
    const key = options.apiKey ?? process.env.GOOGLE_PLACES_API_KEY;
    if (!key) {
      throw new PlacesError("not_configured", "GOOGLE_PLACES_API_KEY is not set");
    }
    return key;
  }

  /**
   * Full jitter backoff. The spread matters more than the delay: two tenants
   * confirming at the same second must not retry in lockstep.
   */
  function backoffFor(attempt: number, retryAfterSeconds: number | null): number {
    if (retryAfterSeconds !== null) {
      return Math.min(retryAfterSeconds * 1000, MAX_BACKOFF_MS);
    }
    const ceiling = Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS);
    return Math.round(random() * ceiling);
  }

  async function request(
    op: Op,
    url: string,
    method: "GET" | "POST",
    fieldMask: string,
    body: string | undefined,
    placeId: string | undefined,
  ): Promise<unknown> {
    const key = apiKey();
    let lastError: PlacesError | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const started = Date.now();
      let retryAfterSeconds: number | null = null;
      try {
        const res = await doFetch(url, {
          method,
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": key,
            "X-Goog-FieldMask": fieldMask,
          },
          ...(body !== undefined ? { body } : {}),
          // No caching layer of any kind touches a Places response. INV-21.
          cache: "no-store",
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (res.ok) {
          let parsedBody: unknown;
          try {
            parsedBody = await res.json();
          } catch (cause) {
            throw new PlacesError("malformed_response", `Places ${op} returned a body that is not JSON`, {
              status: res.status,
              placeId,
              attempts: attempt,
              cause,
            });
          }
          log({
            event: "places.ok",
            op,
            attempt,
            ms: Date.now() - started,
            status: res.status,
            ...(placeId ? { placeId } : {}),
          });
          return parsedBody;
        }

        // The body is deliberately not read, not logged, and not attached to
        // the error. It carries the response content and INV-21 bars it from
        // every durable surface, error reporters included.
        const header = res.headers.get("retry-after");
        if (header && /^\d+$/.test(header)) retryAfterSeconds = Number(header);
        throw statusError(op, res.status, placeId, attempt);
      } catch (raw) {
        const error = asPlacesError(raw, op, placeId, attempt);
        lastError = error;
        const ms = Date.now() - started;
        const last = attempt === maxAttempts || !isRetryable(error);
        log({
          event: last ? "places.error" : "places.retry",
          op,
          attempt,
          ms,
          errorKind: error.kind,
          ...(error.status !== null ? { status: error.status } : {}),
          ...(placeId ? { placeId } : {}),
        });
        if (last) throw error;
        await sleep(backoffFor(attempt, retryAfterSeconds));
      }
    }

    /* istanbul ignore next: the loop either returns or throws. */
    throw lastError ?? new PlacesError("transport", `Places ${op} failed`, { placeId });
  }

  return {
    async searchByName(query: string): Promise<PlaceSuggestion[]> {
      const textQuery = assertQuery(query);

      const body = await request(
        "searchByName",
        TEXT_SEARCH_URL,
        "POST",
        SEARCH_FIELD_MASK,
        JSON.stringify({
          textQuery,
          maxResultCount: MAX_RESULTS,
          languageCode: "en",
          regionCode: "US",
        }),
        undefined,
      );

      const parsed = TextSearchBody.safeParse(body);
      if (!parsed.success) {
        throw new PlacesError("malformed_response", "Places searchByName returned an unexpected shape");
      }

      // A candidate with no name cannot be identified by a human, so it is
      // dropped rather than rendered as a blank row.
      return (parsed.data.places ?? [])
        .filter((place) => (place.displayName?.text ?? "").trim().length > 0)
        .slice(0, MAX_RESULTS)
        .map(toSuggestion);
    },

    async getById(placeId: string): Promise<PlaceSuggestion> {
      const id = assertPlaceId(placeId);

      const body = await request(
        "getById",
        DETAILS_BASE_URL + encodeURIComponent(id),
        "GET",
        DETAILS_FIELD_MASK,
        undefined,
        id,
      );

      const parsed = PlaceBody.safeParse(body);
      if (!parsed.success || (parsed.data.displayName?.text ?? "").trim().length === 0) {
        throw new PlacesError("malformed_response", "Places getById returned an unexpected shape", {
          placeId: id,
        });
      }

      return toSuggestion(parsed.data);
    },
  };
}

function toSuggestion(place: PlaceBody): PlaceSuggestion {
  const status = place.businessStatus ?? "";
  const credits: ProviderCredit[] = (place.attributions ?? [])
    .filter((a) => (a.provider ?? "").trim().length > 0)
    .map((a) => ({ name: (a.provider ?? "").trim(), uri: a.providerUri ?? null }));

  return createSuggestion({
    placeId: place.id,
    origin: "google_places",
    displayName: place.displayName?.text ?? "",
    formattedAddress: place.formattedAddress ?? null,
    nationalPhoneNumber: place.nationalPhoneNumber ?? null,
    websiteUri: place.websiteUri ?? null,
    businessStatus: BUSINESS_STATUSES.has(status)
      ? (status as PlaceBusinessStatus)
      : "BUSINESS_STATUS_UNSPECIFIED",
    types: place.types ?? [],
    providerCredits: credits,
  });
}

function statusError(op: Op, status: number, placeId: string | undefined, attempt: number): PlacesError {
  const kind: PlacesErrorKind =
    status === 400
      ? "invalid_request"
      : status === 401 || status === 403
        ? "unauthorized"
        : status === 404
          ? "not_found"
          : status === 429
            ? "rate_limited"
            : status >= 500
              ? "upstream"
              : "upstream";
  return new PlacesError(kind, `Places ${op} failed with HTTP ${status}`, {
    status,
    placeId,
    attempts: attempt,
  });
}

function asPlacesError(raw: unknown, op: Op, placeId: string | undefined, attempt: number): PlacesError {
  if (raw instanceof PlacesError) return raw;
  const name = raw instanceof Error ? raw.name : "";
  if (name === "TimeoutError" || name === "AbortError") {
    return new PlacesError("timeout", `Places ${op} exceeded its deadline`, {
      placeId,
      attempts: attempt,
      cause: raw,
    });
  }
  // The cause is attached for a stack trace, never rendered into the message,
  // because a transport error from `fetch` can quote the request.
  return new PlacesError("transport", `Places ${op} could not complete its request`, {
    placeId,
    attempts: attempt,
    cause: raw,
  });
}
