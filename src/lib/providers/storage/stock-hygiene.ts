/**
 * Stock bucket hygiene: the rejected-photo delete and the orphan-variant
 * sweep, as one set of guards both stock stores run (`./supabase` over
 * Storage, `./memory` over a Map), so the fake cannot be more permissive
 * than the live store. Pure apart from the calls it is handed; no Storage
 * client, no codec, no server guard. ADR-0005, ADR-0019 decision 3,
 * ADR-0020 decision 3.
 *
 * The rule both methods keep: never delete an object an approved,
 * withdrawn or pending library row names, and never delete one a served
 * page can reach. Served stock bytes are always an approved (or later
 * withdrawn) library row's, because a tenant row is copied only from an
 * approved row and 0011's trigger permits no move into approved from
 * rejected. So the two deletes key off facts the store checks itself:
 *
 *   removeRejected   the row, re-read here, is `rejected` (terminal).
 *   sweep            no row at all, no master, only variant names, all old.
 */

import { StorageError } from "./errors";
import { parseStockStoragePath, STOCK_PHOTOS_BUCKET, stockVariantPaths } from "./paths";
import type { StockLibraryReader, StockOrphanSweep, StockRemoveRejected, StockSweepReport } from "./types";

/**
 * The youngest an object may be and still be swept: one hour. A `put` makes
 * at most seven uploads, each with at most three attempts of 20 seconds plus
 * backoff, so a put still running after an hour does not exist; this is the
 * margin, not the estimate.
 */
export const STOCK_SWEEP_MIN_AGE_MS = 60 * 60 * 1000;

/** The most library directories one sweep lists; past it the report says `truncated`. */
export const STOCK_SWEEP_MAX_DIRS = 10_000;

/** The most objects one directory may hold and still be recognised: seven renditions, and some slack for none. */
export const STOCK_SWEEP_MAX_DIR_ENTRIES = 16;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VARIANT_FILE = /^(640|1280|1920)\.(avif|webp)$/;

export const isStockLibraryId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/**
 * The exact paths `removeRejected` may delete for one library id, after the
 * store has re-read the row and found it `rejected`. Throws `StorageError`:
 * `invalid_request` for a malformed id or a row whose master path is not
 * under its own id, `not_found` for no row, `refused` for any status but
 * `rejected`.
 */
export async function rejectedObjectPaths(args: StockRemoveRejected): Promise<string[]> {
  if (!isStockLibraryId(args.stockPhotoId)) {
    throw new StorageError("invalid_request", "A rejected photo is named by its library id, a lowercase uuid.");
  }
  const row = await args.library.getById(args.stockPhotoId);
  if (!row) throw new StorageError("not_found", "No library row has that id; bytes with no row are the sweep's, not this delete's.");
  if (row.status !== "rejected") {
    throw new StorageError("refused", "Only a rejected library photo's bytes are deleted; a pending, approved or withdrawn photo's stay.");
  }
  const parsed = parseStockStoragePath(row.storagePath);
  if (!parsed || parsed.id !== row.id || row.id !== args.stockPhotoId) {
    throw new StorageError("invalid_request", "The library row's storage path is not a stock master under its own id.");
  }
  return [row.storagePath, ...stockVariantPaths(row.storagePath).map((v) => v.path)];
}

/** One object in a library directory, as the bucket lists it. */
export interface SweepObject {
  readonly name: string;
  readonly isFolder: boolean;
  /** Epoch ms, or null when the listing did not say. */
  readonly createdAtMs: number | null;
}

/** What a sweep needs from a bucket, so the fake and the live store run the same sweep. */
export interface SweepBucket {
  /** Top-level entry names, and whether the listing was cut short. */
  listDirectories(max: number): Promise<{ names: readonly string[]; truncated: boolean }>;
  /** The entries directly under one library id, or null when there were more than `max`. */
  listDirectory(id: string, max: number): Promise<readonly SweepObject[] | null>;
  /** Deletes exactly these full paths (`stock-photos/<id>/<file>`); returns how many went. */
  removePaths(paths: readonly string[]): Promise<number>;
}

/** `olderThan` checked against the minimum age; returns its epoch ms. */
export function sweepCutoff(olderThan: Date, now: Date): number {
  const cutoff = olderThan instanceof Date ? olderThan.getTime() : Number.NaN;
  if (Number.isNaN(cutoff)) throw new StorageError("invalid_request", "olderThan is not a valid time.");
  if (now.getTime() - cutoff < STOCK_SWEEP_MIN_AGE_MS) {
    throw new StorageError("invalid_request", "olderThan must be at least an hour ago, so a put still in flight is never swept.");
  }
  return cutoff;
}

/**
 * The variant paths of one directory when, and only when, it is an orphan
 * of a failed put: every entry a variant file (so no master, no folder,
 * nothing unrecognised), every one created before the cutoff with a known
 * time. Null otherwise. The row check comes after, in `runOrphanSweep`.
 */
export function orphanVariantPaths(id: string, entries: readonly SweepObject[], cutoffMs: number): string[] | null {
  if (!isStockLibraryId(id) || entries.length === 0) return null;
  for (const entry of entries) {
    if (entry.isFolder || !VARIANT_FILE.test(entry.name)) return null;
    if (entry.createdAtMs === null || entry.createdAtMs >= cutoffMs) return null;
  }
  return entries.map((e) => `${STOCK_PHOTOS_BUCKET}/${id}/${e.name}`);
}

/**
 * The sweep. Lists library directories, keeps the ones `orphanVariantPaths`
 * accepts, asks `library` for each id and skips any id with a row in any
 * status, then deletes the rest by exact path. A thrown row read or listing
 * aborts the sweep; nothing is guessed.
 */
export async function runOrphanSweep(bucket: SweepBucket, args: StockOrphanSweep, now: Date): Promise<StockSweepReport> {
  const cutoffMs = sweepCutoff(args.olderThan, now);
  const library: StockLibraryReader = args.library;
  const { names, truncated } = await bucket.listDirectories(STOCK_SWEEP_MAX_DIRS);
  const ids = names.filter(isStockLibraryId).sort();
  const sweptIds: string[] = [];
  let removed = 0;
  for (const id of ids) {
    const entries = await bucket.listDirectory(id, STOCK_SWEEP_MAX_DIR_ENTRIES);
    if (!entries) continue;
    const paths = orphanVariantPaths(id, entries, cutoffMs);
    if (!paths) continue;
    if ((await library.getById(id)) !== null) continue;
    removed += await bucket.removePaths(paths);
    sweptIds.push(id);
  }
  return { scanned: ids.length, sweptIds, removed, truncated };
}
