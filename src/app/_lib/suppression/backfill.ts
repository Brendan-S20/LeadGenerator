import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "@/lib/providers/db/types";
import { SuppressionEvent, type SuppressionStoreRoot } from "./schema";

/**
 * The suppression backfill and the check that gates reading the table.
 * INV-25's order, ADR-0017 decision 4: every event file under
 * `data/suppression/` is copied into `outbound_suppressions` BEFORE any read
 * is served from the table, because a read from an un-backfilled table
 * answers "not suppressed" for every address that opted out.
 *
 * This is the one module that walks the whole list, and it walks it for
 * exactly two readers: `scripts/backfill-suppression.ts` (which inserts every
 * event) and the postgres backend's guard (which needs only the event ids,
 * taken from file names). Nothing here returns, prints or logs an address:
 * the addresses go from a file into an insert and nowhere else, and every
 * report is a count. INV-25 forbids releasing the list, and a log line is a
 * release.
 */

/** A uuid at the end of an event file name: `<stamp>-<id>.json`. */
const EVENT_FILE_ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/i;

export interface EventFileRef {
  /** Absolute path. Never printed: the parent directory is an address hash. */
  path: string;
  /** The event id, from the file name. Null for a file whose name carries
   * none (a torn or foreign file); such a file cannot be backfilled, and its
   * presence alone keeps the guard refusing. */
  idFromName: string | null;
}

/** Every `.json` event file under the suppression root, sorted by path. */
export function scanEventFiles(root: SuppressionStoreRoot): EventFileRef[] {
  const base = root.suppressionRoot;
  if (!existsSync(base)) return [];
  const refs: EventFileRef[] = [];
  for (const dirent of readdirSync(base, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const dir = join(base, dirent.name);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const match = EVENT_FILE_ID.exec(entry.name);
      refs.push({ path: join(dir, entry.name), idFromName: match?.[1]?.toLowerCase() ?? null });
    }
  }
  return refs.sort((a, b) => a.path.localeCompare(b.path));
}

export interface BackfillCounts {
  /** Event files found on disk. */
  files: number;
  /** Rows this run inserted. */
  inserted: number;
  /** Events whose id was already in the table (a re-run, or the check between runs). */
  alreadyPresent: number;
  /** Files that could not be read, parsed, or inserted. Any nonzero value is a failed backfill. */
  failed: number;
  /** Table rows after the run. */
  tableCount: number;
}

/**
 * Copies every event file into the table by id, ignore-duplicates only: a
 * merge would be an UPDATE, and 0006's trigger refuses UPDATE on this table,
 * as it should. Idempotent: a second run inserts nothing and reports the
 * events as already present. Keeps going past a failed file so the counts
 * cover the whole tree; the caller exits nonzero when `failed > 0`.
 */
export async function backfillSuppression(db: Db, root: SuppressionStoreRoot): Promise<BackfillCounts> {
  const refs = scanEventFiles(root);
  const counts: BackfillCounts = { files: refs.length, inserted: 0, alreadyPresent: 0, failed: 0, tableCount: 0 };

  for (const ref of refs) {
    let event: SuppressionEvent;
    try {
      event = SuppressionEvent.parse(JSON.parse(readFileSync(ref.path, "utf8")) as unknown);
    } catch {
      counts.failed += 1;
      continue;
    }
    try {
      const { inserted } = await db.suppressions.insert({
        id: event.id,
        normalizedEmail: event.email,
        reason: event.reason,
        source: event.source,
        occurredAt: event.occurredAt,
      });
      if (inserted) counts.inserted += 1;
      else counts.alreadyPresent += 1;
    } catch {
      counts.failed += 1;
    }
  }

  counts.tableCount = await db.suppressions.count();
  return counts;
}

export interface BackfillVerdict {
  complete: boolean;
  files: number;
  /** Files whose id is not a row in the table (or whose name carries no id). */
  missing: number;
  tableCount: number;
}

/**
 * Whether every event on disk is a row in the table, compared by id. Counts
 * only, never ids or addresses in the result. An empty or absent suppression
 * directory is complete by definition: there is nothing on this host the
 * table could be missing.
 */
export async function verifyBackfill(db: Db, root: SuppressionStoreRoot): Promise<BackfillVerdict> {
  const refs = scanEventFiles(root);
  if (refs.length === 0) return { complete: true, files: 0, missing: 0, tableCount: await db.suppressions.count() };

  const tableCount = await db.suppressions.count();
  if (tableCount === 0) return { complete: false, files: refs.length, missing: refs.length, tableCount };

  // The table never lists itself (INV-25): it is asked which of the ids on
  // disk it lacks. A file whose name carries no id cannot be matched and
  // counts as missing, so a torn or foreign file keeps the guard refusing
  // until an operator looks at it.
  const named = refs.flatMap((ref) => (ref.idFromName === null ? [] : [ref.idFromName]));
  const unnamed = refs.length - named.length;
  const absent = named.length === 0 ? [] : await db.suppressions.missingIds(named);
  const missing = unnamed + absent.length;
  return { complete: missing === 0, files: refs.length, missing, tableCount };
}
