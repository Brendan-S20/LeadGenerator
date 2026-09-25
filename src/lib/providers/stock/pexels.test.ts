/**
 * `pexelsStockProvider` against a scripted fetch: the real request path, with
 * `fetch` injected so nothing leaves the process. This proves the request
 * shapes the adapter sends and how it reads responses and errors, against the
 * API shape documented at pexels.com/api/documentation (read 2026-09-25). It
 * does not prove Pexels answers that way; the queen's one live smoke call does.
 */

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isStockError, StockError } from "./errors";
import { fakeStockProvider } from "./fake";
import type { StockLogRecord } from "./log";
import {
  PEXELS_API_KEY_ENV,
  PEXELS_MAX_RETRY_AFTER_MS,
  PEXELS_PROVIDER_LINK,
  PEXELS_RATE_LIMIT_WARN_BELOW,
  PEXELS_SEARCH_URL,
  PEXELS_TERMS_MAX_AGE_DAYS,
  PEXELS_TERMS_READ_ON,
  PEXELS_TERMS_URL,
  PEXELS_TERMS_VERSION,
  assertPexelsTermsCurrent,
  parseRetryAfter,
  pexelsCandidateFrom,
  pexelsStockProvider,
  type PexelsOptions,
} from "./pexels";
import { isStockProvenance, MAX_STOCK_BYTES, parseStockCandidate } from "./provenance";
import type { StockCandidate } from "./types";

const KEY = "pexels_key_VALUE_MUST_NEVER_APPEAR_0123456789";
const SUBJECT = "Weathered cedar grain";
const NOW = new Date("2026-09-25T15:30:00.000Z");

/** The documented example photo, verbatim from pexels.com/api/documentation. */
const DOC_PHOTO = {
  id: 2014422,
  width: 3024,
  height: 3024,
  url: "https://www.pexels.com/photo/brown-rocks-during-golden-hour-2014422/",
  photographer: "Joey Farina",
  photographer_url: "https://www.pexels.com/@joey",
  photographer_id: 680589,
  avg_color: "#978E82",
  src: {
    original: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg",
    large2x: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&dpr=2&h=650&w=940",
    large: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&h=650&w=940",
    medium: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&h=350",
    small: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&h=130",
    portrait: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&fit=crop&h=1200&w=800",
    landscape: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&fit=crop&h=627&w=1200",
    tiny: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&dpr=1&fit=crop&h=200&w=280",
  },
  liked: false,
  alt: "Brown Rocks During Golden Hour",
};

const LANDSCAPE_PHOTO = {
  ...DOC_PHOTO,
  id: 1181244,
  width: 5184,
  height: 3456,
  url: "https://www.pexels.com/photo/wooden-surface-1181244/",
  photographer: "Sample Name",
  photographer_url: "https://www.pexels.com/@sample-name",
  src: {
    ...DOC_PHOTO.src,
    original: "https://images.pexels.com/photos/1181244/pexels-photo-1181244.jpeg",
    large: "https://images.pexels.com/photos/1181244/pexels-photo-1181244.jpeg?auto=compress&cs=tinysrgb&h=650&w=940",
  },
  alt: "Wooden Surface",
};

function searchBody(photos: unknown[], extra: Record<string, unknown> = {}) {
  return {
    total_results: 8000,
    page: 1,
    per_page: 15,
    photos,
    next_page: "https://api.pexels.com/v1/search/?page=2&per_page=15&query=weathered+cedar+grain",
    ...extra,
  };
}

const RATE_HEADERS = { "X-Ratelimit-Limit": "20000", "X-Ratelimit-Remaining": "19684", "X-Ratelimit-Reset": "1790400000" };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });

/** An error body that echoes the key, so a test can prove the adapter never reads an error body into anything. */
const echoingError = (status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: `bad key ${KEY}` }), { status, headers: { "content-type": "application/json", ...headers } });

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]);
const image = (bytes: Uint8Array<ArrayBuffer> = JPEG, headers: Record<string, string> = {}) =>
  new Response(bytes, { status: 200, headers: { "content-type": "image/jpeg", ...headers } });

interface Seen {
  url: URL;
  method: string;
  headers: Headers;
  init: RequestInit;
}

type Reply = Response | Error | ((req: Seen) => Response);

