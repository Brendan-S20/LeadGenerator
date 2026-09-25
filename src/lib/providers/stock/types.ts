/**
 * Stock photo provider types. INV-14, docs/09-imagery.md, ADR-0005.
 *
 * Stock is the second rung of the imagery ladder: the owner's own photos come
 * first, licensed stock second, scraped images never. Which provider is usable,
 * and where a stock photo may appear on a customer's site, is INV-29 in
 * docs/03: Pexels only for v1, self-hosted, credited, reviewed, never in an
 * owner slot. The record shape follows INV-29's field list and ADR-0020.
 *
 * What the interface does:
 *   - `search` returns candidates, each carrying who took the photo, the
 *     licence it is offered under, and the provider's duties (how it may be
 *     served, whether credit is owed, whether the provider must be told when a
 *     photo is used) as plain data.
 *   - `fetchForStorage` returns the bytes plus the exact provenance record a
 *     `media` row persists. A candidate missing any licence field cannot
 *     produce one: the record is minted only after a zod parse
 *     (`./provenance`), and its type is branded so an object literal cannot
 *     stand in for it.
 *
 * What it deliberately does not do: pick a photo, decide a slot, or render
 * anything. The pipeline decides usage later, inside the compliance bounds.
 *
 * Types only. No runtime code, so `../types` can re-export this file without
 * pulling anything into a bundle.
 */

/**
 * Every provider this seam can name. `fake` is the keyless fixture provider
 * for dev and tests; a record whose provider is `fake` is not a licence to
 * anything and must never be persisted outside a test or a scratch database.
 */
export type StockProviderName = "unsplash" | "pexels" | "pixabay" | "fake";

/** The providers a live adapter could be wired to once the docs/03 ruling names one. */
export type LiveStockProviderName = Exclude<StockProviderName, "fake">;

export type StockOrientation = "landscape" | "portrait" | "square";

export interface StockSearchArgs {
  /**
   * What the photo should show, in plain words ("asphalt shingle roof").
   * Never logged: the pipeline builds it and it could carry a business name.
   */
  readonly subject: string;
  readonly orientation: StockOrientation;
  /** One-based. Defaults to 1. */
  readonly page?: number;
  /**
   * Candidates per page, 1 to 80 (Pexels' own ceiling). Each provider applies
   * its own default when absent.
   */
  readonly perPage?: number;
}

/**
 * The licence a photo is offered under. For a live provider every value is a
 * pinned constant from the docs/03 ruling (INV-29), never read from the
 * provider's response, so a candidate always carries the terms this office
 * actually read.
 */
export interface StockLicense {
  /** Human name of the licence, for example "Pexels License". */
  readonly name: string;
  /** The provider's terms page. https only. Maps to `media.terms_url`. */
  readonly termsUrl: string;
  /**
   * The terms page's own version line, verbatim (for Pexels, its "Last
   * updated" line). Required: a provider that publishes no version cannot be
   * held to one, so it is not usable. Maps to `media.terms_version`.
   */
  readonly termsVersion: string;
  /**
   * The calendar date (YYYY-MM-DD) the compliance office read that version.
   * Maps to `media.terms_read_on`.
   */
  readonly termsReadOn: string;
}

export interface StockPhotographer {
  readonly name: string;
  /** The photographer's page on the provider. https only. */
  readonly profileUrl: string;
}

/**
 * How the provider lets a used photo be served. Providers differ in opposite
 * directions, which is why this is a three-way value and not a boolean:
 *
 *   - `hotlink_required`: the provider's own image URLs must be what the page
 *     loads (the Unsplash-style guideline). Bytes may not be stored and served
 *     from our storage, so `fetchForStorage` refuses such a candidate.
 *   - `store_required`: provider URLs are for showing search results only; a
 *     photo actually used must be copied to our storage first (the
 *     Pixabay-style rule).
 *   - `either`: no serving constraint beyond the licence.
 *
 * The value for a real provider is set from the docs/03 ruling, not from
 * memory.
 */
export type StockServePolicy = "hotlink_required" | "store_required" | "either";

