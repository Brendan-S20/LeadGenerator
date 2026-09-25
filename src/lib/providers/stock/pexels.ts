/**
 * The live Pexels adapter. INV-29 (docs/03), ADR-0020, ADR-0005.
 *
 * Pexels is the only stock provider ruled usable for v1: self-hosted,
 * credited, reviewed before render, never in an owner slot. This file is the
 * one place in the codebase that speaks to Pexels, with plain `fetch` and no
 * SDK.
 *
 * API shape, read at pexels.com/api/documentation on 2026-09-25:
 *   GET https://api.pexels.com/v1/search
 *       query (required), orientation (landscape | portrait | square),
 *       page (default 1), per_page (default 15, max 80)
 *   Header: `Authorization: <key>`, the bare key with no scheme.
 *   Response: { total_results, page, per_page, photos[], next_page?, prev_page? }
 *   Photo: { id, width, height, url, photographer, photographer_url,
 *            photographer_id, avg_color, src{ original, large2x, large, medium,
 *            small, portrait, landscape, tiny }, liked, alt }
 *   Rate limit: X-Ratelimit-Limit, X-Ratelimit-Remaining, X-Ratelimit-Reset
 *   (a UNIX timestamp), "only returned on successful (2xx) responses";
 *   exceeding the limit returns 429. The documentation names no Retry-After.
 * The image host was checked the same day: `src.original` answers 200 from
 * images.pexels.com directly, with no redirect and no key.
 *
 * What the adapter keeps from a photo: id, width, height, url (the photo's
 * page), photographer and photographer_url (the credit), src.original (the
 * bytes we store) and src.large (the preview on the back-house surface).
 * Everything else is dropped by the zod parse, `alt` deliberately: INV-29
 * bound 4 says stock alt text comes from a template and describes only what
 * is in frame, never from the provider or a model.
 *
 * Duties, as data on every candidate:
 *   serve: "store_required". Pexels permits storage and INV-29 requires
 *     self-hosting, so a photo actually used is copied to our storage first
 *     and its Pexels URL is never a media pointer (ADR-0019 decision 5).
 *   attribution: "requested" (the Guidelines: "Always credit our
 *     photographers when possible"), the text "Photo by {photographer} on
 *     Pexels", one link to the photo's own Pexels page (bound 6).
 *   downloadTrigger: null. Pexels has none.
 *   The "prominent link to Pexels" the Guidelines tie to every API request is
 *   `providerLink` on each search page, for the back-house surface.
 *
 * Retries are bounded. 5xx, timeouts and transport failures retry with full
 * jitter up to `maxAttempts` (default 3, never more than 5). A 429 is retried
 * once, and only when the server sent a Retry-After no longer than a minute;
 * otherwise it fails at once as `rate_limited`. The key goes to
 * api.pexels.com only, never to the image host, and is never logged, never
 * put in an error, never echoed. A response body is never read into an error
 * or a log line.
 *
 * Server only: this module holds the key. It refuses to load in a
 * browser-like runtime.
 */

import { z } from "zod";
import { StockError, isRetryable, type StockErrorKind } from "./errors";
import { assertServerRuntime } from "./guard";
import { defaultStockLogger, type StockLogger } from "./log";
import { MAX_STOCK_BYTES, assertStorable, finishForStorage, parseStockCandidate, parseStockSearchArgs } from "./provenance";
import type {
  StockAttributionLink,
  StockCandidate,
  StockFetchResult,
  StockProvider,
  StockProviderProfile,
  StockRateLimit,
  StockSearchPage,
} from "./types";

assertServerRuntime();

export const PEXELS_API_KEY_ENV = "PEXELS_API_KEY";
export const PEXELS_SEARCH_URL = "https://api.pexels.com/v1/search";

/**
 * The Pexels Terms of Service page this office read (INV-29, sources).
 * INV-29's standing clause: if the page at this URL stops showing the version
 * pinned below, new downloads stop until the compliance officer re-reads the
 * Terms and this pin changes in a reviewed diff. Photos already placed stay.
 */