function harness(replies: Reply[], options: Partial<PexelsOptions> = {}) {
  const seen: Seen[] = [];
  const logs: StockLogRecord[] = [];
  const sleeps: number[] = [];
  const queue = [...replies];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req: Seen = {
      url: new URL(String(input)),
      method: (init?.method ?? "GET").toUpperCase(),
      headers: new Headers(init?.headers),
      init: init ?? {},
    };
    seen.push(req);
    const next = queue.shift();
    if (next === undefined) throw new Error("scripted fetch: no reply left");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(req) : next;
  }) as typeof fetch;
  const stock = pexelsStockProvider({
    apiKey: KEY,
    fetchImpl,
    logger: (record) => logs.push(record),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 0.5,
    now: () => NOW,
    ...options,
  });
  return { stock, seen, logs, sleeps, remaining: () => queue.length };
}

async function caught(promise: Promise<unknown>): Promise<StockError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(isStockError(error)).toBe(true);
  return error as StockError;
}

function expectNoLeak(logs: StockLogRecord[], ...extra: unknown[]): void {
  const text = JSON.stringify([logs, ...extra.map((e) => (e instanceof Error ? { name: e.name, message: e.message } : e))]);
  expect(text).not.toContain(KEY);
  expect(text.toLowerCase()).not.toContain(SUBJECT.toLowerCase());
  expect(text).not.toContain("api.pexels.com");
}

async function oneCandidate(): Promise<StockCandidate> {
  const { stock } = harness([json(searchBody([LANDSCAPE_PHOTO]), 200, RATE_HEADERS)]);
  const [candidate] = await stock.search({ subject: SUBJECT, orientation: "landscape" });
  return candidate!;
}

describe("pexels search: request shape", () => {
  it("GETs the documented endpoint with the bare key, query, orientation, per_page and page", async () => {
    const { stock, seen, logs } = harness([json(searchBody([DOC_PHOTO]), 200, RATE_HEADERS)]);
    await stock.search({ subject: SUBJECT, orientation: "landscape" });

    expect(seen).toHaveLength(1);
    const req = seen[0]!;
    expect(`${req.url.origin}${req.url.pathname}`).toBe(PEXELS_SEARCH_URL);
    expect(req.method).toBe("GET");
    expect([...req.url.searchParams.keys()].sort()).toEqual(["orientation", "page", "per_page", "query"]);
    expect(req.url.searchParams.get("query")).toBe(SUBJECT);
    expect(req.url.searchParams.get("orientation")).toBe("landscape");
    expect(req.url.searchParams.get("per_page")).toBe("15");
    expect(req.url.searchParams.get("page")).toBe("1");
    // Pexels' documented header: the key itself, no scheme.
    expect(req.headers.get("authorization")).toBe(KEY);
    expect(req.headers.get("accept")).toBe("application/json");
    expect(req.init.cache).toBe("no-store");
    expect(req.init.redirect).toBe("error");
    expect(req.init.signal).toBeInstanceOf(AbortSignal);
    expect(req.init.body).toBeUndefined();
    expectNoLeak(logs);
  });

  it("carries pagination: page and per_page as asked, next page from next_page", async () => {
    const { stock, seen } = harness([
      json(searchBody([DOC_PHOTO], { page: 3, per_page: 40, total_results: 200 }), 200),
      json(searchBody([DOC_PHOTO], { page: 5, per_page: 40, total_results: 200, next_page: undefined }), 200),
    ]);
    const third = await stock.searchPage({ subject: SUBJECT, orientation: "portrait", page: 3, perPage: 40 });
    expect(seen[0]!.url.searchParams.get("page")).toBe("3");
    expect(seen[0]!.url.searchParams.get("per_page")).toBe("40");
    expect(third).toMatchObject({ page: 3, perPage: 40, totalResults: 200, hasNextPage: true });

    const last = await stock.searchPage({ subject: SUBJECT, orientation: "portrait", page: 5, perPage: 40 });
    expect(last.hasNextPage).toBe(false);
  });

  it("sends each orientation filter as given", async () => {
    for (const orientation of ["landscape", "portrait", "square"] as const) {
      const { stock, seen } = harness([json(searchBody([]), 200)]);
      await stock.search({ subject: SUBJECT, orientation });
      expect(seen[0]!.url.searchParams.get("orientation")).toBe(orientation);
    }
  });

  it("encodes the subject as one query value: no parameter can be injected through it", async () => {
    const { stock, seen } = harness([json(searchBody([]), 200)]);
    await stock.search({ subject: "  slate & tile?page=9&per_page=80  ", orientation: "square" });
    const params = seen[0]!.url.searchParams;
    expect(params.get("query")).toBe("slate & tile?page=9&per_page=80");
    expect(params.getAll("page")).toEqual(["1"]);
    expect(params.getAll("per_page")).toEqual(["15"]);
  });

  it("refuses unusable arguments before any request: blank subject, bad orientation, page or per_page out of range", async () => {
    for (const args of [
      { subject: " ", orientation: "landscape" as const },
      { subject: SUBJECT, orientation: "wide" as unknown as "landscape" },
      { subject: SUBJECT, orientation: "landscape" as const, page: 0 },
      { subject: SUBJECT, orientation: "landscape" as const, perPage: 0 },
      { subject: SUBJECT, orientation: "landscape" as const, perPage: 81 },
      { subject: SUBJECT, orientation: "landscape" as const, perPage: 2.5 },
    ]) {
      const { stock, seen } = harness([]);
      expect((await caught(stock.search(args))).kind).toBe("invalid_request");
      expect(seen).toHaveLength(0);
    }
  });
});

