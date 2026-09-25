/**
 * The live stock bytes store: Supabase Storage's HTTP API, plain `fetch`,
 * the service-role key. ADR-0005, ADR-0019 decision 3, ADR-0020 decision 3.
 *
 * SERVER ONLY. Importing this module runs the db provider's runtime guard,
 * which throws in a browser before anything reads the key, and the factory
 * runs it again. The key and URL come from the same server-only names and
 * the same validation as the database client (`../db/guard`): a missing or
 * anon key, or a service key exposed under a NEXT_PUBLIC_ name, is refused
 * with `not_configured` before any request.
 *
 * No SDK. `@supabase/supabase-js` stays confined to `db/client.ts` and
 * `db/postgres.ts` (db/separation.test.ts); this file speaks the Storage
 * REST API directly, with the headers supabase-js sends for any key
 * (`apikey` plus `Authorization: Bearer`):
 *
 *   POST /storage/v1/object/stock-photos/<id>/<file>
 *        content-type: the rendition's type; x-upsert: false; body: the bytes
 *   GET  /storage/v1/object/stock-photos/<id>/<file>
 *        only after Storage says the object exists, to compare bytes
 *   GET  /storage/v1/object/stock-photos/<id>/<W>.<fmt>
 *        `read`: one variant for the tenant-host `/_media` route, the same
 *        authenticated GET, variant paths only
 *
 * Never overwrites. Uploads send `x-upsert: false`, so an object already at
 * a path answers "already exists" instead of being replaced. That answer is
 * then settled by reading the object back: identical bytes are a repeat of
 * this put (a retry after a timeout whose first attempt landed, or a second
 * run over the same library id) and pass; anything else is `conflict`. So a
 * retried upload is safe to send and reviewed bytes are never replaced.
 *
 * Retries: 429, 5xx, timeouts and transport failures, with full jitter,
 * `maxAttempts` in all, an explicit per-request deadline. Storage renders
 * most errors as HTTP 400 with the real status in the JSON body's
 * `statusCode` (its error handler, read 2026-09-25); only `statusCode` and
 * `code` are read from a body, each against a fixed pattern, and nothing
 * from a body reaches an error or a log.
 *
 * Not exercised against a live project: the `stock-photos` bucket does not
 * exist yet (the queen creates it with 0011). Request shapes are proven only
 * against a scripted `fetch` in `supabase.test.ts`.
 */

import { assertServerRuntime, readDbConfig, type EnvSource } from "../db/guard";
import { DbError } from "../db/errors";
import { PEXELS_PAGE_PREFIX } from "../db/rules";
import { MAX_STOCK_BYTES } from "../stock/provenance";
import { StorageError, type StorageErrorKind } from "./errors";
import { defaultStorageLogger, type StorageLogger } from "./log";
import { objectKey, parseStockVariantPath, STOCK_PHOTOS_BUCKET, variantName } from "./paths";
import { renderStockRenditions, sameBytes } from "./reencode";
import type { StockBytesPut, StockBytesStore, StockRendition, StockRenditionName, StockVariantObject } from "./types";

// Evaluated on first import. In a browser this throws before the key is read.
assertServerRuntime();

export const STORAGE_TIMEOUT_MS = 20_000;
export const STORAGE_MAX_ATTEMPTS = 3;
/** The object's own Cache-Control in Storage. The bucket is private and nothing is served from Storage to a browser (ADR-0019 decision 3). */
export const STOCK_OBJECT_CACHE_CONTROL = "max-age=0";
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 4_000;
/** An error body is small; anything longer is not read further. */
const ERROR_BODY_LIMIT = 4_096;

export interface SupabaseStockBytesOptions {
  /** Defaults to `process.env`. */
  readonly env?: EnvSource;
  /** Injected in tests so no request leaves the process. */
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxAttempts?: number;
  readonly logger?: StorageLogger;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Returns [0, 1). */
  readonly random?: () => number;
}

const REFUSALS: ReadonlySet<StorageErrorKind> = new Set([
  "invalid_request",
  "unsupported_image",
  "undecodable",
  "too_large",
  "below_floor",
  "over_budget",
  "conflict",
]);

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

interface Failure {
  readonly error: StorageError;
  /** Storage said the object already exists. */
  readonly duplicate: boolean;
}