export const PEXELS_TERMS_URL = "https://www.pexels.com/terms-of-service/";

/**
 * The Terms' own "Last updated" line, verbatim, as read on
 * `PEXELS_TERMS_READ_ON`. Every stock record carries it, because INV-29 holds
 * each photo under the version recorded at its download. INV-29's standing
 * clause: a changed line on Pexels' page stops new downloads until compliance
 * re-reads the Terms; only that re-read changes this constant.
 */
export const PEXELS_TERMS_VERSION = "Last updated: November 15th, 2024";

/**
 * The date the compliance office read `PEXELS_TERMS_VERSION` (INV-29, sources:
 * "all read 2026-09-25"). INV-29's standing clause: the office re-reads before
 * any adapter change and at least once a quarter; if Pexels' page no longer
 * matches the pinned version, new downloads stop until that re-read lands and
 * this date moves with it.
 */
export const PEXELS_TERMS_READ_ON = "2026-09-25";

/**
 * INV-29 S1 review, change C1 (compliance, 2026-09-25). The standing clause
 * has the office re-read the Pexels Terms at least once a quarter. Code cannot
 * see the Terms page's version line, so the quarter is what code enforces:
 * every Pexels call, search and download alike, is refused more than 92 days
 * after `PEXELS_TERMS_READ_ON`, before any request is made. The re-read moves
 * `PEXELS_TERMS_READ_ON` (and `PEXELS_TERMS_VERSION` if the line changed) in a
 * reviewed diff, which reopens the window. For the 2026-09-25 read the last
 * usable day is 2026-12-26 UTC.
 */
export const PEXELS_TERMS_MAX_AGE_DAYS = 92;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Throws `not_configured` when `at` falls on or after the first day past the
 * window: readOn + (92 + 1) days, midnight UTC. Photos already placed stay;
 * only new Pexels calls stop.
 */
export function assertPexelsTermsCurrent(at: Date): void {
  const readOn = Date.parse(`${PEXELS_TERMS_READ_ON}T00:00:00.000Z`);
  const firstRefusedDay = readOn + (PEXELS_TERMS_MAX_AGE_DAYS + 1) * DAY_MS;
  if (!(at instanceof Date) || Number.isNaN(at.getTime()) || at.getTime() >= firstRefusedDay) {
    throw new StockError(
      "not_configured",
      `The Pexels Terms were last read on ${PEXELS_TERMS_READ_ON}, more than ${PEXELS_TERMS_MAX_AGE_DAYS} days ago. ` +
        "INV-29 stops Pexels calls until the compliance officer re-reads the Terms and that re-read moves PEXELS_TERMS_READ_ON.",
    );
  }
}

/** INV-29: "Pexels License", or "CC0 1.0" where Pexels marks a photo CC0. The API marks none, so search mints the first. */
export const PEXELS_LICENSE_NAME = "Pexels License";
export const PEXELS_LICENSE_NAMES: readonly string[] = [PEXELS_LICENSE_NAME, "CC0 1.0"];

/** Origins a Pexels candidate's URLs must sit on. The same two ADR-0020's 0011 CHECKs name. */
export const PEXELS_PAGE_ORIGIN = "https://www.pexels.com";
export const PEXELS_IMAGE_ORIGIN = "https://images.pexels.com";

/** The Guidelines' "prominent link to Pexels", shown wherever search results are (bound 6). */
export const PEXELS_PROVIDER_LINK: StockAttributionLink = { label: "Photos provided by Pexels", url: "https://www.pexels.com" };

export const PEXELS_DEFAULT_PER_PAGE = 15;

/**
 * `low` is set when X-Ratelimit-Remaining falls under this: 5 percent of the
 * documented default monthly quota of 20,000. The CLI warns; nothing stops.
 */
export const PEXELS_RATE_LIMIT_WARN_BELOW = 1_000;

/** The longest Retry-After the adapter will wait out. Anything longer fails at once. */
export const PEXELS_MAX_RETRY_AFTER_MS = 60_000;