describe("pexels search: mapping to the candidate schema", () => {
  it("maps the documented photo field for field, with the pinned licence and INV-29 duties", async () => {
    const { stock } = harness([json(searchBody([DOC_PHOTO]), 200, RATE_HEADERS)]);
    const [candidate] = await stock.search({ subject: SUBJECT, orientation: "square" });
    expect(candidate).toEqual({
      provider: "pexels",
      providerPhotoId: "2014422",
      photographer: { name: "Joey Farina", profileUrl: "https://www.pexels.com/@joey" },
      previewUrl: DOC_PHOTO.src.large,
      fullUrl: DOC_PHOTO.src.original,
      sourcePageUrl: DOC_PHOTO.url,
      width: 3024,
      height: 3024,
      license: {
        name: "Pexels License",
        termsUrl: "https://www.pexels.com/terms-of-service/",
        termsVersion: "Last updated: November 15th, 2024",
        termsReadOn: "2026-09-25",
      },
      duties: {
        serve: "store_required",
        attribution: {
          requirement: "requested",
          text: "Photo by Joey Farina on Pexels",
          links: [{ label: "Photo by Joey Farina on Pexels", url: DOC_PHOTO.url }],
        },
        downloadTrigger: null,
      },
    });
    expect(parseStockCandidate(candidate)).toEqual(candidate);
  });

  it("drops the provider's alt text and every field it does not use (bound 4: alt comes from a template)", async () => {
    const { stock } = harness([json(searchBody([DOC_PHOTO]), 200)]);
    const [candidate] = await stock.search({ subject: SUBJECT, orientation: "square" });
    const text = JSON.stringify(candidate);
    expect(text).not.toContain(DOC_PHOTO.alt);
    expect(text).not.toContain("avg_color");
    expect(text).not.toContain("680589");
  });

  it("drops, and counts, photos that cannot be credited or sit off the Pexels origins", async () => {
    const bad = [
      { ...DOC_PHOTO, id: 1, photographer: "   " },
      { ...DOC_PHOTO, id: 2, src: { ...DOC_PHOTO.src, original: "https://evil.example/2.jpeg" } },
      { ...DOC_PHOTO, id: 3, src: { ...DOC_PHOTO.src, large: "http://images.pexels.com/photos/3/p.jpeg" } },
      { ...DOC_PHOTO, id: 4, url: "https://pexels.com.evil.example/photo/4/" },
      { ...DOC_PHOTO, id: 5, photographer_url: "https://user:pw@www.pexels.com/@x" },
      { ...DOC_PHOTO, id: 6, src: undefined },
      { ...DOC_PHOTO, id: 7, width: 0 },
      "not a photo",
    ];
    const { stock, logs } = harness([json(searchBody([...bad, LANDSCAPE_PHOTO]), 200)]);
    const page = await stock.searchPage({ subject: SUBJECT, orientation: "landscape" });
    expect(page.candidates.map((c) => c.providerPhotoId)).toEqual(["1181244"]);
    expect(page.dropped).toBe(bad.length);
    expect(logs.at(-1)).toMatchObject({ event: "stock.ok", op: "search", count: 1, dropped: bad.length });
  });

  it("accepts a numeric string id, the only id form besides the documented integer", () => {
    expect(pexelsCandidateFrom({ ...DOC_PHOTO, id: "2014422" })?.providerPhotoId).toBe("2014422");
    expect(pexelsCandidateFrom({ ...DOC_PHOTO, id: "22 or 1=1" })).toBeNull();
  });

  it("carries the Pexels link a results surface must show, and an empty page as an empty array", async () => {
    const { stock } = harness([json(searchBody([], { next_page: undefined, total_results: 0 }), 200)]);
    const page = await stock.searchPage({ subject: SUBJECT, orientation: "landscape" });
    expect(page.candidates).toEqual([]);
    expect(page.providerLink).toEqual(PEXELS_PROVIDER_LINK);
    expect(PEXELS_PROVIDER_LINK.url).toBe("https://www.pexels.com");
  });
});

