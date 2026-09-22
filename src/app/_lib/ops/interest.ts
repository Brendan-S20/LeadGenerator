import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { InterestRecord } from "@/app/api/interest/store";
import { jsonFileNames } from "./dirs";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * Interest submissions, newest first.
 *
 * The interest store is write only today (`data/interest/README.md`: "What
 * reads this: nothing yet"), so there is no loader to import, only the
 * `InterestRecord` type, which is imported rather than restated. This is the
 * first reader, and it stays a reader: nothing here creates a prospect record
 * or sends anything. Mail to an unsigned prospect is cold mail and waits on
 * the outbound stack and the CAN-SPAM invariant (INV-8, STATE.md sprint g).
 *
 * These files carry a real name and a real email address. That is the reason
 * the page listing them is behind the operator gate and the reason nothing
 * here ever ends up in a log line.
 */

export interface InterestRow extends InterestRecord {
  /** The file name, which is also the record's only identity. */
  file: string;
  /** Set when the file is unparseable. The row still lists, so the operator
   * sees the broken file rather than a shorter list than they expected. */
  error: string | null;
}

export function listInterest(roots: OpsRoots = defaultOpsRoots()): InterestRow[] {
  const rows = jsonFileNames(roots.interestRoot).map((file) => read(roots.interestRoot, file));
  // Newest first by the record's own timestamp, with the file name as the
  // tiebreak, since two submissions in the same millisecond are possible and
  // the file name carries a random suffix that makes the order at least
  // stable.
  return rows.sort((a, b) => {
    const byTime = (b.submittedAt ?? "").localeCompare(a.submittedAt ?? "");
    return byTime !== 0 ? byTime : b.file.localeCompare(a.file);
  });
}

function read(dir: string, file: string): InterestRow {
  try {
    const record = JSON.parse(readFileSync(join(dir, file), "utf8")) as InterestRecord;
    return { ...record, file, error: null };
  } catch (err) {
    return {
      businessName: "",
      email: "",
      submittedAt: "",
      file,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