/** The ruled profile, every value from INV-29. The only entry in `RULED_PROFILES`. */
export const PEXELS_PROFILE: StockProviderProfile = {
  provider: "pexels",
  ruling: "docs/03 INV-29, 2026-09-25",
  licenseName: PEXELS_LICENSE_NAME,
  termsUrl: PEXELS_TERMS_URL,
  termsVersion: PEXELS_TERMS_VERSION,
  termsReadOn: PEXELS_TERMS_READ_ON,
  serve: "store_required",
  attribution: "requested",
  downloadTrigger: false,
  apiKeyEnv: PEXELS_API_KEY_ENV,
};

/** The one credit template (INV-29 bound 6). No other code composes a Pexels credit. */
export function pexelsCredit(photographerName: string): string {
  return `Photo by ${photographerName} on Pexels`;
}

const DEFAULT_SEARCH_TIMEOUT_MS = 10_000;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const MAX_ATTEMPTS_CEILING = 5;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 4_000;
const RATE_LIMIT_JITTER_MS = 250;

const PexelsPhoto = z.object({
  id: z.union([z.number().int().positive(), z.string().regex(/^\d{1,20}$/)]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  url: z.string(),
  photographer: z.string(),
  photographer_url: z.string(),
  src: z.object({ original: z.string(), large: z.string() }),
});

const SearchEnvelope = z.object({
  page: z.number().int().positive(),
  per_page: z.number().int().positive(),
  total_results: z.number().int().nonnegative().optional(),
  photos: z.array(z.unknown()),
  next_page: z.string().optional(),
});

type Op = "search" | "fetchForStorage";

export interface PexelsOptions {
  /** The key, read from PEXELS_API_KEY by `readStockConfig`. Held in this closure only. */
  apiKey: string;
  fetchImpl?: typeof fetch;
  logger?: StockLogger;
  /** Per attempt, search. Defaults to 10 s. */
  timeoutMs?: number;
  /** Per attempt, the image download, body included. Defaults to 30 s. */
  downloadTimeoutMs?: number;
  /** Total attempts per call, 1 to 5. Defaults to 3. */
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Returns [0, 1). Injected so jitter is testable. */
  random?: () => number;
  /** Clock for `retrievedAt` and Retry-After dates. */
  now?: () => Date;
}

function onOrigin(value: string, origin: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === origin && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

/** RFC 9110's IMF-fixdate, the only date form a sender may generate: "Sun, 06 Nov 1994 08:49:37 GMT". */
const IMF_FIXDATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * Integer seconds or an IMF-fixdate. Null when absent or unreadable, which
 * means "do not retry". Anything looser is refused because `Date.parse`
 * accepts "-3" as a year, which would turn a bad header into an instant retry.
 */
export function parseRetryAfter(header: string | null, now: Date): number | null {
  if (header === null) return null;
  const value = header.trim();
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  if (!IMF_FIXDATE.test(value)) return null;
  const at = Date.parse(value);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - now.getTime());
}

function readRateLimit(headers: Headers): StockRateLimit | null {
  const int = (name: string): number | null => {
    const raw = headers.get(name);
    return raw !== null && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : null;
  };
  const remaining = int("x-ratelimit-remaining");
  if (remaining === null) return null;
  const reset = int("x-ratelimit-reset");
  return {
    limit: int("x-ratelimit-limit"),
    remaining,
    resetAt: reset === null ? null : new Date(reset * 1000).toISOString(),
    low: remaining < PEXELS_RATE_LIMIT_WARN_BELOW,
  };
}

function statusKind(status: number): StockErrorKind {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404 || status === 410) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "upstream";
  return "invalid_request";
}

function statusMessage(op: Op, status: number): string {
  if (status === 401 || status === 403) {
    return op === "search"
      ? `Pexels refused the key (HTTP ${status}). Check ${PEXELS_API_KEY_ENV}; its value is never shown.`
      : `Pexels' image host refused the download (HTTP ${status}).`;
  }
  return `Pexels ${op} failed with HTTP ${status}`;
}

