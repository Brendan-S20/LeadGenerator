/**
 * The unsubscribe URL contract, shared by the composer (which builds it) and
 * the unsubscribe endpoint (which reads it). INV-25.
 *
 * Shape: `<origin>/api/unsubscribe?a=<address>&t=<token>`
 *   - `a` is the normalized recipient, base64url encoded. Encoded, not
 *     encrypted: it keeps a plain address out of request logs and link
 *     previews, nothing more. The token is the security.
 *   - `t` is the HMAC over the normalized address with
 *     OUTBOUND_UNSUBSCRIBE_SECRET, produced by a function the caller injects.
 *     This module never sees the secret. No expiry by design: INV-25 says the
 *     endpoint never expires.
 *
 * 16 CFR 316.5: the opt-out may ask for nothing but the address and the
 * preference. The URL carries both. The endpoint's GET page renders one
 * POST button (scanner-prefetch protection; the platform's route comments
 * carry the reasoning) and asks for nothing further; RFC 8058 one-click
 * POSTs skip the page entirely.
 */

import { normalizeEmail } from "./normalize";

export const UNSUBSCRIBE_PATH = "/api/unsubscribe";
export const UNSUBSCRIBE_ADDRESS_PARAM = "a";
export const UNSUBSCRIBE_TOKEN_PARAM = "t";

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null;
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Accepts `https:` anywhere, `http:` only on localhost, and returns the bare
 * origin. Throws a plain `Error`; the composer turns it into a typed one.
 */
export function assertLinkOrigin(value: string): string {
  const url = new URL(value);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error("link origin must be https, or http on localhost");
  }
  return url.origin;
}

/** Builds the URL for an already-normalized address and its token. */
export function buildUnsubscribeUrl(args: { origin: string; normalizedEmail: string; token: string }): string {
  const url = new URL(UNSUBSCRIBE_PATH, assertLinkOrigin(args.origin));
  url.searchParams.set(UNSUBSCRIBE_ADDRESS_PARAM, toBase64Url(args.normalizedEmail));
  url.searchParams.set(UNSUBSCRIBE_TOKEN_PARAM, args.token);
  return url.toString();
}

/**
 * The endpoint's half. Returns the normalized address and the token exactly
 * as carried, or `null` if either is missing or unreadable. Does NOT verify
 * the token: that is the endpoint's job, with the secret it owns.
 */
export function readUnsubscribeParams(params: URLSearchParams): { email: string; token: string } | null {
  const encoded = params.get(UNSUBSCRIBE_ADDRESS_PARAM);
  const token = params.get(UNSUBSCRIBE_TOKEN_PARAM);
  if (!encoded || !token) return null;
  const decoded = fromBase64Url(encoded);
  if (decoded === null || decoded.length === 0) return null;
  return { email: normalizeEmail(decoded), token };
}
