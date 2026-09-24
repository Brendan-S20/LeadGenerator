import type { NextRequest, NextResponse } from "next/server";
import {
  LEGACY_OPS_COOKIE,
  OPS_SESSION_COOKIE,
  OPS_SESSION_MAX_AGE_SECONDS,
  OPS_SESSION_PATH,
} from "./gate";

/**
 * The cookie writes for the operator session, shared by `/ops/enter` and
 * `/ops/sign-out` so both describe the cookie identically. A clear that
 * differs from the set in path or name clears nothing, silently.
 *
 * The value written here is minted in `gate.ts` and is signed with a key
 * derived from `OPS_TOKEN` by scrypt, never keyed by the passphrase itself.
 * ADR-0018 records why: the signed message is public in this cookie and
 * HMAC-SHA256 is fast, so a raw-passphrase key would turn one stolen cookie
 * into offline guessing material against the passphrase.
 */

/** The origin the visitor actually typed, from the Host header this request
 * arrived on. Same rule `middleware.ts` follows for preview redirects: a
 * redirect that lands on a different host than the visitor typed is its own
 * bug, and behind the middleware rewrite `req.url` is not always that host. */
export function originOf(req: NextRequest): string {
  const url = new URL(req.url);
  const host = req.headers.get("host") ?? url.host;
  const forwardedProto = req.headers.get("x-forwarded-proto");
  const proto =
    forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

export function isSecureOrigin(origin: string): boolean {
  return origin.startsWith("https:");
}

export function setOperatorSessionCookie(res: NextResponse, value: string, secure: boolean): void {
  res.cookies.set({
    name: OPS_SESSION_COOKIE,
    value,
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: OPS_SESSION_PATH,
    maxAge: OPS_SESSION_MAX_AGE_SECONDS,
  });
}

/** Expired, empty value, same name and path as the set. */
export function clearOperatorSessionCookie(res: NextResponse, secure: boolean): void {
  res.cookies.set({
    name: OPS_SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: OPS_SESSION_PATH,
    maxAge: 0,
    expires: new Date(0),
  });
}

/**
 * Expires the retired raw-token cookie (`nl_ops`, path `/`) if the browser
 * sent one. Only when present, so a clean browser never sees the old name.
 */
export function purgeLegacyCookie(req: NextRequest, res: NextResponse, secure: boolean): void {
  if (!req.cookies.has(LEGACY_OPS_COOKIE)) return;
  res.cookies.set({
    name: LEGACY_OPS_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
}