/** Reads `statusCode` and `code` from an error body, each against a fixed pattern, and nothing else. */
async function classify(response: Response): Promise<Failure> {
  let bodyStatus: number | null = null;
  const codes = new Set<string>();
  try {
    const text = (await response.text()).slice(0, ERROR_BODY_LIMIT);
    const parsed = JSON.parse(text) as { statusCode?: unknown; code?: unknown; error?: unknown };
    if (typeof parsed.statusCode === "string" && /^\d{3}$/.test(parsed.statusCode)) bodyStatus = Number(parsed.statusCode);
    if (typeof parsed.statusCode === "number" && Number.isInteger(parsed.statusCode)) bodyStatus = parsed.statusCode;
    // Current Storage sends `code` (NoSuchBucket, ResourceAlreadyExists);
    // older builds sent only `error` ("Bucket not found", "Duplicate").
    // Compared against known values, never carried.
    for (const field of [parsed.code, parsed.error]) {
      if (typeof field === "string" && /^[A-Za-z_ ]{1,64}$/.test(field)) codes.add(field);
    }
  } catch {
    // Not JSON: the HTTP status alone decides.
  }
  const status = bodyStatus ?? response.status;
  const at = { status };
  if (status === 409 || codes.has("ResourceAlreadyExists") || codes.has("Duplicate")) {
    return { duplicate: true, error: new StorageError("conflict", "An object is already stored at that path.", at) };
  }
  const fail = (kind: StorageErrorKind, detail: string): Failure => ({ duplicate: false, error: new StorageError(kind, detail, at) });
  if (status === 404 && (codes.has("NoSuchBucket") || codes.has("Bucket not found"))) {
    return fail("not_found", `The ${STOCK_PHOTOS_BUCKET} bucket does not exist. Create it, private, before storing stock photos.`);
  }
  if (status === 404) return fail("not_found", "Storage has no such object.");
  if (status === 401 || status === 403) return fail("unauthorized", "Storage refused the service-role key.");
  if (status === 413) return fail("too_large", "Storage refused the object as too large for the bucket's size limit.");
  if (status === 415) return fail("invalid_request", "Storage refused the content type; check the bucket's allowed MIME types.");
  if (status === 429) return fail("rate_limited", "Storage kept answering 429.");
  if (status >= 500) return fail("upstream", "Storage kept answering 5xx.");
  return fail("invalid_request", "Storage refused the request.");
}

/**
 * Builds the live store. Throws `StorageError` kind `not_configured` before
 * constructing anything when the env is missing or unsafe; makes no request.
 */
