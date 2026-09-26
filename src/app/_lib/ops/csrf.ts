import { createHmac } from "node:crypto";
import type { NextRequest } from "next/server";
import {
  digestEquals,
  OPS_SESSION_SIGNING_SECRET_ENV,
  OPS_SESSION_SIGNING_SECRET_MIN_LENGTH,
  type OpsEnv,
} from "./gate";
import { originOf } from "./session-cookie";

/**
 * CSRF for the operator console's write controls (ADR-0022 decision 4, INV-28
 * clause 5 amendment). Two independent checks, both required on every console
 * write, layered over the session cookie's SameSite=Lax (which already blocks a
 * cross-site POST from carrying the session at all):
 *
 *   1. An origin check (`isSameOrigin`): the request's `Origin`, or its
 *      `Referer` when a browser omits `Origin`, must equal the host the operator
 *      is on. Neither present is a refusal, not a pass.
 *   2. A per-session token (`opsCsrfToken` / `verifyOpsCsrf`) bound to the
 *      operator's session cookie value: an HMAC of that cookie value under
 *      `OPS_SESSION_SIGNING_SECRET`. The cookie is httpOnly, so a cross-site
 *      page cannot read it and therefore cannot compute the token; only a page
 *      rendered under the operator's own write session carries a valid one. A
 *      read-only session's cookie yields a different token, and the capability
 *      gate (`requireWriteOperator`) refuses that session before any write, so
 *      the token binding is to the write-capable session in practice.
 *
 * Framework-free apart from the `NextRequest` header reads in `isSameOrigin`, so
 * the token helpers unit test with a plain string and a one-key env.
 */

const CSRF_MESSAGE_LABEL = "nl-ops-csrf/v1/";

/**
 * The CSRF token for a session cookie value, or null when the signing secret is
 * unset or too short (so a misconfigured deployment mints no token and every
 * write is refused). The value is public in a rendered form; its security is
 * that only the holder of the httpOnly session cookie can be shown it.
 */
export function opsCsrfToken(sessionCookieValue: string, env: OpsEnv = process.env): string | null {
  const secret = (env[OPS_SESSION_SIGNING_SECRET_ENV] ?? "").trim();
  if (secret.length < OPS_SESSION_SIGNING_SECRET_MIN_LENGTH) return null;
  if (typeof sessionCookieValue !== "string" || sessionCookieValue.length === 0) return null;
  return createHmac("sha256", secret).update(`${CSRF_MESSAGE_LABEL}${sessionCookieValue}`).digest("base64url");
}

/**
 * Verifies a presented token against the one derived from the session cookie
 * value, in constant time. A missing secret, a missing cookie value or a
 * non-string token is a false, never a throw, so every caller fails closed.
 */
export function verifyOpsCsrf(sessionCookieValue: string, presented: unknown, env: OpsEnv = process.env): boolean {
  const expected = opsCsrfToken(sessionCookieValue, env);
  if (expected === null || typeof presented !== "string" || presented.length === 0) return false;
  return digestEquals(expected, presented);
}

/**
 * True when the request's declared origin matches the host it arrived on. Uses
 * `Origin` first, falls back to the `Referer` origin, and fails closed when
 * neither is present or parseable.
 */
export function isSameOrigin(req: NextRequest): boolean {
  const expected = originOf(req);
  const origin = req.headers.get("origin");
  if (origin !== null && origin.length > 0) return origin === expected;
  const referer = req.headers.get("referer");
  if (referer !== null && referer.length > 0) {
    try {
      return new URL(referer).origin === expected;
    } catch {
      return false;
    }
  }
  return false;
}
