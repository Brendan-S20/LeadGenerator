import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { fakeDb, isDbError, OPS_SIGNIN_FAILURE_WINDOW_MS, type Db, type OpsSigninFailuresTable } from "@/lib/providers/db";

/**
 * The sign-in gate's attempt counter, INV-28 clauses 4 and 5 as amended
 * 2026-09-24c, condition C3. The only caller of `db.opsSigninFailures` in the
 * application; the C4 scan (`src/app/_lib/ops/inv28.test.ts`, clause f)
 * fails if any other module outside this directory, the db provider and tests
 * reaches for it.
 *
 * On each sign-in POST, before the request body is read (`admitSignIn`):
 *   1. `deleteExpired()` sweeps rows past the provider's 24 hour horizon;
 *   2. `countSince(now - OPS_SIGNIN_FAILURE_WINDOW_MS)` reads the attempts in
 *      the rolling window, once for the whole deployment;
 *   3. at `OPS_SIGNIN_FAILURE_CAP` or above: refuse, write nothing;
 *   4. below it: `insert()` one reservation row carrying no values, then
 *      `countSince` again, and admit to the comparison only if that second
 *      count, which includes this request's own row, is within the cap.
 *      Over it: refuse, and the row stays.
 * A compared attempt keeps its row whatever the outcome, a success included:
 * nothing is deleted on success and nothing resets the count, so the
 * operator's own sign-ins count toward the 100 (about two a day).
 *
 * Why reserve then recount (amendment 2026-09-24c). Counting, then comparing,
 * then inserting on failure lets requests that arrive together, or hold
 * their bodies open, all pass a count none of them has added to; compliance's
 * probe compared 300 passphrases that way. Here each admitted request has
 * already written its row when it counts, so the admitted request whose
 * insert landed last sees every other admitted row: at most the cap minus
 * the rows already present are ever compared, however the requests
 * interleave, on one instance or many.
 *
 * Fail closed: any throw from the three methods, or from choosing the
 * backend, refuses the sign-in without comparing (clause 4: "If the counter
 * cannot be read or written, the sign-in is refused"). That includes an
 * insert error, and the provider sends the insert once and never retries it,
 * so one attempt cannot count twice. The log line names the error kind and
 * nothing else.
 *
 * Which backend serves gate state (ADR-0017's `DATA_BACKEND`, chosen once and
 * kept, as every store module does):
 *   - postgres: the live `ops_signin_failures` table (migration 0009) through
 *     `storeDb()`, the same db provider every postgres-mode store uses. This
 *     is the mode on every deployment, and the only one where the count is
 *     shared across instances as clause 4 requires.
 *   - files (keyless local dev and the default test run, never on Vercel,
 *     where `selectDataBackend` refuses files): there is no live table, so a
 *     process-local `fakeDb()` serves the same three methods with the same
 *     window. Its count is per process and resets on restart, which is
 *     acceptable only because files mode never serves the internet.
 */

/**
 * INV-28 clause 4: at most 100 passphrase comparisons in any rolling 24
 * hours, counted once for the whole deployment. The window is the provider's
 * `OPS_SIGNIN_FAILURE_WINDOW_MS`, used beside this constant in `admitSignIn`.
 * Raising this number is a clause 4 amendment, not a tuning change.
 */
export const OPS_SIGNIN_FAILURE_CAP = 100;

export type Admission = "open" | "capped" | "unavailable";

let backend: "files" | "postgres" | null = null;
let filesModeDb: Db | null = null;
let installed: OpsSigninFailuresTable | null = null;

function gateState(): OpsSigninFailuresTable {
  if (installed) return installed;
  backend ??= selectDataBackend();
  if (backend === "postgres") return storeDb().opsSigninFailures;
  filesModeDb ??= fakeDb();
  return filesModeDb.opsSigninFailures;
}

function logUnavailable(error: unknown): void {
  const kind = isDbError(error) ? error.kind : "unknown";
  console.error(`[ops] sign-in refused: gate state unavailable (${kind})`);
}

/**
 * Steps 1 to 4 above. `open` means this request holds a reservation within
 * the cap and the route may read the body and compare; anything else means
 * refuse without reading or comparing. Never throws.
 */
export async function admitSignIn(now: () => Date = () => new Date()): Promise<Admission> {
  try {
    const table = gateState();
    const since = new Date(now().getTime() - OPS_SIGNIN_FAILURE_WINDOW_MS);
    await table.deleteExpired();
    if ((await table.countSince(since)) >= OPS_SIGNIN_FAILURE_CAP) return capped();
    await table.insert();
    // Includes this request's own row, so within the cap means at most 100.
    if ((await table.countSince(since)) > OPS_SIGNIN_FAILURE_CAP) return capped();
    return "open";
  } catch (error) {
    logUnavailable(error);
    return "unavailable";
  }
}

function capped(): Admission {
  console.warn("[ops] sign-in refused: the 24 hour attempt cap is reached (INV-28 clause 4)");
  return "capped";
}

/**
 * Test hook: route gate state to a specific table (a fresh `fakeDb()`'s, or a
 * stub that throws), or `null` to go back to the backend's. Never called
 * from app code.
 */
export function setGateStateForTests(table: OpsSigninFailuresTable | null): void {
  installed = table;
}
