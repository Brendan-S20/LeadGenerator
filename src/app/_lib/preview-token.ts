import { z } from "zod";

/**
 * Share tokens for unpublished tenant previews.
 *
 * Phase 1 has no database on purpose, so a preview token cannot be a row. It is
 * derived instead: an HMAC-SHA256 over the tenant slug and an expiry, keyed by a
 * server secret that exists only in the environment. Nothing to store, nothing
 * to look up, and it works identically in the edge middleware and in a test.
 *
 * Format: `1.<expiry in base36 seconds>.<first 16 bytes of the MAC, base64url>`
 *
 * Three properties this shape buys, all of which a later database-backed
 * version must keep:
 *
 *   1. A token is bound to one slug. A token minted for `alpha` never admits
 *      `beta`, because the slug is inside the signed message. This is the
 *      tenant isolation property and it has a test.
 *   2. A token expires. An emailed preview link for a business that never
 *      bought should not still open a year later, and without a database there
 *      is no other way to age one out.
 *   3. Verification is constant time and fails closed. No secret configured
 *      means no preview is reachable, which is the correct failure for a gate.
 *
 * What it does not buy: revoking one link. Rotating PREVIEW_SHARE_SECRET
 * revokes every outstanding link at once, and that is the only revocation
 * available until the tenants table exists.
 *
 * Mint a link by hand while developing. Put this in `mint.mts` at the
 * repository root and run `npx tsx mint.mts vandenberg-roofing`:
 *
 *   import { mintPreviewToken } from "./src/app/_lib/preview-token.ts";
 *   for (const slug of process.argv.slice(2)) console.log(await mintPreviewToken(slug));
 *
 * A `npm run preview:link` wrapper belongs in `scripts/`, which this sprint
 * does not own. Until it exists the two lines above are the whole tool.
 */

/** Query parameter that carries the token on the first visit. */
export const PREVIEW_QUERY_PARAM = "k";

/** Cookie that carries it on every visit after that. Host scoped, HttpOnly. */
export const PREVIEW_COOKIE = "nl_preview";

/** Default life of a minted link. */
export const DEFAULT_PREVIEW_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Upper bound on the cookie, so a long lived link still re-presents itself. */
export const PREVIEW_COOKIE_MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

const TOKEN_VERSION = "1";
const MAC_BYTES = 16;

/**
 * A tenant slug as it can appear in a host label. Lowercase, no dots, no
 * underscores, because it has already been cut out of a DNS name.
 */
export const PreviewSlug = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "slug must be a DNS label");

/**
 * The untrusted side. Anything arriving from a query string or a cookie is
 * parsed by this before it reaches a comparison.
 */
export const PreviewTokenInput = z
  .string()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9_.-]+$/, "token must be url safe");

export type PreviewVerdict =
  | { ok: true; expiresAt: Date }
  | { ok: false; reason: "no_secret" | "malformed" | "expired" | "bad_signature" };

/** Just the shape this module needs, so a test can pass a two key object. */
export type PreviewEnv = Record<string, string | undefined>;

const encoder = new TextEncoder();

/** Reads the secret. Returns null rather than throwing, so callers fail closed. */
export function previewSecret(env: PreviewEnv = process.env): string | null {
  const raw = env.PREVIEW_SHARE_SECRET;
  if (typeof raw !== "string") return null;
  const secret = raw.trim();
  if (secret.length < 32) return null;
  return secret;
}

function signedMessage(slug: string, expiresAtSeconds: number): string {
  return `northlight-preview.v${TOKEN_VERSION}:${slug}:${expiresAtSeconds}`;
}

async function mac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return base64url(new Uint8Array(signature).slice(0, MAC_BYTES));
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Compares two already-validated url-safe strings without an early exit. */
export function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Mints a share token. Throws when the secret is missing, because a caller that
 * wants a token wants a usable one, and a silent empty string would end up in a
 * link we hand to a customer.
 */
export async function mintPreviewToken(
  slug: string,
  opts: { ttlSeconds?: number; now?: Date; env?: PreviewEnv } = {},
): Promise<string> {
  const parsedSlug = PreviewSlug.parse(slug);
  const secret = previewSecret(opts.env);
  if (!secret) {
    throw new Error(
      "PREVIEW_SHARE_SECRET is missing or shorter than 32 characters. See .env.example.",
    );
  }
  const now = opts.now ?? new Date();
  const ttl = opts.ttlSeconds ?? DEFAULT_PREVIEW_TTL_SECONDS;
  const expiresAt = Math.floor(now.getTime() / 1000) + ttl;
  const signature = await mac(secret, signedMessage(parsedSlug, expiresAt));
  return `${TOKEN_VERSION}.${expiresAt.toString(36)}.${signature}`;
}

/**
 * Verifies a candidate token against one slug. Every rejection path returns the
 * same shape, and the caller must not tell the visitor which one it hit.
 */
export async function verifyPreviewToken(
  slug: string,
  candidate: string,
  opts: { now?: Date; env?: PreviewEnv } = {},
): Promise<PreviewVerdict> {
  const secret = previewSecret(opts.env);
  if (!secret) return { ok: false, reason: "no_secret" };

  const slugCheck = PreviewSlug.safeParse(slug);
  const tokenCheck = PreviewTokenInput.safeParse(candidate);
  if (!slugCheck.success || !tokenCheck.success) return { ok: false, reason: "malformed" };

  const parts = tokenCheck.data.split(".");
  if (parts.length !== 3) return { ok: false, reason: "malformed" };
  const [version, expiryPart, signature] = parts as [string, string, string];
  if (version !== TOKEN_VERSION) return { ok: false, reason: "malformed" };
  if (!/^[0-9a-z]{1,12}$/.test(expiryPart)) return { ok: false, reason: "malformed" };

  const expiresAtSeconds = Number.parseInt(expiryPart, 36);
  if (!Number.isSafeInteger(expiresAtSeconds) || expiresAtSeconds <= 0) {
    return { ok: false, reason: "malformed" };
  }

  const expected = await mac(secret, signedMessage(slugCheck.data, expiresAtSeconds));
  if (!constantTimeEquals(expected, signature)) return { ok: false, reason: "bad_signature" };

  const now = opts.now ?? new Date();
  if (expiresAtSeconds * 1000 <= now.getTime()) return { ok: false, reason: "expired" };

  return { ok: true, expiresAt: new Date(expiresAtSeconds * 1000) };
}

/** Seconds of cookie life for an accepted token, capped and never negative. */
export function cookieMaxAgeFor(expiresAt: Date, now: Date = new Date()): number {
  const remaining = Math.floor((expiresAt.getTime() - now.getTime()) / 1000);
  return Math.max(0, Math.min(remaining, PREVIEW_COOKIE_MAX_AGE_SECONDS));
}
