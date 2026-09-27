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
 *   DELETE /storage/v1/object/stock-photos   {"prefixes": [<key>, ...]}
 *        `removeRejected` and the sweep, exact keys only, never a prefix
 *   POST /storage/v1/object/list/stock-photos   {limit, offset, sortBy, prefix}
 *        the sweep's listing, the root then one library directory at a time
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
 * The HTTP machinery (retries, the read-back on "already exists", the error
 * classification) lives in `./http`, shared with the owner photo store.
 *
 * Not exercised against a live project: the `stock-photos` bucket does not
 * exist yet (the queen creates it with 0011). Request shapes are proven only
 * against a scripted `fetch` in `supabase.test.ts`.
 */

import { DbError } from "../db/errors";
import { PEXELS_PAGE_PREFIX } from "../db/rules";
import { MAX_STOCK_BYTES } from "../stock/provenance";
import { StorageError } from "./errors";
import { REFUSALS, storageHttp, STORAGE_MAX_ATTEMPTS, STORAGE_TIMEOUT_MS, type StorageHttpOptions } from "./http";
import { objectKey, parseStockVariantPath, STOCK_PHOTOS_BUCKET, variantName } from "./paths";
import { renderStockRenditions } from "./reencode";
import { rejectedObjectPaths, runOrphanSweep, type SweepBucket } from "./stock-hygiene";
import type { StockBytesHygiene, StockBytesPut, StockBytesStore, StockVariantObject } from "./types";

export { STORAGE_MAX_ATTEMPTS, STORAGE_TIMEOUT_MS };

/** The object's own Cache-Control in Storage. The bucket is private and nothing is served from Storage to a browser (ADR-0019 decision 3). */
export const STOCK_OBJECT_CACHE_CONTROL = "max-age=0";

export type SupabaseStockBytesOptions = StorageHttpOptions & {
  /** The sweep's clock. Defaults to the real one. */
  readonly now?: () => Date;
};

/**
 * Builds the live store. Throws `StorageError` kind `not_configured` before
 * constructing anything when the env is missing or unsafe; makes no request.
 */
export function supabaseStockBytesStore(options: SupabaseStockBytesOptions = {}): StockBytesStore & StockBytesHygiene {
  const http = storageHttp(STOCK_PHOTOS_BUCKET, "stock", options);
  const now = options.now ?? (() => new Date());

  const bucket: SweepBucket = {
    async listDirectories(max) {
      const { entries, truncated } = await http.list("", max);
      return { names: entries.map((e) => e.name), truncated };
    },
    async listDirectory(id, max) {
      const { entries, truncated } = await http.list(`${id}/`, max);
      return truncated ? null : entries;
    },
    removePaths: (paths) => http.remove(paths.map(objectKey)),
  };

  /** Runs one hygiene act with the store's log line: counts and a kind, never an id or a path. */
  async function logged<T>(op: "remove" | "sweep", act: () => Promise<T>, counts: (result: T) => { removed: number; scanned?: number }): Promise<T> {
    const started = Date.now();
    try {
      const result = await act();
      http.log({ event: "storage.ok", op, ms: Date.now() - started, ...counts(result) });
      return result;
    } catch (raw) {
      const error = raw instanceof StorageError ? raw : new StorageError("malformed_response", "Unexpected storage failure.");
      http.log({
        event: REFUSALS.has(error.kind) ? "storage.refused" : "storage.error",
        op,
        ms: Date.now() - started,
        errorKind: error.kind,
        ...(error.status !== null ? { status: error.status } : {}),
      });
      // A row read's own DbError passes through untouched: it is the db
      // provider's, already typed and logged there.
      if (raw instanceof DbError) throw raw;
      throw error;
    }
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
    const bytes = await http.get({ op: "read", key: objectKey(path), rendition, maxBytes: MAX_STOCK_BYTES });
    return bytes === null ? null : { contentType: `image/${parsed.format}`, bytes };
  }

  return {
    read,
    removeRejected: (args) =>
      logged(
        "remove",
        async () => ({ removed: await bucket.removePaths(await rejectedObjectPaths(args)) }),
        (r) => ({ removed: r.removed }),
      ),
    sweepOrphanVariants: (args) =>
      logged(
        "sweep",
        () => runOrphanSweep(bucket, args, now()),
        (r) => ({ removed: r.removed, scanned: r.scanned }),
      ),
    async put(args: StockBytesPut) {
      const started = Date.now();
      try {
        // 0011 holds pexels rows only, so the live bucket takes Pexels credits only.
        const renditions = await renderStockRenditions(args, { pagePrefix: PEXELS_PAGE_PREFIX });
        // Variants first, the master last: a master on file means the set is complete.
        for (const rendition of renditions) {
          await http.upload({
            key: objectKey(rendition.path),
            path: rendition.path,
            rendition: rendition.name,
            contentType: rendition.contentType,
            cacheControl: STOCK_OBJECT_CACHE_CONTROL,
            bytes: rendition.bytes,
          });
        }
        const bytes = renditions.reduce((n, r) => n + r.bytes.length, 0);
        http.log({ event: "storage.ok", op: "put", ms: Date.now() - started, renditions: renditions.length, bytes });
      } catch (raw) {
        const error = raw instanceof StorageError ? raw : new StorageError("malformed_response", "Unexpected storage failure.");
        http.log({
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
