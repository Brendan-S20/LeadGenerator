import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { fakeDb, isDbError, OPS_SIGNIN_FAILURE_WINDOW_MS, type Db, type OpsSigninFailuresTable } from "@/lib/providers/db";

/**
 * The sign-in gate's failure counter, INV-28 clauses 4 and 5 (amendment
 * 2026-09-24b), condition C3. The only caller of `db.opsSigninFailures` in
 * the application; the C4 scan (`src/app/_lib/ops/inv28.test.ts`, clause f)
 * fails if any other module outside this directory, the db provider and tests
 * reaches for it.
 *
 * On each sign-in POST, before the passphrase is looked at:
 *   1. `deleteExpired()` sweeps rows past the provider's 24 hour horizon;
 *   2. `countSince(now - OPS_SIGNIN_FAILURE_WINDOW_MS)` reads the failures in
 *      the rolling window, once for the whole deployment;
 *   3. at `OPS_SIGNIN_FAILURE_CAP` or above, the sign-in is refused without
 *      the presented value being compared at all, and nothing is written.
 * Below the cap the route compares as before; a failed comparison calls
 * `recordSignInFailure()`, which inserts one row carrying no values. A
 * success writes nothing and resets nothing.
 *
 * Fail closed: any throw from the three methods, or from choosing the
 * backend, refuses the sign-in (clause 4: "If the counter cannot be read or
 * written, the sign-in is refused"). The log line names the error kind and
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
 * INV-28 clause 4: failed sign-ins are capped at 100 in any rolling 24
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
 * Steps 1 to 3 above. `open` means the route may compare the passphrase;
 * anything else means refuse without comparing. Never throws.
 */
export async function admitSignIn(now: () => Date = () => new Date()): Promise<Admission> {
  try {
    const table = gateState();
    await table.deleteExpired();
    const failures = await table.countSince(new Date(now().getTime() - OPS_SIGNIN_FAILURE_WINDOW_MS));
    if (failures >= OPS_SIGNIN_FAILURE_CAP) {
      console.warn("[ops] sign-in refused: the 24 hour failure cap is reached (INV-28 clause 4)");
      return "capped";
    }
    return "open";
  } catch (error) {
    logUnavailable(error);
    return "unavailable";
  }
}

/**
 * One failed comparison below the cap: one row, no arguments, so nothing from
 * the request can reach it. The sign-in is refused whether or not the insert
 * lands; a throw is logged by kind. Never throws.
 */
export async function recordSignInFailure(): Promise<void> {
  try {
    await gateState().insert();
  } catch (error) {
    logUnavailable(error);
  }
}

/**
 * Test hook: route gate state to a specific table (a fresh `fakeDb()`'s, or a
 * stub that throws), or `null` to go back to the backend's. Never called
 * from app code.
 */
export function setGateStateForTests(table: OpsSigninFailuresTable | null): void {
  installed = table;
}