describe("pexels search: rate limit as data", () => {
  it("records X-Ratelimit-Limit, -Remaining and -Reset, and logs the remaining count", async () => {
    const { stock, logs } = harness([json(searchBody([DOC_PHOTO]), 200, RATE_HEADERS)]);
    const page = await stock.searchPage({ subject: SUBJECT, orientation: "square" });
    expect(page.rateLimit).toEqual({ limit: 20000, remaining: 19684, resetAt: "2026-09-26T05:20:00.000Z", low: false });
    expect(logs.at(-1)).toMatchObject({ event: "stock.ok", rateLimitRemaining: 19684 });
  });

  it("flags low when remaining falls under the warning floor, so the CLI can warn", async () => {
    const { stock } = harness([
      json(searchBody([DOC_PHOTO]), 200, { ...RATE_HEADERS, "X-Ratelimit-Remaining": String(PEXELS_RATE_LIMIT_WARN_BELOW - 1) }),
    ]);
    expect((await stock.searchPage({ subject: SUBJECT, orientation: "square" })).rateLimit?.low).toBe(true);
  });

  it("reports null when the headers are absent or unreadable", async () => {
    const { stock } = harness([json(searchBody([]), 200), json(searchBody([]), 200, { "X-Ratelimit-Remaining": "lots" })]);
    expect((await stock.searchPage({ subject: SUBJECT, orientation: "square" })).rateLimit).toBeNull();
    expect((await stock.searchPage({ subject: SUBJECT, orientation: "square" })).rateLimit).toBeNull();
  });
});

