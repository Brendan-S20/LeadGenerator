/**
 * The Storage REST client both live stores share: plain `fetch`, the
 * service-role key, one bucket per client. ADR-0005, ADR-0021 decision 4.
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
 *   POST   /storage/v1/object/<bucket>/<key>   x-upsert: false; body: the bytes
 *   GET    /storage/v1/object/<bucket>/<key>   a verify read-back, a variant read,
 *                                              or the owner master for variants
 *   DELETE /storage/v1/object/<bucket>         JSON {"prefixes": [<key>, ...]},
 *                                              exact keys (storage-js `remove`)
 *   POST   /storage/v1/object/list/<bucket>    JSON {limit, offset, sortBy, prefix}
 *                                              (storage-js `list`), the stock
 *                                              orphan sweep only
 *
 * Never overwrites. Uploads send `x-upsert: false`, so an object already at
 * a key answers "already exists" instead of being replaced. That answer is
 * settled by reading the object back: identical bytes are a repeat of this
 * upload and pass; anything else is `conflict`.
 *
 * Retries: 429, 5xx, timeouts and transport failures, with full jitter,
 * `maxAttempts` in all, an explicit per-request deadline. Storage renders
 * most errors as HTTP 400 with the real status in the JSON body's
 * `statusCode` (its error handler, read 2026-09-25); only `statusCode` and
 * `code` are read from a body, each against a fixed pattern, and nothing
 * from a body reaches an error or a log.
 */

import { assertTestRequestSafe, ProductionTestEnvError } from "@/lib/env/prod-guard";
import { assertServerRuntime, readDbConfig, type EnvSource } from "../db/guard";
import { DbError } from "../db/errors";
import { StorageError, type StorageErrorKind, type StorageScope } from "./errors";
import { defaultStorageLogger, type StorageLogger, type StorageLogRecord } from "./log";
import type { StockRenditionName } from "./types";

// Evaluated on first import. In a browser this throws before the key is read.
assertServerRuntime();

export const STORAGE_TIMEOUT_MS = 20_000;
export const STORAGE_MAX_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 4_000;
/** An error body is small; anything longer is not read further. */
const ERROR_BODY_LIMIT = 4_096;