function asStockError(raw: unknown, op: Op, attempt: number, providerPhotoId: string | undefined): StockError {
  if (raw instanceof StockError) return raw;
  const name = typeof raw === "object" && raw !== null ? (raw as { name?: unknown }).name : undefined;
  if (name === "TimeoutError" || name === "AbortError") {
    return new StockError("timeout", `Pexels ${op} exceeded its deadline`, { providerPhotoId, attempts: attempt, cause: raw });
  }
  // The cause is kept for a stack trace and never rendered into the message,
  // because a transport error can quote the request.
  return new StockError("transport", `Pexels ${op} could not complete its request`, { providerPhotoId, attempts: attempt, cause: raw });
}

/** Frees the socket without reading a byte of an error body into memory we keep. */
function discard(res: Response): void {
  res.body?.cancel().catch(() => undefined);
}

async function readCapped(res: Response, cap: number, providerPhotoId: string): Promise<Uint8Array> {
  const tooLarge = () =>
    new StockError("malformed_response", "Stock image size is outside the accepted range", { providerPhotoId, status: res.status });
  const declared = res.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared.trim()) > cap) {
    discard(res);
    throw tooLarge();
  }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Maps one Pexels photo to a candidate, or null when it cannot be one: a
 * missing field, a blank photographer (the credit would be empty), or a URL
 * off the two Pexels origins. The licence and duties are the pinned profile,
 * never anything the response says.
 */
export function pexelsCandidateFrom(raw: unknown): StockCandidate | null {
  const parsed = PexelsPhoto.safeParse(raw);
  if (!parsed.success) return null;
  const photo = parsed.data;
  const name = photo.photographer.trim();
  if (
    name === "" ||
    !onOrigin(photo.url, PEXELS_PAGE_ORIGIN) ||
    !onOrigin(photo.photographer_url, PEXELS_PAGE_ORIGIN) ||
    !onOrigin(photo.src.original, PEXELS_IMAGE_ORIGIN) ||
    !onOrigin(photo.src.large, PEXELS_IMAGE_ORIGIN)
  ) {
    return null;
  }
  const text = pexelsCredit(name);
  try {
    return parseStockCandidate({
      provider: "pexels",
      providerPhotoId: String(photo.id),
      photographer: { name, profileUrl: photo.photographer_url },
      previewUrl: photo.src.large,
      fullUrl: photo.src.original,
      sourcePageUrl: photo.url,
      width: photo.width,
      height: photo.height,
      license: {
        name: PEXELS_LICENSE_NAME,
        termsUrl: PEXELS_TERMS_URL,
        termsVersion: PEXELS_TERMS_VERSION,
        termsReadOn: PEXELS_TERMS_READ_ON,
      },
      duties: {
        serve: "store_required",
        attribution: { requirement: "requested", text, links: [{ label: text, url: photo.url }] },
        downloadTrigger: null,
      },
    });
  } catch {
    return null;
  }
}

/**
 * Refuses, before any request, a Pexels candidate the adapter did not mint
 * under today's pins: URLs off the Pexels origins (so a hand-built candidate
 * cannot point the download anywhere else), terms other than the pinned
 * version (a candidate held across a re-read must be searched again), or a
 * credit other than the one template.
 */
function assertPexelsCandidate(c: StockCandidate): void {
  const refuse = (what: string) =>
    new StockError("invalid_candidate", `Pexels candidate refused: ${what}`, { providerPhotoId: c.providerPhotoId });
  if (
    !onOrigin(c.fullUrl, PEXELS_IMAGE_ORIGIN) ||
    !onOrigin(c.previewUrl, PEXELS_IMAGE_ORIGIN) ||
    !onOrigin(c.sourcePageUrl, PEXELS_PAGE_ORIGIN) ||
    !onOrigin(c.photographer.profileUrl, PEXELS_PAGE_ORIGIN)
  ) {
    throw refuse("a URL is not on a Pexels origin");
  }
  if (
    c.license.termsUrl !== PEXELS_TERMS_URL ||
    c.license.termsVersion !== PEXELS_TERMS_VERSION ||
    c.license.termsReadOn !== PEXELS_TERMS_READ_ON ||
    !PEXELS_LICENSE_NAMES.includes(c.license.name)
  ) {
    throw refuse("its terms are not the pinned Pexels terms; search again");
  }
  const attribution = c.duties.attribution;
  if (attribution.requirement !== "requested" || attribution.text !== pexelsCredit(c.photographer.name)) {
    throw refuse("its credit is not the Pexels credit template");
  }
  if (c.duties.downloadTrigger !== null) {
    throw refuse("Pexels has no download trigger");
  }
}