describe("pexels search: failures", () => {
  for (const status of [401, 403]) {
    it(`${status} is unauthorized, never retried, names the variable and never the key or the body`, async () => {
      const { stock, seen, logs, sleeps } = harness([echoingError(status), json(searchBody([]), 200)]);
      const err = await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }));
      expect(err.kind).toBe("unauthorized");
      expect(err.status).toBe(status);
      expect(err.message).toContain(PEXELS_API_KEY_ENV);
      expect(err.message).not.toContain(KEY);
      expect(seen).toHaveLength(1);
      expect(sleeps).toEqual([]);
      expect(logs).toEqual([
        expect.objectContaining({ event: "stock.error", op: "search", provider: "pexels", attempt: 1, status, errorKind: "unauthorized" }),
      ]);
      expectNoLeak(logs, err, String(err.cause ?? ""));
    });
  }

  it("429 with Retry-After: waits it out once, with jitter on top, then succeeds", async () => {
    const { stock, seen, sleeps, logs } = harness([echoingError(429, { "Retry-After": "2" }), json(searchBody([DOC_PHOTO]), 200)]);
    const results = await stock.search({ subject: SUBJECT, orientation: "landscape" });
    expect(results).toHaveLength(1);
    expect(seen).toHaveLength(2);
    expect(sleeps).toEqual([2000 + 125]);
    expect(logs[0]).toMatchObject({ event: "stock.retry", attempt: 1, status: 429, errorKind: "rate_limited" });
    expect(seen[1]!.headers.get("authorization")).toBe(KEY);
  });

  it("429 twice: one retry only, then rate_limited, even with attempts to spare", async () => {
    const { stock, seen, sleeps } = harness(
      [echoingError(429, { "Retry-After": "1" }), echoingError(429, { "Retry-After": "1" }), json(searchBody([]), 200)],
      { maxAttempts: 5 },
    );
    const err = await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }));
    expect(err.kind).toBe("rate_limited");
    expect(err.attempts).toBe(2);
    expect(seen).toHaveLength(2);
    expect(sleeps).toHaveLength(1);
  });

  it("429 without Retry-After fails at once: no guessing at a wait", async () => {
    const { stock, seen, sleeps } = harness([echoingError(429), json(searchBody([]), 200)]);
    expect((await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }))).kind).toBe("rate_limited");
    expect(seen).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("429 with a Retry-After over a minute fails at once rather than hanging the caller", async () => {
    const seconds = PEXELS_MAX_RETRY_AFTER_MS / 1000 + 1;
    const { stock, seen, sleeps } = harness([echoingError(429, { "Retry-After": String(seconds) }), json(searchBody([]), 200)]);
    expect((await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }))).kind).toBe("rate_limited");
    expect(seen).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("429 with an HTTP-date Retry-After waits until that date", async () => {
    const at = new Date(NOW.getTime() + 5_000).toUTCString();
    const { stock, sleeps } = harness([echoingError(429, { "Retry-After": at }), json(searchBody([]), 200)]);
    await stock.search({ subject: SUBJECT, orientation: "landscape" });
    expect(sleeps).toEqual([5_000 + 125]);
  });

  it("5xx retries with full jitter up to maxAttempts, then fails as upstream", async () => {
    const { stock, seen, sleeps, logs } = harness([echoingError(502), echoingError(503), echoingError(500), json(searchBody([]), 200)]);
    const err = await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }));
    expect(err.kind).toBe("upstream");
    expect(err.attempts).toBe(3);
    expect(seen).toHaveLength(3);
    // random() is 0.5: half of 250 then half of 500.
    expect(sleeps).toEqual([125, 250]);
    expect(logs.map((l) => l.event)).toEqual(["stock.retry", "stock.retry", "stock.error"]);
    expectNoLeak(logs, err);
  });

  it("5xx then 200 recovers", async () => {
    const { stock, seen } = harness([echoingError(503), json(searchBody([DOC_PHOTO]), 200)]);
    expect(await stock.search({ subject: SUBJECT, orientation: "landscape" })).toHaveLength(1);
    expect(seen).toHaveLength(2);
  });

  it("caps attempts at five whatever the option says: retries are never unbounded", async () => {
    const replies = Array.from({ length: 20 }, () => echoingError(503));
    const { stock, seen } = harness(replies, { maxAttempts: 1_000 });
    expect((await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }))).attempts).toBe(5);
    expect(seen).toHaveLength(5);
  });

  it("maxAttempts 1 means no retry at all, 429 included", async () => {
    const { stock, seen } = harness([echoingError(429, { "Retry-After": "1" }), json(searchBody([]), 200)], { maxAttempts: 1 });
    expect((await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }))).kind).toBe("rate_limited");
    expect(seen).toHaveLength(1);
  });

  it("a timeout and a transport failure are retried, then surface typed", async () => {
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    const transport = new TypeError(`fetch failed for ${PEXELS_SEARCH_URL}?query=${SUBJECT}`);
    const { stock, seen, logs } = harness([timeout, transport, timeout]);
    const err = await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }));
    expect(err.kind).toBe("timeout");
    expect(seen).toHaveLength(3);
    expect(logs.map((l) => l.errorKind)).toEqual(["timeout", "transport", "timeout"]);
    expect(err.message).not.toContain(SUBJECT);
    expectNoLeak(logs, err);
  });

  it("a 200 that is not JSON, or not the documented shape, is malformed and not retried", async () => {
    for (const reply of [
      new Response("<html>maintenance</html>", { status: 200, headers: { "content-type": "text/html" } }),
      json({ photos: "nope" }, 200),
      json({ page: 1, per_page: 15 }, 200),
    ]) {
      const { stock, seen } = harness([reply, json(searchBody([]), 200)]);
      expect((await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }))).kind).toBe("malformed_response");
      expect(seen).toHaveLength(1);
    }
  });

  it("other 4xx are invalid_request and not retried", async () => {
    const { stock, seen } = harness([echoingError(400), json(searchBody([]), 200)]);
    expect((await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }))).kind).toBe("invalid_request");
    expect(seen).toHaveLength(1);
  });
});

