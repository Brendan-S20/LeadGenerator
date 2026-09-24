import { listInterestRecords, type InterestRecord } from "@/app/api/interest/store";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * Interest submissions, newest first, read through the interest store's own
 * `listInterestRecords`, so the console reads the same backing the route
 * writes (files or the `interest_submissions` table, ADR-0017).
 *
 * This stays a reader: nothing here creates a prospect record or sends
 * anything. Mail to an unsigned prospect is cold mail and waits on the
 * outbound stack and the CAN-SPAM invariant (INV-8, STATE.md sprint g).
 *
 * These records carry a real name and a real email address. That is the
 * reason the page listing them is behind the operator gate and the reason
 * nothing here ever ends up in a log line.
 */

export interface InterestRow extends InterestRecord {
  /** The record's identity: the file name in files mode, the row id in postgres mode. */
  file: string;
  /** Set when a file is unparseable. The row still lists, so the operator
   * sees the broken file rather than a shorter list than they expected. */
  error: string | null;
}

export async function listInterest(roots: OpsRoots = defaultOpsRoots()): Promise<InterestRow[]> {
  const records = await listInterestRecords({ interestRoot: roots.interestRoot });
  return records.map(({ id, ...rest }) => ({ ...rest, file: id }));
}