export function supabaseStockBytesStore(options: SupabaseStockBytesOptions = {}): StockBytesStore {
  assertServerRuntime();
  let config: { url: string; serviceRoleKey: string };
  try {
    config = readDbConfig(options.env ?? process.env);
  } catch (error) {
    // DbError messages here are fixed text naming env variables, never values.
    const detail = error instanceof DbError ? error.message : "configuration unreadable";
    throw new StorageError("not_configured", `Stock storage uses the database's server-only configuration: ${detail}`);
  }

  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? STORAGE_MAX_ATTEMPTS);
  const log = options.logger ?? defaultStorageLogger;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = options.random ?? Math.random;
  const auth = { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}` };

  const objectUrl = (rendition: StockRendition) => `${config.url}/storage/v1/object/${STOCK_PHOTOS_BUCKET}/${objectKey(rendition.path)}`;

  function backoff(attempt: number, retryAfterSeconds: number | null): number {
    if (retryAfterSeconds !== null) return Math.min(retryAfterSeconds * 1000, MAX_BACKOFF_MS);
    return Math.round(random() * Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS));
  }

  async function send(op: "upload" | "verify" | "read", rendition: StockRenditionName, url: string, init: RequestInit): Promise<Response> {
    for (let attempt = 1; ; attempt += 1) {
      const started = Date.now();
      const deadline = AbortSignal.timeout(timeoutMs);
      const last = attempt >= maxAttempts;
      let response: Response;
      try {
        response = await doFetch(url, { ...init, signal: deadline, cache: "no-store", redirect: "error" });
      } catch (error) {
        const timedOut = deadline.aborted || isTimeout(error);
        const kind: StorageErrorKind = timedOut ? "timeout" : "transport";
        log({ event: last ? "storage.error" : "storage.retry", op, rendition, attempt, ms: Date.now() - started, errorKind: kind });
        if (last) throw new StorageError(kind, timedOut ? `The request exceeded ${timeoutMs} ms.` : "The request did not complete.");
        await sleep(backoff(attempt, null));
        continue;
      }
      if (!(response.status === 429 || response.status >= 500) || last) return response;
      const header = response.headers.get("retry-after");
      const retryAfter = header && /^\d+$/.test(header) ? Number(header) : null;
      // The body is not read: it can echo the object key.
      await response.body?.cancel().catch(() => undefined);
      log({ event: "storage.retry", op, rendition, attempt, ms: Date.now() - started, status: response.status });
      await sleep(backoff(attempt, retryAfter));
    }
  }

  /** Settles "already exists": identical bytes pass, anything else is `conflict`. */
  async function verify(rendition: StockRendition): Promise<void> {
    const started = Date.now();
    const response = await send("verify", rendition.name, objectUrl(rendition), { method: "GET", headers: auth });
    if (!response.ok) {
      const failure = await classify(response);
      if (failure.error.kind === "not_found") {
        throw new StorageError("malformed_response", "Storage reported the object as existing, then as missing.", { status: response.status });
      }
      throw failure.error;
    }
    const length = Number(response.headers.get("content-length") ?? "0");
    if (length > MAX_STOCK_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new StorageError("conflict", `The object already stored at the ${rendition.name} path is not this rendition; nothing is overwritten.`);
    }
    const stored = new Uint8Array(await response.arrayBuffer());
    if (!sameBytes(stored, rendition.bytes)) {
      log({ event: "storage.refused", op: "verify", rendition: rendition.name, ms: Date.now() - started, errorKind: "conflict" });
      throw new StorageError("conflict", `The object already stored at the ${rendition.name} path is not this rendition; nothing is overwritten.`);
    }
    log({ event: "storage.ok", op: "verify", rendition: rendition.name, ms: Date.now() - started, bytes: stored.length });
  }

  async function upload(rendition: StockRendition): Promise<void> {
    const started = Date.now();
    const response = await send("upload", rendition.name, objectUrl(rendition), {
      method: "POST",
      headers: {
        ...auth,
        "content-type": rendition.contentType,
        "cache-control": STOCK_OBJECT_CACHE_CONTROL,
        "x-upsert": "false",
      },
      // A fresh ArrayBuffer-backed view, so the body type is exact and a retry resends the same bytes.
      body: new Uint8Array(rendition.bytes),
    });
    if (response.ok) {
      let key: unknown;
      try {
        key = ((await response.json()) as { Key?: unknown }).Key;
      } catch {
        throw new StorageError("malformed_response", "Storage answered an upload with a body that is not JSON.", { status: response.status });
      }
      if (key !== undefined && key !== rendition.path) {
        throw new StorageError("malformed_response", "Storage answered an upload with a different object key.", { status: response.status });
      }
      log({ event: "storage.ok", op: "upload", rendition: rendition.name, ms: Date.now() - started, bytes: rendition.bytes.length });
      return;
    }
    const failure = await classify(response);
    if (failure.duplicate) return verify(rendition);
    throw failure.error;
  }

  /**
   * One variant for serving. A 404 (no such object, or no bucket yet) is null,
   * so the route answers its own 404; every other failure throws, classified
   * exactly as an upload's. The length is checked against the header before
   * the body is read and against the bytes after, both at the store's ceiling.
   */
  async function read(path: string): Promise<StockVariantObject | null> {
    const parsed = parseStockVariantPath(path);
    if (!parsed) throw new StorageError("invalid_request", "Only a stock variant path can be read.");
    const rendition = variantName(parsed.width, parsed.format);
    const started = Date.now();
    const url = `${config.url}/storage/v1/object/${STOCK_PHOTOS_BUCKET}/${objectKey(path)}`;
    const response = await send("read", rendition, url, { method: "GET", headers: auth });
    if (!response.ok) {
      const failure = await classify(response);
      log({ event: failure.error.kind === "not_found" ? "storage.refused" : "storage.error", op: "read", rendition, ms: Date.now() - started, errorKind: failure.error.kind, status: response.status });
      if (failure.error.kind === "not_found") return null;
      throw failure.error;
    }
    const length = Number(response.headers.get("content-length") ?? "0");
    if (length > MAX_STOCK_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new StorageError("too_large", `The stored ${rendition} is larger than the store reads.`, { status: response.status });
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > MAX_STOCK_BYTES) throw new StorageError("too_large", `The stored ${rendition} is larger than the store reads.`, { status: response.status });
    log({ event: "storage.ok", op: "read", rendition, ms: Date.now() - started, bytes: bytes.length });
    return { contentType: `image/${parsed.format}`, bytes };
  }

  return {
    read,
    async put(args: StockBytesPut) {
      const started = Date.now();
      try {
        // 0011 holds pexels rows only, so the live bucket takes Pexels credits only.
        const renditions = await renderStockRenditions(args, { pagePrefix: PEXELS_PAGE_PREFIX });
        // Variants first, the master last: a master on file means the set is complete.
        for (const rendition of renditions) await upload(rendition);
        const bytes = renditions.reduce((n, r) => n + r.bytes.length, 0);
        log({ event: "storage.ok", op: "put", ms: Date.now() - started, renditions: renditions.length, bytes });
      } catch (raw) {
        const error = raw instanceof StorageError ? raw : new StorageError("malformed_response", "Unexpected storage failure.");
        log({
          event: REFUSALS.has(error.kind) ? "storage.refused" : "storage.error",
          op: "put",
          ms: Date.now() - started,
          errorKind: error.kind,
          ...(error.status !== null ? { status: error.status } : {}),
        });
        throw error;
      }
    },
  };
}
