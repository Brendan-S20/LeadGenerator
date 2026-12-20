import { join } from "node:path";
import type { SuppressionGate } from "@/lib/providers/outbound";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import * as files from "./files";
import * as postgres from "./postgres";
import type { AppendSuppressionInput, SuppressionEvent, SuppressionStoreRoot } from "./schema";
import type { SuppressionReason } from "@/lib/providers/db/types";
import { normalizeEmail } from "@/lib/providers/outbound";

export {
  SUPPRESSION_RECORD_VERSION,
  SuppressedAddress,
  SuppressionEvent,
  SuppressionReason,
  SuppressionSource,
} from "./schema";
export type { AppendSuppressionInput, SuppressionStoreRoot } from "./schema";

/**
 * The outbound suppression list, INV-25 items 3 to 5.
 *
 * Append only, and not by convention. This module exports exactly one writer,
 * `appendSuppression`, and no delete, update, rewrite or clear path of any
 * kind. `store.test.ts` asserts the export list so a later edit that adds one
 * fails a test rather than a review. A deleted suppression record is an
 * address that gets mailed again, which is the failure INV-25 exists to stop.
 * Removing an address from this list is an out-of-band act, never an
 * application code path.
 *
 * Keyed by address and nothing else. There is no prospect id, tenant id or
 * campaign id anywhere in the key or the record, so deleting or re-creating
 * a prospect record cannot touch it, and an address that matches no record of
 * ours (a forwarded message) is accepted the same as any other.
 *
 * Every failure errs toward not mailing: a read error throws rather than
 * answering false, and the outbound provider turns a throw into a refused
 * send. INV-25 also forbids selling, sharing or releasing a suppressed
 * address, so there is no export or list-everything read here: the reads
 * answer questions about one address the caller already holds.
 *
 * Backends (ADR-0017; `DATA_BACKEND` is read once, at module load; `root` is
 * the files backend's configuration, and in postgres mode it is where the
 * backfill guard looks for event files that must already be in the table):
 *   - files (`./files.ts`): one fsynced file per event under
 *     `data/suppression/<sha256 of address>/`.
 *   - postgres (`./postgres.ts`): `outbound_suppressions` (0006), append only
 *     in the schema. `isSuppressed` refuses to answer until every local event
 *     file is a row (the backfill, `scripts/backfill-suppression.ts`), and
 *     while the table's count is below the floor verified at cutover
 *     (`SUPPRESSION_COUNT_FLOOR`, ruling 2026-09-24).
 *     `readSuppressionEvents` is files only: the database interface returns no
 *     list of events.
 * Every function returns a Promise in both backends.
 */

const BACKEND = selectDataBackend();

export function defaultSuppressionRoot(): SuppressionStoreRoot {
  return {
    suppressionRoot: process.env.NORTHLIGHT_SUPPRESSION_DIR ?? join(process.cwd(), "data/suppression"),
  };
}

/**
 * Records one suppression event, durably, before resolving. A caller that
 * gets a resolved value can tell the recipient the request is recorded; a
 * caller that gets a rejection must not.
 */
export async function appendSuppression(
  input: AppendSuppressionInput,
  root: SuppressionStoreRoot = defaultSuppressionRoot(),
): Promise<SuppressionEvent> {
  return BACKEND === "files" ? files.appendSuppression(input, root) : postgres.appendSuppression(storeDb(), input);
}

/** The index read. True when any event exists for the normalized address. */
export async function isSuppressed(email: string, root: SuppressionStoreRoot = defaultSuppressionRoot()): Promise<boolean> {
  return BACKEND === "files" ? files.isSuppressed(email, root) : postgres.isSuppressed(storeDb(), email, root);
}

/** Every recorded event for one address, oldest first. For audit and tests;
 * the gate never needs it. Files only; see the module comment. */
export async function readSuppressionEvents(
  email: string,
  root: SuppressionStoreRoot = defaultSuppressionRoot(),
): Promise<SuppressionEvent[]> {
  return BACKEND === "files" ? files.readSuppressionEvents(email, root) : postgres.readSuppressionEventsUnavailable();
}

/**
 * The reasons on record for each of several addresses the caller holds
 * (unsubscribe, hard_bounce, complaint, operator), unique, keyed by normalized
 * address; an address with no events has no key. One backfill and floor check
 * and one read (in chunks of the table's `in` limit) for the whole batch.
 * Works in both backends, and throws rather than answering empty on a
 * failure. Never lists addresses: only the ones asked about come back. For the
 * owner's review request list (#65).
 */
export async function suppressionReasonsForMany(
  emails: readonly string[],
  root: SuppressionStoreRoot = defaultSuppressionRoot(),
): Promise<Map<string, SuppressionReason[]>> {
  if (BACKEND === "files") {
    const out = new Map<string, SuppressionReason[]>();
    for (const email of new Set(emails.map((e) => normalizeEmail(e)))) {
      const reasons = [...new Set(files.readSuppressionEvents(email, root).map((e) => e.reason))];
      if (reasons.length > 0) out.set(email, reasons);
    }
    return out;
  }
  return postgres.suppressionReasonsMany(storeDb(), emails, root);
}

/**
 * The store as the outbound provider's required `SuppressionGate`
 * dependency (STATE.md, sprint 2026-09-23-j). Reads through on every call, no
 * cache: a cached "not suppressed" is a mailed opt-out.
 */
export function suppressionGate(root: SuppressionStoreRoot = defaultSuppressionRoot()): SuppressionGate {
  return {
    isSuppressed: (email: string) => isSuppressed(email, root),
  };
}