export interface StockAttributionLink {
  readonly label: string;
  readonly url: string;
}

/**
 * Credit the provider asks for. `required` is a condition of use; `requested`
 * is asked but not a condition (the Pexels-style "credit when you can"); `none`
 * owes nothing. When credit is owed or asked, `text` and `links` are exactly
 * what a renderer shows, so no later code composes a credit line of its own.
 */
export type StockAttributionDuty =
  | { readonly requirement: "none" }
  | {
      readonly requirement: "required" | "requested";
      readonly text: string;
      readonly links: readonly StockAttributionLink[];
    };

/**
 * A provider that must be told when a photo is used (the Unsplash-style
 * download endpoint). Data only in this interface: the adapter that holds the
 * key is the only code that may call it, because the call carries the key.
 */
export interface StockDownloadTrigger {
  readonly url: string;
  readonly method: "GET";
  /** True when the call must carry the provider API key. */
  readonly authenticated: boolean;
}

export interface StockDuties {
  readonly serve: StockServePolicy;
  readonly attribution: StockAttributionDuty;
  readonly downloadTrigger: StockDownloadTrigger | null;
}

/**
 * A provider's ruled terms, every value quoted from docs/03 (INV-29). A
 * provider is usable if and only if `RULED_PROFILES` in `./live` carries its
 * profile; filling one is a reviewed diff.
 */
export interface StockProviderProfile {
  readonly provider: LiveStockProviderName;
  /** The docs/03 section and ruling date this profile quotes. */
  readonly ruling: string;
  readonly licenseName: string;
  readonly termsUrl: string;
  readonly termsVersion: string;
  /** YYYY-MM-DD. */
  readonly termsReadOn: string;
  readonly serve: StockServePolicy;
  readonly attribution: "required" | "requested" | "none";
  readonly downloadTrigger: boolean;
  /** The one environment variable that carries this provider's key. Server-only. */
  readonly apiKeyEnv: string;
}

/** One search result. Plain data: safe to hold for the life of a pipeline run. */
export interface StockCandidate {
  readonly provider: StockProviderName;
  readonly providerPhotoId: string;
  readonly photographer: StockPhotographer;
  /** Small rendition for choosing. https only. */
  readonly previewUrl: string;
  /** Full-size rendition, the one `fetchForStorage` retrieves. https only. */
  readonly fullUrl: string;
  /** The photo's own page on the provider. https only. */
  readonly sourcePageUrl: string;
  readonly width: number;
  readonly height: number;
  readonly license: StockLicense;
  readonly duties: StockDuties;
}

declare const stockProvenanceBrand: unique symbol;

/**
 * The provenance a `media` row records for a stock photo (INV-14: provenance
 * is recorded; INV-29: the field list for a `pexels` row). Minted only by
 * `provenanceFor` in `./provenance`, after the candidate passes the zod gate;
 * the brand makes an object literal of this type unspellable elsewhere, and
 * `isStockProvenance` checks at runtime that the exact object was minted
 * there.
 *
 * Field to column, per INV-29 and ADR-0020 decision 4:
 *   license                -> media.license (the provider name, ADR-0020)
 *   providerPhotoId        -> provider_photo_id
 *   sourcePageUrl          -> provider_page_url
 *   photographerName       -> photographer_name
 *   photographerProfileUrl -> photographer_url
 *   licenseName            -> license_name
 *   termsUrl               -> terms_url
 *   termsVersion           -> terms_version
 *   termsReadOn            -> terms_read_on
 *   retrievedAt            -> retrieved_at
 *   sourceUrl              -> source_url
 *   sourceSha256           -> source_sha256
 * `attributionText` is the credit line the renderer shows (bound 6). The
 * review fields are the operator's act, never the adapter's, so they are not
 * here. A `fake` record names `fake` as its licence, which no migration
 * accepts: it is a test artifact.
 */
