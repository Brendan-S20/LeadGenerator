import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { DEFAULT_OUTBOUND_OUTBOX_DIR } from "@/lib/providers/outbound";
import { scanEventFiles } from "@/app/_lib/suppression/backfill";
import { defaultSuppressionRoot, type SuppressionStoreRoot } from "@/app/_lib/suppression/store";
import { jsonFileNames } from "./dirs";

/**
 * The two outbound figures the dashboard shows side by side: how many cold
 * messages the fake outbound sender has written, and how many addresses the
 * suppression list holds. INV-8 keeps the cold and transactional trees apart,
 * so this reads the outbound outbox (`data/outbound-outbox/`) and never the
 * transactional one; the transactional outbox count stays in `overview.ts`.
 *
 * A reader only. It counts, it does not open a message: INV-25 forbids
 * releasing a suppressed address, and the suppression count comes from the
 * store's own `count()` (postgres) or a file scan that returns a number and no
 * address (files), never a listing.
 *
 * `sentTest` is the fake outbound outbox, which is host files in either
 * backend (no real sender exists yet, STATE.md), so the figure is this host's,
 * as the transactional outbox figure is. `suppressed` is the live figure: the
 * table row count in postgres, the event-file count in files mode.
 */

export interface OutboundStats {
  readonly backend: DataBackend;
  /** Cold messages the fake outbound sender wrote, every one marked TEST. */
  readonly sentTest: number;
  /** Suppression entries: table rows (postgres) or event files (files). */
  readonly suppressed: number;
}

export interface OutboundStatsDeps {
  readonly backend?: DataBackend;
  /** Where the fake outbound sender writes; overridable for tests. */
  readonly outboundOutboxDir?: string;
  /** The files-mode suppression store root; overridable for tests. */
  readonly suppressionRoot?: SuppressionStoreRoot;
  /** The postgres suppression row count; overridable for tests. */
  readonly suppressionCount?: () => Promise<number>;
}

export async function collectOutboundStats(deps: OutboundStatsDeps = {}): Promise<OutboundStats> {
  const backend = deps.backend ?? selectDataBackend();
  const sentTest = jsonFileNames(deps.outboundOutboxDir ?? DEFAULT_OUTBOUND_OUTBOX_DIR).length;

  let suppressed: number;
  if (backend === "postgres") {
    suppressed = await (deps.suppressionCount ?? (() => storeDb().suppressions.count()))();
  } else {
    suppressed = scanEventFiles(deps.suppressionRoot ?? defaultSuppressionRoot()).length;
  }

  return { backend, sentTest, suppressed };
}
