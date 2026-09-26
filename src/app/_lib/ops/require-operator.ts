import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { checkOperatorSession, OPS_SESSION_COOKIE } from "./gate";
import { opsAccounts, type ResolvedOpsSession } from "./accounts-db";

/**
 * The enforcement point. Every page and layout under `/control/ops` calls this
 * first, before it reads a single file.
 *
 * Every page, not only the layout: in the App Router a layout and its page
 * render concurrently, so a layout that refuses does not stop the page's data
 * loading from running. The refusal is what the visitor sees either way, but
 * "the visitor sees a 404" and "the server never read the prospect store" are
 * different guarantees and the second is the one worth having.
 *
 * Route handlers under `/control/ops` never pass through a layout, so each one
 * makes the same `checkOperatorSession` call on `req.cookies` itself (the
 * stored-site viewer, sign-out). The sign-in form is the one surface that does
 * not, because it is the way in.
 *
 * `notFound()` rather than a 401, per ADR-0008's refusal posture and the note
 * in `gate.ts`. It throws, so callers write `await requireOperator()` and then
 * carry on as if access were certain.
 */
export async function requireOperator(): Promise<void> {
  const store = await cookies();
  const verdict = checkOperatorSession(store.get(OPS_SESSION_COOKIE)?.value ?? null);
  if (!verdict.ok) notFound();
  // A write session (a named operator) is a signed pointer at an ops_sessions
  // row. The cookie signature is verified above; per-session revocation, the
  // row's own expiry and operator disablement are enforced here by reading the
  // row. A read session (shared passphrase) is stateless and needs no row.
  // Fail closed to 404 if the backing cannot confirm a live session.
  if (verdict.capability === "write" && (await resolveLiveWriteSession(verdict.sessionId)) === null) notFound();
}

/**
 * The acting write-capable operator for a request, or a 404 when there is no
 * live write session. Slices 3 to 6 call this at the top of a write handler to
 * get the operator identity that ops_audit records. A read session (shared
 * passphrase) is not write-capable and gets the same 404, which is how "the
 * shared passphrase can never write" is enforced at the point of a write.
 */
export async function requireWriteOperator(): Promise<ResolvedOpsSession> {
  const store = await cookies();
  const verdict = checkOperatorSession(store.get(OPS_SESSION_COOKIE)?.value ?? null);
  if (!verdict.ok || verdict.capability !== "write") notFound();
  const resolved = await resolveLiveWriteSession(verdict.sessionId);
  if (resolved === null) notFound();
  return resolved;
}

/** Reads and validates the ops_sessions row, failing closed on any fault. */
async function resolveLiveWriteSession(sessionId: string | null): Promise<ResolvedOpsSession | null> {
  if (sessionId === null) return null;
  const accounts = opsAccounts();
  if (accounts === null) return null;
  try {
    return await accounts.getLiveSession(sessionId);
  } catch {
    return null;
  }
}