export interface StockProvenance {
  readonly [stockProvenanceBrand]: true;
  /** The provider, which is what `media.license` persists (ADR-0020 decision 4). */
  readonly license: StockProviderName;
  readonly provider: StockProviderName;
  readonly providerPhotoId: string;
  readonly photographerName: string;
  readonly photographerProfileUrl: string;
  readonly sourcePageUrl: string;
  readonly licenseName: string;
  readonly termsUrl: string;
  /** Required: INV-29 holds each photo under the version recorded at its download. */
  readonly termsVersion: string;
  /** Required. YYYY-MM-DD. */
  readonly termsReadOn: string;
  /** When the bytes were retrieved. ISO 8601 UTC. */
  readonly retrievedAt: string;
  /** The exact URL the bytes were fetched from. Provenance only: never rendered, never a pointer. */
  readonly sourceUrl: string;
  /** Hex SHA-256 of the bytes as received, before any re-encode. */
  readonly sourceSha256: string;
  readonly attributionRequirement: StockAttributionDuty["requirement"];
  /** Maps to `media.attribution`. Null when the provider owes nothing. */
  readonly attributionText: string | null;
}

export type StockImageContentType = "image/jpeg" | "image/png" | "image/webp";

/** What `fetchForStorage` returns: bytes, what they are, and the record to persist. */
export interface StockFetchResult {
  readonly bytes: Uint8Array;
  /** From the magic bytes, never from a header or an extension. */
  readonly contentType: StockImageContentType;
  /** Hex SHA-256 of `bytes`, for ADR-0019's per-tenant duplicate check. Equals `provenance.sourceSha256`. */
  readonly sha256: string;
  /** The exact URL fetched. Equals `provenance.sourceUrl`. */
  readonly sourceUrl: string;
  readonly width: number;
  readonly height: number;
  readonly provenance: StockProvenance;
}

/**
 * The provider's rate-limit position after a search, as the provider reported
 * it. Pexels sends these only on a 2xx, so a refused request has none.
 */
export interface StockRateLimit {
  /** The quota the window allows, when reported. */
  readonly limit: number | null;
  /** Requests left in the window. */
  readonly remaining: number;
  /** When the window resets, ISO 8601 UTC, when reported. */
  readonly resetAt: string | null;
  /** True when `remaining` is under the adapter's warning floor; the CLI warns. */
  readonly low: boolean;
}

/** One page of search results plus what the provider said about it. */
export interface StockSearchPage {
  readonly candidates: readonly StockCandidate[];
  readonly page: number;
  readonly perPage: number;
  /** Total matches the provider reported, when it reports one. */
  readonly totalResults: number | null;
  readonly hasNextPage: boolean;
  /**
   * Photos in the response the candidate gate refused (a missing
   * photographer, an unexpected host). Counted so a thin page is explained.
   */
  readonly dropped: number;
  readonly rateLimit: StockRateLimit | null;
  /**
   * The provider link a surface showing these results must display (the
   * Pexels Guidelines: "a prominent link to Pexels" whenever an API request
   * is made). INV-29 bound 6 puts it on the back-house surface. Null when the
   * provider asks for none.
   */
  readonly providerLink: StockAttributionLink | null;
}

export interface StockProvider {
  readonly name: StockProviderName;
  /**
   * Candidates for a subject and orientation. An empty array when nothing
   * matches or the page is past the end; a typed `StockError` otherwise.
   * Equivalent to `(await searchPage(args)).candidates`.
   */
  search(args: StockSearchArgs): Promise<readonly StockCandidate[]>;
  /** The same search, with pagination, rate-limit position and the provider link. */
  searchPage(args: StockSearchArgs): Promise<StockSearchPage>;
  /**
   * Retrieves a candidate's full-size bytes and mints its provenance record.
   * Refuses, with a typed `StockError`, a candidate that fails the zod gate
   * (`invalid_candidate`), one from another provider (`invalid_candidate`),
   * one whose provider requires hotlinking (`storage_forbidden`), and bytes
   * that are not JPEG, PNG or WebP (`malformed_response`).
   */
  fetchForStorage(candidate: StockCandidate): Promise<StockFetchResult>;
}
