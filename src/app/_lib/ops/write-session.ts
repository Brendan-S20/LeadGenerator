import { cookies } from "next/headers";
import { checkOperatorSession, OPS_SESSION_COOKIE } from "./gate";
import { opsAccounts, type ResolvedOpsSession } from "./accounts-db";

/**
 * The non-throwing read of the current write-capable session, for a page or
 * layout that must decide whether to render write controls (ADR-0022 decision
 * 4). It is NOT the enforcement point: `requireWriteOperator` in
 * `require-operator.ts` is what 404s a read-only session at the write handler,
 * and every write handler asserts it first. This only decides what to draw, so a
 * read-only or absent session gets `null` and sees the read-only view unchanged.
 *
 * The same liveness discipline as `requireWriteOperator`: a valid write cookie
 * signature is not enough; the `ops_sessions` row is read so a revoked or expired
 * session, or a disabled operator, draws no controls either. Fails closed to
 * null on any fault.
 */
export async function currentWriteSession(): Promise<ResolvedOpsSession | null> {
  const value = await opsSessionCookieValue();
  const verdict = checkOperatorSession(value);
  if (!verdict.ok || verdict.capability !== "write" || verdict.sessionId === null) return null;
  const accounts = opsAccounts();
  if (accounts === null) return null;
  try {
    return await accounts.getLiveSession(verdict.sessionId);
  } catch {
    return null;
  }
}

/**
 * The raw session cookie value on this request, or null. A page uses it to
 * derive the session-bound CSRF token (`opsCsrfToken`) for the forms it renders,
 * so the token matches the one the write handler recomputes from the same cookie.
 */
export async function opsSessionCookieValue(): Promise<string | null> {
  const store = await cookies();
  return store.get(OPS_SESSION_COOKIE)?.value ?? null;
}
