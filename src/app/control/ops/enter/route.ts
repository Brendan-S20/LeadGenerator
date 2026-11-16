import { NextResponse, type NextRequest } from "next/server";
import { mintOperatorSession, verifyOperatorPassphrase } from "@/app/_lib/ops/gate";
import {
  isSecureOrigin,
  originOf,
  purgeLegacyCookie,
  setOperatorSessionCookie,
} from "@/app/_lib/ops/session-cookie";
import { OPS_HOME, OPS_RETURN_PARAM, safeOpsReturnPath } from "@/app/_lib/ops/return-path";
import { admitSignIn } from "./gate-state";
import { emailSignIn, namedSignIn } from "./named-signin";
import {
  EMAIL_FIELD,
  OPERATOR_FIELD,
  PASSPHRASE_FIELD,
  RETURN_FIELD,
  SIGN_IN_FAILURE_DELAY_MS,
  SIGN_IN_MAX_BODY_BYTES,
  renderSignInForm,
} from "./sign-in-form";

/**
 * `/ops/enter`, the way into the back house.
 *
 * GET renders the sign-in form. POST reads the form body. Three shapes, in
 * this order (ADR-0029 Deploy A):
 *   1. an email: email plus that operator's own password (`emailSignIn`),
 *      minting a write session that points at an `ops_sessions` row;
 *   2. a display name in the legacy `operator` field (ADR-0022 decision 3,
 *      no longer on the form, deleted by Deploy B), the same write session;
 *   3. neither: the password field is compared to `OPS_TOKEN` in constant time
 *      (`gate.ts`) and a match mints the stateless read-only session (deleted
 *      by Deploy B).
 * A success 303s to `/ops` (or the carried return path) with a signed 12 hour session cookie, which holds
 * the signed session, never a credential. A filled-in email never falls
 * through to the shared key: it is an email attempt, right or wrong.
 *
 * The URL is never read for a credential. The retired entry,
 * `GET /ops/enter?t=<token>`, now gets the plain form and grants nothing, and
 * a POST ignores its query string the same way: a token must never ride in a
 * URL again, because URLs land in history, logs and Referer headers.
 *
 * The one URL read (issue #195, INV-28 clauses 1 and 3 as amended
 * 2026-11-16): GET takes `?next=`, the page a signed-out operator asked for,
 * passed straight through `safeOpsReturnPath`, and carries it into the form as
 * a hidden field. It is a page path, never a credential. The POST takes it
 * from the body only, checks it again, and on success 303s there instead of
 * to `/ops`. An unsafe value (another origin, `//host`, a backslash, an
 * encoded trick, anything outside `/ops`) is dropped and the sign-in goes to
 * `/ops`. A failure re-renders the plain form without it, byte for byte the
 * response it was before #195: a refusal at the cap never reads the body, so
 * carrying the field only on other failures would tell a guesser which kind
 * of refusal they got. After a failed try, a sign-in lands on `/ops`.
 *
 * A failed POST waits `SIGN_IN_FAILURE_DELAY_MS`, then re-renders the form
 * with one fixed failure line. It is the same response whatever the reason,
 * including `OPS_TOKEN` unset, so the form never reveals whether a back house
 * is configured (gate.ts properties 1 and 2).
 *
 * Guessing is bounded (INV-28 clause 4 as amended 2026-09-24c,
 * `gate-state.ts`). Before the body is read, every POST sweeps and counts the
 * attempts of the last 24 hours, and below the cap reserves one row and
 * counts again. At the cap, over it on the second count, or when the counter
 * cannot be read or written, the POST gets that same failure response
 * without the presented value being read or compared, even a correct one.
 * An admitted attempt keeps its row whatever the outcome, a success included.
 *
 * This is the one surface under `/control/ops` that answers 200 without a
 * session. It carries noindex like every other ops response.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FORM_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, private",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  // Inline styles only, no script, posts only to this origin, never framed.
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
} as const;

export function GET(req: NextRequest): NextResponse {
  return form(req, false, safeOpsReturnPath(req.nextUrl.searchParams.get(OPS_RETURN_PARAM)));
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  // Reserve-then-recount, before the body is read: at or over the cap, or
  // with the counter unreadable or unwritable, refuse with no guess tested.
  // An admitted request has already written its row; nothing below writes
  // gate state again, on failure or on success. Both sign-in shapes reserve
  // one row here, so a named attempt counts toward the cap like a shared one.
  if ((await admitSignIn()) !== "open") return refuse(req);

  const creds = await readCredentials(req);
  if (creds === null) return refuse(req);
  const returnPath = safeOpsReturnPath(creds.returnPath);

  // Email sign-in (write-capable), ADR-0029. Every refusal inside is one
  // scrypt comparison and lands on the same fixed failure below.
  if (creds.email.length > 0) {
    const signed = await emailSignIn(creds.email, creds.passphrase);
    if (signed === null) return refuse(req);
    return signedIn(req, signed.value, returnPath);
  }

  // Named operator sign-in by display name (write-capable), until Deploy B. A
  // postgres-mode feature: with no accounts backing, `namedSignIn` returns
  // null and this refuses. The shared passphrase can never take this branch.
  if (creds.operator.length > 0) {
    const named = await namedSignIn(creds.operator, creds.passphrase);
    if (named === null) return refuse(req);
    return signedIn(req, named.value, returnPath);
  }

  // Shared passphrase (read-only), today's behavior.
  if (creds.passphrase.length === 0 || !verifyOperatorPassphrase(creds.passphrase)) return refuse(req);
  const session = mintOperatorSession();
  // Unreachable while verification passed, since both read the same
  // configured token; kept so a future edit cannot turn it into a 303 with no
  // cookie.
  if (session === null) return form(req, true, null);
  return signedIn(req, session.value, returnPath);
}

/** The success response: a 303 to `/ops`, or to the checked return path, carrying the session cookie. */
function signedIn(req: NextRequest, cookieValue: string, returnPath: string | null): NextResponse {
  // The browser-facing path is `/ops`: the middleware rewrites the control
  // host's `/ops/*` onto `/control/ops/*`, so redirecting to the rewritten
  // path would send the operator to `/control/control/ops`.
  const origin = originOf(req);
  const secure = isSecureOrigin(origin);
  // `safeOpsReturnPath` again at the point of use: only a same-origin `/ops`
  // path is ever joined to our own origin here.
  const target = safeOpsReturnPath(returnPath) ?? OPS_HOME;
  const res = NextResponse.redirect(new URL(target, origin), 303);
  setOperatorSessionCookie(res, cookieValue, secure);
  purgeLegacyCookie(req, res, secure);
  res.headers.set("cache-control", "no-store, private");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

/** Every refused POST, whatever the reason: the fixed delay, then the form
 * with the one failure line and no return path, identical for every reason. */
async function refuse(req: NextRequest): Promise<NextResponse> {
  await new Promise((resolve) => setTimeout(resolve, SIGN_IN_FAILURE_DELAY_MS));
  return form(req, true, null);
}

function form(req: NextRequest, failed: boolean, returnPath: string | null): NextResponse {
  const res = new NextResponse(renderSignInForm({ failed, returnPath }), { status: 200, headers: FORM_HEADERS });
  purgeLegacyCookie(req, res, isSecureOrigin(originOf(req)));
  return res;
}

/**
 * The email, legacy operator name and password from an urlencoded form body, or null for
 * anything else (a non-form or oversized body, which refuses like a wrong
 * passphrase). Both fields default to empty when absent, so a body missing the
 * passphrase is a clean failure, not a crash. The body is read with a byte cap
 * rather than through `formData()`, which would buffer whatever size a client
 * chose to send. The URL is never read: only the request body.
 */
async function readCredentials(
  req: NextRequest,
): Promise<{ email: string; operator: string; passphrase: string; returnPath: string | null } | null> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/x-www-form-urlencoded")) return null;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > SIGN_IN_MAX_BODY_BYTES) return null;
  if (req.body === null) return null;

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > SIGN_IN_MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  const body = new URLSearchParams(new TextDecoder().decode(Buffer.concat(chunks)));
  return {
    email: (body.get(EMAIL_FIELD) ?? "").trim(),
    operator: (body.get(OPERATOR_FIELD) ?? "").trim(),
    passphrase: body.get(PASSPHRASE_FIELD) ?? "",
    returnPath: body.get(RETURN_FIELD),
  };
}