describe("pexels fetchForStorage", () => {
  it("GETs src.original exactly, without the key, and returns the full INV-29 record", async () => {
    const candidate = await oneCandidate();
    const { stock, seen, logs } = harness([image()]);
    const result = await stock.fetchForStorage(candidate);

    expect(seen).toHaveLength(1);
    const req = seen[0]!;
    expect(req.url.toString()).toBe(LANDSCAPE_PHOTO.src.original);
    expect(req.method).toBe("GET");
    // The image host needs no key, so it never receives one.
    expect(req.headers.get("authorization")).toBeNull();
    expect([...req.headers.values()].join(" ")).not.toContain(KEY);
    expect(req.init.cache).toBe("no-store");
    expect(req.init.redirect).toBe("error");
    expect(req.init.signal).toBeInstanceOf(AbortSignal);

    const sha = createHash("sha256").update(JPEG).digest("hex");
    expect(result.contentType).toBe("image/jpeg");
    expect(Array.from(result.bytes)).toEqual(Array.from(JPEG));
    expect(result.sha256).toBe(sha);
    expect(result.sourceUrl).toBe(LANDSCAPE_PHOTO.src.original);
    expect([result.width, result.height]).toEqual([5184, 3456]);
    expect(isStockProvenance(result.provenance)).toBe(true);
    expect({ ...result.provenance }).toEqual({
      license: "pexels",
      provider: "pexels",
      providerPhotoId: "1181244",
      photographerName: "Sample Name",
      photographerProfileUrl: "https://www.pexels.com/@sample-name",
      sourcePageUrl: "https://www.pexels.com/photo/wooden-surface-1181244/",
      licenseName: "Pexels License",
      termsUrl: PEXELS_TERMS_URL,
      termsVersion: PEXELS_TERMS_VERSION,
      termsReadOn: PEXELS_TERMS_READ_ON,
      retrievedAt: NOW.toISOString(),
      sourceUrl: LANDSCAPE_PHOTO.src.original,
      sourceSha256: sha,
      attributionRequirement: "requested",
      attributionText: "Photo by Sample Name on Pexels",
    });
    expect(logs).toEqual([expect.objectContaining({ event: "stock.ok", op: "fetchForStorage", providerPhotoId: "1181244", status: 200 })]);
    expectNoLeak(logs);
  });

  it("the record's URLs meet ADR-0020's 0011 CHECK hosts", async () => {
    const { stock } = harness([image()]);
    const { provenance } = await stock.fetchForStorage(await oneCandidate());
    expect(provenance.sourcePageUrl.startsWith("https://www.pexels.com/")).toBe(true);
    expect(provenance.photographerProfileUrl.startsWith("https://www.pexels.com/")).toBe(true);
    expect(provenance.sourceUrl.startsWith("https://images.pexels.com/")).toBe(true);
    expect(provenance.termsUrl).toBe("https://www.pexels.com/terms-of-service/");
  });

  it("refuses bytes that are not JPEG, PNG or WebP, whatever the Content-Type says, without retrying", async () => {
    const html = new TextEncoder().encode("<html>blocked</html>");
    const { stock, seen, logs } = harness([image(html), image()]);
    const err = await caught(stock.fetchForStorage(await oneCandidate()));
    expect(err.kind).toBe("malformed_response");
    expect(seen).toHaveLength(1);
    expect(logs.at(-1)).toMatchObject({ event: "stock.error", op: "fetchForStorage", errorKind: "malformed_response" });
  });

  it("refuses a declared size over the cap without reading the body", async () => {
    const { stock } = harness([image(JPEG, { "content-length": String(MAX_STOCK_BYTES + 1) })]);
    expect((await caught(stock.fetchForStorage(await oneCandidate()))).kind).toBe("malformed_response");
  });

  it("stops reading a streamed body the moment it passes the cap", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    chunk.set(JPEG);
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(chunk);
      },
    });
    const { stock } = harness([new Response(body, { status: 200 })]);
    expect((await caught(stock.fetchForStorage(await oneCandidate()))).kind).toBe("malformed_response");
    expect(pulled).toBeLessThanOrEqual(MAX_STOCK_BYTES / chunk.byteLength + 2);
  });

  it("404 is not_found and not retried", async () => {
    const { stock, seen } = harness([echoingError(404), image()]);
    const err = await caught(stock.fetchForStorage(await oneCandidate()));
    expect(err.kind).toBe("not_found");
    expect(err.providerPhotoId).toBe("1181244");
    expect(seen).toHaveLength(1);
  });

  it("5xx then 200 recovers; 429 with Retry-After is retried once", async () => {
    const a = harness([echoingError(503), image()]);
    expect((await a.stock.fetchForStorage(await oneCandidate())).contentType).toBe("image/jpeg");
    expect(a.seen).toHaveLength(2);

    const b = harness([echoingError(429, { "Retry-After": "3" }), echoingError(429, { "Retry-After": "3" }), image()]);
    expect((await caught(b.stock.fetchForStorage(await oneCandidate()))).kind).toBe("rate_limited");
    expect(b.seen).toHaveLength(2);
    expect(b.sleeps).toEqual([3_125]);
  });

  describe("refusals before any request", () => {
    const cases: Array<[string, (c: StockCandidate) => unknown, string]> = [
      ["a candidate from another provider", (c) => ({ ...c, provider: "fake" }), "invalid_candidate"],
      ["a hotlink-required candidate", (c) => ({ ...c, duties: { ...c.duties, serve: "hotlink_required" } }), "storage_forbidden"],
      ["a full URL off images.pexels.com", (c) => ({ ...c, fullUrl: "https://evil.example/pexels-photo.jpeg" }), "invalid_candidate"],
      ["a full URL on a lookalike host", (c) => ({ ...c, fullUrl: "https://images.pexels.com.evil.example/p.jpeg" }), "invalid_candidate"],
      ["a photo page off www.pexels.com", (c) => ({ ...c, sourcePageUrl: "https://example.com/photo/1" }), "invalid_candidate"],
      ["a stale terms version", (c) => ({ ...c, license: { ...c.license, termsVersion: "Last updated: May 1st, 2023" } }), "invalid_candidate"],
      ["another read date", (c) => ({ ...c, license: { ...c.license, termsReadOn: "2026-01-01" } }), "invalid_candidate"],
      ["another terms URL", (c) => ({ ...c, license: { ...c.license, termsUrl: "https://www.pexels.com/license/" } }), "invalid_candidate"],
      ["an unknown licence name", (c) => ({ ...c, license: { ...c.license, name: "Royalty Free" } }), "invalid_candidate"],
      [
        "a credit other than the template",
        (c) => ({ ...c, duties: { ...c.duties, attribution: { requirement: "requested", text: "Photo by Northlight", links: [] } } }),
        "invalid_candidate",
      ],
      [
        "a download trigger Pexels does not have",
        (c) => ({ ...c, duties: { ...c.duties, downloadTrigger: { url: "https://api.pexels.com/x", method: "GET", authenticated: true } } }),
        "invalid_candidate",
      ],
      ["a candidate missing its terms version", (c) => ({ ...c, license: { ...c.license, termsVersion: undefined } }), "invalid_candidate"],
    ];
    for (const [label, mutate, kind] of cases) {
      it(`refuses ${label}`, async () => {
        const broken = mutate(await oneCandidate()) as StockCandidate;
        const { stock, seen } = harness([image()]);
        expect((await caught(stock.fetchForStorage(broken))).kind).toBe(kind);
        expect(seen).toHaveLength(0);
      });
    }

    it("refuses a fake candidate, and the fake refuses a pexels one", async () => {
      const [fakeCandidate] = await fakeStockProvider().search({ subject: "x", orientation: "landscape" });
      const { stock, seen } = harness([image()]);
      expect((await caught(stock.fetchForStorage(fakeCandidate!))).kind).toBe("invalid_candidate");
      expect(seen).toHaveLength(0);
      expect((await caught(fakeStockProvider().fetchForStorage(await oneCandidate()))).kind).toBe("invalid_candidate");
    });
  });
});