export interface StorageHttpOptions {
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

/** The kinds that are the boundary saying no, logged as `storage.refused`, not `storage.error`. */
export const REFUSALS: ReadonlySet<StorageErrorKind> = new Set([
  "invalid_request",
  "unsupported_image",
  "undecodable",
  "too_large",
  "below_floor",
  "over_budget",
  "conflict",
  "refused",
]);

type Op = StorageLogRecord["op"];

export interface UploadArgs {
  /** The key inside the bucket, no bucket prefix. */
  readonly key: string;
  /** The full `<bucket>/<key>` path, which Storage echoes as `Key` on success. */
  readonly path: string;
  readonly rendition: StockRenditionName;
  readonly contentType: string;
  readonly cacheControl: string;
  readonly bytes: Uint8Array;
}

export interface StorageHttp {
  readonly scope: StorageScope;
  readonly bucket: string;
  readonly log: (record: Omit<StorageLogRecord, "store">) => void;
  /** Stores one object, never overwriting; an identical object already there passes. */
  upload(args: UploadArgs): Promise<void>;
  /**
   * One object's bytes, or null on a 404 (no object, or no bucket). Every
   * other failure throws. The length is checked against the header before
   * the body is read and against the bytes after, both at `maxBytes`.
   */
  get(args: { op: Op; key: string; rendition: StockRenditionName; maxBytes: number }): Promise<Uint8Array | null>;
  /**
   * Deletes exactly these keys. Resolves with how many Storage reports
   * deleted; absent keys are not an error. Logs only its retries: the
   * caller logs the outcome.
   */
  remove(keys: readonly string[]): Promise<number>;
  /**
   * One directory level under `prefix` ("" for the bucket root, else
   * `<dir>/`), every page, in name order, at most `maxEntries` entries (then
   * `truncated`). Each entry is checked for shape; a malformed page throws
   * `malformed_response`. Names are returned to the caller and never logged.
   */
  list(prefix: string, maxEntries: number): Promise<{ entries: StorageListEntry[]; truncated: boolean }>;
}

/** One `list` row: a folder (`id` null, no times) or an object. */
export interface StorageListEntry {
  readonly name: string;
  readonly isFolder: boolean;
  /** `created_at` as epoch ms, or null when absent or unparseable. */
  readonly createdAtMs: number | null;
}

/** storage-js DEFAULT_SEARCH_OPTIONS' page size. */
export const STORAGE_LIST_PAGE = 100;

function listEntryOf(raw: unknown): StorageListEntry | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as { name?: unknown; id?: unknown; created_at?: unknown };
  if (typeof r.name !== "string" || r.name.length === 0 || r.name.length > 200) return null;
  if (r.id !== null && r.id !== undefined && typeof r.id !== "string") return null;
  const created = typeof r.created_at === "string" ? Date.parse(r.created_at) : Number.NaN;
  return { name: r.name, isFolder: r.id === null || r.id === undefined, createdAtMs: Number.isNaN(created) ? null : created };
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

interface Failure {
  readonly error: StorageError;
  /** Storage said the object already exists. */
  readonly duplicate: boolean;
}

/** Reads `statusCode` and `code` from an error body, each against a fixed pattern, and nothing else. */
async function classify(response: Response, bucket: string, scope: StorageScope): Promise<Failure> {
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
  const at = { status, scope };
  if (status === 409 || codes.has("ResourceAlreadyExists") || codes.has("Duplicate")) {
    return { duplicate: true, error: new StorageError("conflict", "An object is already stored at that path.", at) };
  }
  const fail = (kind: StorageErrorKind, detail: string): Failure => ({ duplicate: false, error: new StorageError(kind, detail, at) });
  if (status === 404 && (codes.has("NoSuchBucket") || codes.has("Bucket not found"))) {
    return fail("not_found", `The ${bucket} bucket does not exist. Create it, private, before storing ${scope === "owner" ? "owner photos" : "stock photos"}.`);
  }
  if (status === 404) return fail("not_found", "Storage has no such object.");
  if (status === 401 || status === 403) return fail("unauthorized", "Storage refused the service-role key.");
  if (status === 413) return fail("too_large", "Storage refused the object as too large for the bucket's size limit.");
  if (status === 415) return fail("invalid_request", "Storage refused the content type; check the bucket's allowed MIME types.");
  if (status === 429) return fail("rate_limited", "Storage kept answering 429.");
  if (status >= 500) return fail("upstream", "Storage kept answering 5xx.");
  return fail("invalid_request", "Storage refused the request.");
}

/** Constant-time is not needed here: both sides are our own encodes. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Builds a client for one bucket. Throws `StorageError` kind
 * `not_configured` before constructing anything when the env is missing or
 * unsafe; makes no request.
 */
export function storageHttp(bucket: string, scope: StorageScope, options: StorageHttpOptions = {}): StorageHttp {
  assertServerRuntime();
  let config: { url: string; serviceRoleKey: string };
  try {
    config = readDbConfig(options.env ?? process.env);
  } catch (error) {
    // #96, #223: the test guard's refusal passes through as itself.
    if (error instanceof ProductionTestEnvError) throw error;
    // DbError messages here are fixed text naming env variables, never values.
    const detail = error instanceof DbError ? error.message : "configuration unreadable";
    const what = scope === "owner" ? "Owner photo storage" : "Stock storage";
    throw new StorageError("not_configured", `${what} uses the database's server-only configuration: ${detail}`, { scope });
  }

  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? STORAGE_TIMEOUT_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? STORAGE_MAX_ATTEMPTS);
  const logger = options.logger ?? defaultStorageLogger;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = options.random ?? Math.random;
  const auth = { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}` };
  // The stock store's records predate the field; they stay as they were.
  const log = (record: Omit<StorageLogRecord, "store">) => logger(scope === "stock" ? record : { ...record, store: scope });
  const at = (status: number | null) => ({ status, scope });

  const objectUrl = (key: string) => `${config.url}/storage/v1/object/${bucket}/${key}`;

  function backoff(attempt: number, retryAfterSeconds: number | null): number {
    if (retryAfterSeconds !== null) return Math.min(retryAfterSeconds * 1000, MAX_BACKOFF_MS);
    return Math.round(random() * Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS));
  }

  async function send(op: Op, rendition: StockRenditionName | undefined, url: string, init: RequestInit): Promise<Response> {
    const tag = rendition !== undefined ? { rendition } : {};
    // #96, #223: under vitest, never out through the real fetch to a
    // non-loopback host. Outside the retry loop, so it is never retried.
    assertTestRequestSafe(url, options.fetchImpl);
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
        log({ event: last ? "storage.error" : "storage.retry", op, ...tag, attempt, ms: Date.now() - started, errorKind: kind });
        if (last) throw new StorageError(kind, timedOut ? `The request exceeded ${timeoutMs} ms.` : "The request did not complete.", at(null));
        await sleep(backoff(attempt, null));
        continue;
      }
      if (!(response.status === 429 || response.status >= 500) || last) return response;
      const header = response.headers.get("retry-after");
      const retryAfter = header && /^\d+$/.test(header) ? Number(header) : null;
      // The body is not read: it can echo the object key.
      await response.body?.cancel().catch(() => undefined);
      log({ event: "storage.retry", op, ...tag, attempt, ms: Date.now() - started, status: response.status });
      await sleep(backoff(attempt, retryAfter));
    }
  }

  /** Settles "already exists": identical bytes pass, anything else is `conflict`. */
  async function verify(args: UploadArgs): Promise<void> {
    const started = Date.now();
    const response = await send("verify", args.rendition, objectUrl(args.key), { method: "GET", headers: auth });
    if (!response.ok) {
      const failure = await classify(response, bucket, scope);
      if (failure.error.kind === "not_found") {
        throw new StorageError("malformed_response", "Storage reported the object as existing, then as missing.", at(response.status));
      }
      throw failure.error;
    }
    const refuse = () =>
      new StorageError("conflict", `The object already stored at the ${args.rendition} path is not this rendition; nothing is overwritten.`, at(null));
    const length = Number(response.headers.get("content-length") ?? "0");
    // Anything longer than what we meant to store cannot be it; not read.
    if (length > args.bytes.length) {
      await response.body?.cancel().catch(() => undefined);
      log({ event: "storage.refused", op: "verify", rendition: args.rendition, ms: Date.now() - started, errorKind: "conflict" });
      throw refuse();
    }
    const stored = new Uint8Array(await response.arrayBuffer());
    if (!sameBytes(stored, args.bytes)) {
      log({ event: "storage.refused", op: "verify", rendition: args.rendition, ms: Date.now() - started, errorKind: "conflict" });
      throw refuse();
    }
    log({ event: "storage.ok", op: "verify", rendition: args.rendition, ms: Date.now() - started, bytes: stored.length });
  }

  async function upload(args: UploadArgs): Promise<void> {
    const started = Date.now();
    const response = await send("upload", args.rendition, objectUrl(args.key), {
      method: "POST",
      headers: { ...auth, "content-type": args.contentType, "cache-control": args.cacheControl, "x-upsert": "false" },
      // A fresh ArrayBuffer-backed view, so the body type is exact and a retry resends the same bytes.
      body: new Uint8Array(args.bytes),
    });
    if (response.ok) {
      let key: unknown;
      try {
        key = ((await response.json()) as { Key?: unknown }).Key;
      } catch {
        throw new StorageError("malformed_response", "Storage answered an upload with a body that is not JSON.", at(response.status));
      }
      if (key !== undefined && key !== args.path) {
        throw new StorageError("malformed_response", "Storage answered an upload with a different object key.", at(response.status));
      }
      log({ event: "storage.ok", op: "upload", rendition: args.rendition, ms: Date.now() - started, bytes: args.bytes.length });
      return;
    }
    const failure = await classify(response, bucket, scope);
    if (failure.duplicate) return verify(args);
    throw failure.error;
  }

  async function get(args: { op: Op; key: string; rendition: StockRenditionName; maxBytes: number }): Promise<Uint8Array | null> {
    const started = Date.now();
    const response = await send(args.op, args.rendition, objectUrl(args.key), { method: "GET", headers: auth });
    if (!response.ok) {
      const failure = await classify(response, bucket, scope);
      log({
        event: failure.error.kind === "not_found" ? "storage.refused" : "storage.error",
        op: args.op,
        rendition: args.rendition,
        ms: Date.now() - started,
        errorKind: failure.error.kind,
        status: response.status,
      });
      if (failure.error.kind === "not_found") return null;
      throw failure.error;
    }
    const tooLarge = () => new StorageError("too_large", `The stored ${args.rendition} is larger than the store reads.`, at(response.status));
    const length = Number(response.headers.get("content-length") ?? "0");
    if (length > args.maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw tooLarge();
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > args.maxBytes) throw tooLarge();
    log({ event: "storage.ok", op: args.op, rendition: args.rendition, ms: Date.now() - started, bytes: bytes.length });
    return bytes;
  }

  async function remove(keys: readonly string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const response = await send("remove", undefined, `${config.url}/storage/v1/object/${bucket}`, {
      method: "DELETE",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ prefixes: keys }),
    });
    if (!response.ok) {
      throw (await classify(response, bucket, scope)).error;
    }
    let deleted: unknown;
    try {
      deleted = await response.json();
    } catch {
      throw new StorageError("malformed_response", "Storage answered a delete with a body that is not JSON.", at(response.status));
    }
    if (!Array.isArray(deleted)) {
      throw new StorageError("malformed_response", "Storage answered a delete with a body that is not a list.", at(response.status));
    }
    return deleted.length;
  }

  async function list(prefix: string, maxEntries: number): Promise<{ entries: StorageListEntry[]; truncated: boolean }> {
    const entries: StorageListEntry[] = [];
    for (let offset = 0; ; offset += STORAGE_LIST_PAGE) {
      if (entries.length >= maxEntries) return { entries: entries.slice(0, maxEntries), truncated: true };
      const response = await send("list", undefined, `${config.url}/storage/v1/object/list/${bucket}`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ limit: STORAGE_LIST_PAGE, offset, sortBy: { column: "name", order: "asc" }, prefix }),
      });
      if (!response.ok) throw (await classify(response, bucket, scope)).error;
      let page: unknown;
      try {
        page = await response.json();
      } catch {
        throw new StorageError("malformed_response", "Storage answered a list with a body that is not JSON.", at(response.status));
      }
      if (!Array.isArray(page)) throw new StorageError("malformed_response", "Storage answered a list with a body that is not a list.", at(response.status));
      for (const raw of page) {
        const entry = listEntryOf(raw);
        if (!entry) throw new StorageError("malformed_response", "Storage answered a list with an entry of an unexpected shape.", at(response.status));
        entries.push(entry);
      }
      if (page.length < STORAGE_LIST_PAGE) return { entries: entries.slice(0, maxEntries), truncated: entries.length > maxEntries };
    }
  }

  return { scope, bucket, log, upload, get, remove, list };
}
