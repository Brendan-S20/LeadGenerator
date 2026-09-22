import { NextResponse, type NextRequest } from "next/server";
import {
  checkOperatorToken,
  OPS_COOKIE,
  OPS_COOKIE_MAX_AGE_SECONDS,
  OPS_QUERY_PARAM,
} from "@/app/_lib/ops/gate";

/**
 * The first visit. `GET /ops/enter?t=<OPS_TOKEN>` checks the token, puts it in
 * an HttpOnly cookie and redirects to `/ops`. Every later request carries the
 * cookie, so the token is typed into a URL bar once rather than being pasted
 * into every link.
 *
 * A wrong or missing token gets the same 404 the pages give, with no hint that
 * this path is the way in. ADR-0008's refusal posture, and the reason
 * `checkOperatorToken`'s reason code never reaches the response.
 *
 * This is the whole of the cookie machinery. There is no operator session
 * record, no rotation endpoint and no sign out: rotating `OPS_TOKEN` in the
 * environment invalidates every cookie at once, which is the only revocation
 * Phase 1 has and is honest about (see `gate.ts`).
 */

export const dynamic = "force-dynamic";

export function GET(req: NextRequest): NextResponse {
  const presented = new URL(req.url).searchParams.get(OPS_QUERY_PARAM);
  if (!checkOperatorToken(presented).ok) return refuse();

  // The browser-facing path is `/ops`: the middleware rewrites the control
  // host's `/ops/*` onto `/control/ops/*`, so redirecting to the rewritten
  // path would send the operator to `/control/control/ops`. The absolute URL
  // is built from the Host header this request actually arrived on, the same
  // rule `middleware.ts` follows for preview redirects, because a redirect
  // that lands on a different host than the visitor typed is its own bug.
  const target = new URL("/ops", originOf(req));
  const res = NextResponse.redirect(target, 303);
  res.cookies.set({
    name: OPS_COOKIE,
    value: presented as string,
    httpOnly: true,
    sameSite: "lax",
    secure: target.protocol === "https:",
    path: "/",
    maxAge: OPS_COOKIE_MAX_AGE_SECONDS,
  });
  res.headers.set("Cache-Control", "no-store, private");
  return res;
}

function originOf(req: NextRequest): string {
  const url = new URL(req.url);
  const host = req.headers.get("host") ?? url.host;
  const forwardedProto = req.headers.get("x-forwarded-proto");
  const proto =
    forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

function refuse(): NextResponse {
  return new NextResponse("Not found", {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