describe("pexels adapter: construction and helpers", () => {
  it("refuses an empty key", () => {
    expect(() => pexelsStockProvider({ apiKey: "  " })).toThrow(/PEXELS_API_KEY/);
  });

  it("the provider object holds no readable key", () => {
    const { stock } = harness([]);
    expect(JSON.stringify(stock)).not.toContain(KEY);
    expect(Object.values(stock).map(String).join(" ")).not.toContain(KEY);
  });

  it("parseRetryAfter reads seconds and HTTP dates, and nothing else", () => {
    expect(parseRetryAfter("7", NOW)).toBe(7_000);
    expect(parseRetryAfter(new Date(NOW.getTime() + 9_000).toUTCString(), NOW)).toBe(9_000);
    expect(parseRetryAfter(new Date(NOW.getTime() - 9_000).toUTCString(), NOW)).toBe(0);
    expect(parseRetryAfter(null, NOW)).toBeNull();
    expect(parseRetryAfter("soon", NOW)).toBeNull();
    expect(parseRetryAfter("-3", NOW)).toBeNull();
    expect(parseRetryAfter("2026-09-25T15:30:09Z", NOW)).toBeNull();
  });
});

describe("INV-29 S1 change C1: every Pexels call stops 92 days after the terms read", () => {
  const LAST_MOMENT = new Date("2026-12-26T23:59:59.000Z");
  const FIRST_REFUSED = new Date("2026-12-27T00:00:00.000Z");

  it("pins 92 days from the 2026-09-25 read, last usable day 2026-12-26 UTC", () => {
    expect(PEXELS_TERMS_MAX_AGE_DAYS).toBe(92);
    expect(PEXELS_TERMS_READ_ON).toBe("2026-09-25");
    expect(() => assertPexelsTermsCurrent(LAST_MOMENT)).not.toThrow();
    expect(() => assertPexelsTermsCurrent(FIRST_REFUSED)).toThrow(StockError);
    expect(() => assertPexelsTermsCurrent(new Date("nope"))).toThrow(StockError);
  });

  it("at 2026-12-26T23:59:59Z search and fetchForStorage both proceed", async () => {
    const candidate = await oneCandidate();
    const { stock, seen } = harness([json(searchBody([DOC_PHOTO]), 200), image()], { now: () => LAST_MOMENT });
    expect(await stock.search({ subject: SUBJECT, orientation: "landscape" })).toHaveLength(1);
    expect((await stock.fetchForStorage(candidate)).provenance.retrievedAt).toBe(LAST_MOMENT.toISOString());
    expect(seen).toHaveLength(2);
  });

  it("at 2026-12-27T00:00:00Z both reject with not_configured, make no request, log the refusal, never show the key", async () => {
    const candidate = await oneCandidate();
    const { stock, seen, logs } = harness([json(searchBody([DOC_PHOTO]), 200), image()], { now: () => FIRST_REFUSED });

    const searchErr = await caught(stock.search({ subject: SUBJECT, orientation: "landscape" }));
    const pageErr = await caught(stock.searchPage({ subject: SUBJECT, orientation: "landscape" }));
    const fetchErr = await caught(stock.fetchForStorage(candidate));

    for (const err of [searchErr, pageErr, fetchErr]) {
      expect(err.kind).toBe("not_configured");
      expect(err.message).toContain(PEXELS_TERMS_READ_ON);
      expect(err.message).toContain("92 days");
      expect(err.message).toContain("INV-29");
      expect(err.message).toContain("PEXELS_TERMS_READ_ON");
      expect(err.message).not.toContain(KEY);
    }
    expect(seen).toHaveLength(0);
    expect(logs).toEqual([
      expect.objectContaining({ event: "stock.refused", op: "search", provider: "pexels", errorKind: "not_configured" }),
      expect.objectContaining({ event: "stock.refused", op: "search", provider: "pexels", errorKind: "not_configured" }),
      expect.objectContaining({ event: "stock.refused", op: "fetchForStorage", provider: "pexels", errorKind: "not_configured" }),
    ]);
    expectNoLeak(logs, searchErr, pageErr, fetchErr);
  });
});
