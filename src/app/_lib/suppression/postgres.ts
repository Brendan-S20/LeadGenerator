import { normalizeEmail } from "@/lib/providers/outbound";
import type { Db } from "@/lib/providers/db/types";
import { verifyBackfill } from "./backfill";
import { buildSuppressionEvent } from "./files";
import type { AppendSuppressionInput, SuppressionEvent, SuppressionStoreRoot } from "./schema";
import type { SuppressionReason } from "@/lib/providers/db/types";

/**
 * The postgres backend of the suppression list: `outbound_suppressions`
 * (0006), one row per event.
 *
 *   SuppressionEvent.id         -> id
 *   SuppressionEvent.email      -> normalized_email
 *   SuppressionEvent.reason     -> reason
 *   SuppressionEvent.source     -> source
 *   SuppressionEvent.occurredAt -> occurred_at
 *
 * Append only here as in the schema: the one mutator is the insert. The db
 * provider's suppression table exposes insert, exists-by-address, count and
 * ids, and never a list of addresses (INV-25 forbids releasing the list), so
 * `readSuppressionEvents` has no postgres form and says so rather than
 * returning an empty list that reads like "never suppressed".
 *
 * THE BACKFILL GUARD, INV-25's order and ADR-0017 decision 4. `isSuppressed`
 * refuses to answer, loudly, while any event file on this host is not a row
 * in the table: the table empty with event files present (the backfill never
 * ran) and a partial backfill (some files missing) both refuse. A refusal is
 * a throw, which the outbound provider turns into a refused send, never a
 * send. Writes are not guarded: adding a suppression row is always safe.
 *
 * The verdict is remembered once it is "complete", for the life of the
 * process. That is not a cached read of the list (decision 3 forbids those,
 * and every `isSuppressed` answer still comes from the table): it is the
 * guard remembering a fact that cannot become false, because the table is
 * append only under 0006's triggers and nothing writes event files in
 * postgres mode. An absent or empty suppression directory is re-checked on
 * every call (one stat), so a directory that appears later is still caught.
 *
 * THE COUNT FLOOR, ruling 2026-09-24 in docs/03 (INV-25). The backfill guard
 * can only see event files on this host, and a host holding none cannot tell
 * an unbackfilled table, or the wrong database, from a healthy one: both
 * answer "not suppressed" for everyone. So `isSuppressed` also refuses while
 * the table's `count()` is below `SUPPRESSION_COUNT_FLOOR`, the count
 * verified at the cutover. It runs after the backfill guard, so a host with
 * unbackfilled files still gets the error that names the script. The count
 * is read on every call and never remembered: a remembered pass would outlive
 * a switch to a different database.
 */

export class SuppressionBackfillRequiredError extends Error {
  readonly code = "suppression_backfill_required";
  constructor(detail: { files: number; missing: number; tableCount: number }) {
    super(
      `Refusing to answer isSuppressed from outbound_suppressions: ${detail.missing} of ${detail.files} ` +
        `suppression event files on this host are not in the table (table rows: ${detail.tableCount}). ` +
        "Run `npx tsx scripts/backfill-suppression.ts`, have the queen verify the counts, then retry. " +
        "Until then an unbackfilled table would answer not-suppressed for addresses that opted out (INV-25, ADR-0017).",
    );
    this.name = "SuppressionBackfillRequiredError";
  }
}

/**
 * The suppression table's row count verified at the store-swap cutover
 * against the live project (journal, "2026-09-24, queen, the store-swap
 * cutover: complete", fact 4: "Table count after cutover: 2"), per ruling
 * 2026-09-24 under INV-25 in docs/03. It never goes stale: 0006 makes the
 * table append only, so the live count can rise but never fall below this.
 * Raise it only to a newly verified live count, and journal the change;
 * lowering it re-opens the hole it closes.
 */
export const SUPPRESSION_COUNT_FLOOR = 2;

export class SuppressionCountBelowFloorError extends Error {
  readonly code = "suppression_count_below_floor";
  constructor(detail: { tableCount: number; floor: number }) {
    super(
      `Refusing to answer isSuppressed from outbound_suppressions: the table holds ${detail.tableCount} ` +
        `row${detail.tableCount === 1 ? "" : "s"}, below the verified floor of ${detail.floor}. ` +
        "This is not the table the cutover verified (wrong database, or a list that was never backfilled), " +
        "and it would answer not-suppressed for addresses that opted out (INV-25, ruling 2026-09-24). " +
        "Stop and check SUPABASE_URL and the table count with the queen; do not lower the floor.",
    );
    this.name = "SuppressionCountBelowFloorError";
  }
}

async function assertAtOrAboveFloor(db: Db): Promise<void> {
  const tableCount = await db.suppressions.count();
  if (tableCount < SUPPRESSION_COUNT_FLOOR) {
    throw new SuppressionCountBelowFloorError({ tableCount, floor: SUPPRESSION_COUNT_FLOOR });
  }
}

const verifiedRoots = new Set<string>();

async function assertBackfilled(db: Db, root: SuppressionStoreRoot): Promise<void> {
  if (verifiedRoots.has(root.suppressionRoot)) return;
  const verdict = await verifyBackfill(db, root);
  if (!verdict.complete) throw new SuppressionBackfillRequiredError(verdict);
  // Remember only a verdict that had files behind it; see the module comment.
  if (verdict.files > 0) verifiedRoots.add(root.suppressionRoot);
}

export async function appendSuppression(db: Db, input: AppendSuppressionInput): Promise<SuppressionEvent> {
  const event = buildSuppressionEvent(input);
  await db.suppressions.insert({
    id: event.id,
    normalizedEmail: event.email,
    reason: event.reason,
    source: event.source,
    occurredAt: event.occurredAt,
  });
  return event;
}

export async function isSuppressed(db: Db, email: string, root: SuppressionStoreRoot): Promise<boolean> {
  await assertBackfilled(db, root);
  await assertAtOrAboveFloor(db);
  return db.suppressions.existsByNormalizedEmail(normalizeEmail(email));
}

/**
 * The reasons on record for each of several addresses the caller holds, behind
 * the same backfill and floor checks as `isSuppressed`, run once for the whole
 * batch. Keyed by normalized address; an address with no events has no key.
 */
export async function suppressionReasonsMany(
  db: Db,
  emails: readonly string[],
  root: SuppressionStoreRoot,
): Promise<Map<string, SuppressionReason[]>> {
  await assertBackfilled(db, root);
  await assertAtOrAboveFloor(db);
  return db.suppressions.reasonsByNormalizedEmails(emails.map((e) => normalizeEmail(e)));
}

export function readSuppressionEventsUnavailable(): never {
  throw new Error(
    "readSuppressionEvents is not available with DATA_BACKEND=postgres: the database interface returns no " +
      "list of suppression events (INV-25 forbids releasing the list). Use isSuppressed.",
  );
}
