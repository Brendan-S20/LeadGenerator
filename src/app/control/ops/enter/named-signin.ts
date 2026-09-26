import {
  hashOperatorSecret,
  mintWriteSession,
  OPS_SESSION_MAX_AGE_SECONDS,
  verifyOperatorSecret,
} from "@/app/_lib/ops/gate";
import { opsAccounts, type OpsOperatorRecord } from "@/app/_lib/ops/accounts-db";

/**
 * Named-operator sign-in: display name plus that operator's own passphrase,
 * minting a WRITE-capable session (ADR-0022 decision 3). Distinct from the
 * shared passphrase, which mints a read-only session and can never reach here.
 *
 * Postgres-mode feature. When no accounts backing is installed (files mode, or
 * postgres before the join point in accounts-db.ts is wired), this returns null
 * and the route falls through to the same failure response the shared path
 * gives, so named sign-in is cleanly unavailable rather than half-working.
 *
 * Fails closed on every fault (backend error, unknown or disabled operator,
 * wrong passphrase, signing secret unset): all return null, all indistinguishable
 * to the caller, which turns any of them into the one fixed failure response.
 *
 * INV-28: no database write happens before the passphrase is verified (a session
 * row is inserted only after a correct passphrase against a live operator). The
 * per-POST reservation and the 100-in-24-hours cap in `gate-state.ts` still run
 * first in the route, so a named attempt counts toward the cap exactly as a
 * shared one does.
 */

/**
 * A fixed scrypt hash of a value no operator has, compared against when the
 * named operator does not exist or is disabled, so the response time does not
 * reveal whether a display name is a real operator. Computed once at load.
 */
const ABSENT_OPERATOR_HASH = hashOperatorSecret(`absent-operator/${Math.random()}`);

export async function namedSignIn(
  displayName: string,
  passphrase: string,
  now: Date = new Date(),
): Promise<{ value: string } | null> {
  const accounts = opsAccounts();
  if (accounts === null) return null;

  let operator: OpsOperatorRecord | null;
  try {
    operator = await accounts.findOperatorByDisplayName(displayName);
  } catch {
    return null;
  }

  if (operator === null || operator.disabledAt !== null) {
    // Burn the same scrypt cost so an unknown or disabled operator is not
    // distinguishable from a wrong passphrase by timing.
    verifyOperatorSecret(passphrase, ABSENT_OPERATOR_HASH);
    return null;
  }

  if (!verifyOperatorSecret(passphrase, operator.secretScrypt)) return null;

  const expiresAt = new Date(now.getTime() + OPS_SESSION_MAX_AGE_SECONDS * 1000);
  let sessionId: string;
  try {
    const session = await accounts.insertWriteSession({ operatorId: operator.id, expiresAt });
    sessionId = session.id;
  } catch {
    return null;
  }

  // Null only when OPS_SESSION_SIGNING_SECRET is unset; then the write session
  // cannot be signed and sign-in fails, which is the correct closed state.
  return mintWriteSession({ sessionId, expiresAt });
}
