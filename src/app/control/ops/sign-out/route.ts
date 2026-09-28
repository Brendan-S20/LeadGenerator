import { NextResponse, type NextRequest } from "next/server";
import { revokeSignedOutSession } from "@/app/_lib/ops/accounts-db";
import { checkOperatorSession, OPS_SESSION_COOKIE } from "@/app/_lib/ops/gate";
import {
  clearOperatorSessionCookie,
  isSecureOrigin,
  originOf,
  purgeLegacyCookie,
} from "@/app/_lib/ops/session-cookie";
import { refusalBody } from "@/app/_lib/preview-gate";

/**
 * `POST /ops/sign-out`, from the button in the ops layout.
 *
 * Two kinds of session reach here. A read session (the shared passphrase) is
 * stateless (`gate.ts`): nothing server side records it, so clearing the
 * cookie is the whole of its sign-out, and a copy of the cookie value taken
 * before would still verify until it expires; rotating `OPS_TOKEN` is what
 * ends every read session at once. A write session (a named operator) is a
 * pointer at an `ops_sessions` row, and sign-out revokes that row as well as
 * clearing the cookie (security review 2026-09-28, M4), so every page and
 * route refuses a copy of the cookie from then on (`operatorSessionIsLive`).
 * If the revoke cannot be written the cookie is still cleared and the miss
 * is logged, with no session id; the row then expires on its own, as before.
 *
 * The gate here is the signature only, not the row: a session already revoked
 * or disabled elsewhere must still be able to clear its own cookie.
 *
 * Gated like every other ops surface. Without a valid session this is the
 * same 404 the site viewer gives, which also makes it useless as a cross-site
 * target: a POST from another site carries no SameSite=Lax cookie, so it is
 * refused and signs nobody out.
 *
 * GET is refused rather than left to Next's 405, which would confirm that
 * something answers at this path.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function refuse(): NextResponse {
  return new NextResponse(refusalBody(), {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

export function GET(req: NextRequest): NextResponse {
  // Signing out is a POST, so GET is the same 404 with or without a session.
  // The session check still comes first, as in every handler under
  // /control/ops (INV-28 clause 3, pinned by the C4 scan in
  // `src/app/_lib/ops/inv28.test.ts`), so an edit that ever gives GET a body
  // starts from a gated handler.
  if (!checkOperatorSession(req.cookies.get(OPS_SESSION_COOKIE)?.value ?? null).ok) return refuse();
  return refuse();
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const verdict = checkOperatorSession(req.cookies.get(OPS_SESSION_COOKIE)?.value ?? null);
  if (!verdict.ok) return refuse();

  if (verdict.capability === "write" && verdict.sessionId !== null) {
    if (!(await revokeSignedOutSession(verdict.sessionId))) {
      console.error("[ops] sign-out cleared the cookie but could not revoke the session row; it expires on its own");
    }
  }

  const origin = originOf(req);
  const secure = isSecureOrigin(origin);
  const res = NextResponse.redirect(new URL("/ops/enter", origin), 303);
  clearOperatorSessionCookie(res, secure);
  purgeLegacyCookie(req, res, secure);
  res.headers.set("cache-control", "no-store, private");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}
