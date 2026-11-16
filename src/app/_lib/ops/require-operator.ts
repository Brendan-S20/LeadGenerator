import { cookies, headers } from "next/headers";
import { notFound, unauthorized } from "next/navigation";
import { ACCOUNT_SESSION_COOKIE, isSessionId } from "@/app/_lib/accounts/session";
import { checkOperatorSession, OPS_SESSION_COOKIE, type OpsVerdict } from "./gate";
import { opsAccounts, type ResolvedOpsSession } from "./accounts-db";
import { OPS_RETURN_HEADER, safeOpsReturnPath } from "./return-path";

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
 * makes the same `checkOperatorSession` call on `req.cookies` itself and then
 * the same row check through `operatorSessionIsLive` (the stored-site viewer,
 * its media, the upload thumbnails). The sign-in form is the one surface that
 * does not, because it is the way in; sign-out takes the signature only, so a
 * revoked session can still clear its own cookie.
 *
 * A refusal is one of two answers (issue #195, Brendan 2026-11-16: "show a
 * sign-in link instead of a 404"; INV-28 clause 3 as amended 2026-11-16):
 *   - a signed-out GET or HEAD of a page gets `unauthorized()`, which renders
 *     the sign-in screen (`src/app/control/unauthorized.tsx`): a 401 with one
 *     link to `/ops/enter` carrying the page asked for, and no ops data;
 *   - everything else gets `notFound()`, as before: any other method, a
 *     request the middleware did not mark as a page GET, and a visitor who is
 *     signed in to a customer account but is not an operator (product
 *     acceptance 4: a signed-in non-operator keeps today's refusal).
 * "Signed out" means no live operator session: none, a malformed, tampered,
 * expired or revoked one, or an unset signing key. Both answers throw, so
 * callers write `await requireOperator()` and then carry on as if access were
 * certain. Either way no store behind the console has been read.
 */
export async function requireOperator(): Promise<void> {
  const store = await cookies();
  const verdict = checkOperatorSession(store.get(OPS_SESSION_COOKIE)?.value ?? null);
  if (await operatorSessionIsLive(verdict)) return;
  if (await mayOfferSignIn(store.get(ACCOUNT_SESSION_COOKIE)?.value ?? null)) unauthorized();
  notFound();
}

/**
 * True only for a page GET the middleware marked (its return header is a safe
 * `/ops` path) from a visitor who carries no customer account session cookie.
 * Fails closed to false, so to the 404: a missing or unsafe header refuses as
 * before, and so does any well-formed account session cookie. The cookie is
 * judged by its shape, not by reading the session store: a read would let a
 * files-mode expiry sweep delete a file from an ops page, and INV-28 clause 5
 * allows no write here. A stale account cookie therefore keeps the 404 too,
 * which is the refusal, never a leak.
 */
async function mayOfferSignIn(accountSessionCookie: string | null): Promise<boolean> {
  const requestHeaders = await headers();
  if (safeOpsReturnPath(requestHeaders.get(OPS_RETURN_HEADER)) === null) return false;
  return !isSessionId(accountSessionCookie);
}

/**
 * The whole admission decision on a verdict a caller already took from
 * `checkOperatorSession`: the page gate above and every read route handler
 * under `/control/ops` make exactly this call, so a revoked session is refused
 * everywhere at once (security review 2026-09-28, M4).
 *
 * A write session (a named operator) is a signed pointer at an ops_sessions
 * row. The cookie signature is verified by the verdict; per-session
 * revocation, the row's own expiry and operator disablement are enforced here
 * by reading the row. A read session (shared passphrase) is stateless and
 * needs no row. Fails closed to false if the backing cannot confirm a live
 * session, including a thrown read.
 */
export async function operatorSessionIsLive(verdict: OpsVerdict): Promise<boolean> {
  if (!verdict.ok) return false;
  if (verdict.capability === "read") return true;
  return (await resolveLiveWriteSession(verdict.sessionId)) !== null;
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