export function pexelsStockProvider(options: PexelsOptions): StockProvider {
  const apiKey = options.apiKey.trim();
  if (apiKey === "") {
    throw new StockError("not_configured", `${PEXELS_API_KEY_ENV} is empty. The key is server-only and comes from Brendan.`);
  }
  const doFetch = options.fetchImpl ?? fetch;
  const log = options.logger ?? defaultStockLogger;
  const searchTimeoutMs = options.timeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS;
  const downloadTimeoutMs = options.downloadTimeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;
  const maxAttempts = Math.min(MAX_ATTEMPTS_CEILING, Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const now = options.now ?? (() => new Date());

  /** C1: the terms window, checked before any request; a refusal is logged and thrown. */
  function assertTermsCurrent(op: Op, providerPhotoId: string | undefined): void {
    try {
      assertPexelsTermsCurrent(now());
    } catch (error) {
      log({
        event: "stock.refused",
        op,
        provider: "pexels",
        // attempt 1 and ms 0, matching the configure refusal: no request was made.
        attempt: 1,
        ms: 0,
        errorKind: "not_configured",
        ...(providerPhotoId ? { providerPhotoId } : {}),
      });
      throw error;
    }
  }

  /**
   * One bounded request. `consume` runs inside the attempt, so a body that
   * times out mid-read is retried like any timeout, while a body that is the
   * wrong shape (`malformed_response`, not retryable) fails at once.
   */
  async function request<T>(
    op: Op,
    url: string,
    withKey: boolean,
    timeoutMs: number,
    providerPhotoId: string | undefined,
    consume: (res: Response) => Promise<T>,
  ): Promise<{ value: T; attempt: number; ms: number; status: number }> {
    let rateLimitRetried = false;
    for (let attempt = 1; ; attempt += 1) {
      const started = Date.now();
      let retryAfterMs: number | null = null;
      try {
        const headers: Record<string, string> = {
          Accept: op === "search" ? "application/json" : "image/jpeg, image/png, image/webp",
        };
        if (withKey) headers["Authorization"] = apiKey;
        const res = await doFetch(url, {
          method: "GET",
          headers,
          cache: "no-store",
          // The recorded source_url must be where the bytes came from, so a
          // redirect is a failure rather than a silent change of source.
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          if (res.status === 429) retryAfterMs = parseRetryAfter(res.headers.get("retry-after"), now());
          discard(res);
          throw new StockError(statusKind(res.status), statusMessage(op, res.status), {
            status: res.status,
            providerPhotoId,
            attempts: attempt,
          });
        }
        const value = await consume(res);
        return { value, attempt, ms: Date.now() - started, status: res.status };
      } catch (raw) {
        const error = asStockError(raw, op, attempt, providerPhotoId);
        let delay: number | null = null;
        if (attempt < maxAttempts) {
          if (error.kind === "rate_limited") {
            if (!rateLimitRetried && retryAfterMs !== null && retryAfterMs <= PEXELS_MAX_RETRY_AFTER_MS) {
              rateLimitRetried = true;
              delay = retryAfterMs + Math.round(random() * RATE_LIMIT_JITTER_MS);
            }
          } else if (isRetryable(error)) {
            delay = Math.round(random() * Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS));
          }
        }
        log({
          event: delay === null ? "stock.error" : "stock.retry",
          op,
          provider: "pexels",
          attempt,
          ms: Date.now() - started,
          errorKind: error.kind,
          ...(error.status !== null ? { status: error.status } : {}),
          ...(providerPhotoId ? { providerPhotoId } : {}),
        });
        if (delay === null) throw error;
        await sleep(delay);
      }
    }
  }

  async function searchPage(args: Parameters<StockProvider["searchPage"]>[0]): Promise<StockSearchPage> {
    assertTermsCurrent("search", undefined);
    const { subject, orientation, page, perPage: askedPerPage } = parseStockSearchArgs(args);
    const perPage = askedPerPage ?? PEXELS_DEFAULT_PER_PAGE;
    const url = new URL(PEXELS_SEARCH_URL);
    url.searchParams.set("query", subject);
    url.searchParams.set("orientation", orientation);
    url.searchParams.set("per_page", String(perPage));
    url.searchParams.set("page", String(page));

    const { value, attempt, ms, status } = await request("search", url.toString(), true, searchTimeoutMs, undefined, async (res) => {
      let body: unknown;
      try {
        body = await res.json();
      } catch (cause) {
        const name = typeof cause === "object" && cause !== null ? (cause as { name?: unknown }).name : undefined;
        if (name === "TimeoutError" || name === "AbortError") throw cause;
        throw new StockError("malformed_response", "Pexels search returned a body that is not JSON", { status: res.status, cause });
      }
      const envelope = SearchEnvelope.safeParse(body);
      if (!envelope.success) {
        throw new StockError("malformed_response", "Pexels search returned an unexpected shape", { status: res.status });
      }
      return { envelope: envelope.data, rateLimit: readRateLimit(res.headers) };
    });

    const { envelope, rateLimit } = value;
    const candidates: StockCandidate[] = [];
    for (const raw of envelope.photos) {
      const candidate = pexelsCandidateFrom(raw);
      if (candidate) candidates.push(candidate);
    }
    const dropped = envelope.photos.length - candidates.length;
    log({
      event: "stock.ok",
      op: "search",
      provider: "pexels",
      attempt,
      ms,
      status,
      count: candidates.length,
      dropped,
      ...(rateLimit ? { rateLimitRemaining: rateLimit.remaining } : {}),
    });
    return {
      candidates,
      page: envelope.page,
      perPage: envelope.per_page,
      totalResults: envelope.total_results ?? null,
      hasNextPage: typeof envelope.next_page === "string" && envelope.next_page !== "",
      dropped,
      rateLimit,
      providerLink: PEXELS_PROVIDER_LINK,
    };
  }

  return {
    name: "pexels",

    searchPage,

    async search(args) {
      return (await searchPage(args)).candidates;
    },

    async fetchForStorage(candidate): Promise<StockFetchResult> {
      assertTermsCurrent("fetchForStorage", undefined);
      // Gate first: the zod parse, the provider match, the serve policy
      // (a hotlink-required candidate is refused here), then the Pexels pins.
      // No request is made for a candidate that fails any of them.
      const c = assertStorable("pexels", candidate);
      assertPexelsCandidate(c);
      const sourceUrl = c.fullUrl;
      const { value: bytes, attempt, ms, status } = await request(
        "fetchForStorage",
        sourceUrl,
        false,
        downloadTimeoutMs,
        c.providerPhotoId,
        (res) => readCapped(res, MAX_STOCK_BYTES, c.providerPhotoId),
      );
      let result: StockFetchResult;
      try {
        result = finishForStorage({ provider: "pexels", candidate: c, bytes, retrievedAt: now(), sourceUrl });
      } catch (error) {
        log({
          event: "stock.error",
          op: "fetchForStorage",
          provider: "pexels",
          attempt,
          ms,
          status,
          providerPhotoId: c.providerPhotoId,
          ...(error instanceof StockError ? { errorKind: error.kind } : {}),
        });
        throw error;
      }
      log({ event: "stock.ok", op: "fetchForStorage", provider: "pexels", attempt, ms, status, providerPhotoId: c.providerPhotoId });
      return result;
    },
  };
}
