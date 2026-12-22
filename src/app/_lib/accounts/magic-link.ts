import { z } from "zod";

/**
 * Magic-link sign-in tokens. Same HMAC pattern as
 * `src/app/_lib/preview-token.ts` (ADR-0008), with its own secret env var:
 * `ACCOUNT_MAGIC_LINK_SECRET`, documented in `.env.example`. One thing a
 * preview token does not need to carry that this one does: the email is
 * inside the signed message too, because a verifier here has no other way to
 * know who clicked. It expires in `MAGIC_LINK_TTL_SECONDS` (15 minutes).
 *
 * The token is stateless, so on its own it verifies every time until it
 * expires. Single use is not a property of this module: the verify route
 * records each token's first use (`magic-link-use.ts`) and refuses a second.
 * Anything that verifies a token outside that route must record the use the
 * same way, or the link is replayable there.
 *
 * Format: `1.<expiry in base36 seconds>.<email b64url>.<slug b64url>.
 * <first 16 bytes of the MAC, b64url>`. The email and slug ride in the clear,
 * not encrypted, because they are not secret; the MAC is what stops either
 * one from being edited in transit. Verification is constant time and fails
 * closed: no secret configured means no magic link ever verifies.
 */

export const MAGIC_LINK_TTL_SECONDS = 15 * 60;
const TOKEN_VERSION = "1";
const MAC_BYTES = 16;

export type MagicLinkEnv = Record<string, string | undefined>;

export function magicLinkSecret(env: MagicLinkEnv = process.env): string | null {
  const raw = env.ACCOUNT_MAGIC_LINK_SECRET;
  if (typeof raw !== "string") return null;
  const secret = raw.trim();
  if (secret.length < 32) return null;
  return secret;
}

export type MagicLinkVerdict =
  | { ok: true; email: string; slug: string; expiresAt: Date }
  | { ok: false; reason: "no_secret" | "malformed" | "bad_signature" }
  /** The signature held, so the address and site are the ones the link was made for. */
  | { ok: false; reason: "expired"; email: string; slug: string };

const encoder = new TextEncoder();

function signedMessage(email: string, slug: string, expiresAtSeconds: number): string {
  return `northlight-magic.v${TOKEN_VERSION}:${email}:${slug}:${expiresAtSeconds}`;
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

function b64urlEncodeText(value: string): string {
  return base64url(encoder.encode(value));
}

function b64urlDecodeText(value: string): string | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
    const binary = atob(padded + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/** Compares two already-validated url-safe strings without an early exit. */
export function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const TokenInput = z
  .string()
  .min(8)
  .max(512)
  .regex(/^[A-Za-z0-9_.-]+$/, "token must be url safe");

/** Throws when the secret is missing, matching `mintPreviewToken`'s posture:
 * a caller that wants a token wants a usable one. */
export async function mintMagicLinkToken(
  email: string,
  slug: string,
  opts: { ttlSeconds?: number; now?: Date; env?: MagicLinkEnv } = {},
): Promise<string> {
  const secret = magicLinkSecret(opts.env);
  if (!secret) {
    throw new Error("ACCOUNT_MAGIC_LINK_SECRET is missing or shorter than 32 characters. See .env.example.");
  }
  const now = opts.now ?? new Date();
  const ttl = opts.ttlSeconds ?? MAGIC_LINK_TTL_SECONDS;
  const expiresAt = Math.floor(now.getTime() / 1000) + ttl;
  const signature = await mac(secret, signedMessage(email, slug, expiresAt));
  const parts = [
    TOKEN_VERSION,
    expiresAt.toString(36),
    b64urlEncodeText(email),
    b64urlEncodeText(slug),
    signature,
  ];
  return parts.join(".");
}

export async function verifyMagicLinkToken(
  candidate: string,
  opts: { now?: Date; env?: MagicLinkEnv } = {},
): Promise<MagicLinkVerdict> {
  const secret = magicLinkSecret(opts.env);
  if (!secret) return { ok: false, reason: "no_secret" };

  const check = TokenInput.safeParse(candidate);
  if (!check.success) return { ok: false, reason: "malformed" };

  const parts = check.data.split(".");
  if (parts.length !== 5) return { ok: false, reason: "malformed" };
  const [version, expiryPart, emailPart, slugPart, signature] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (version !== TOKEN_VERSION) return { ok: false, reason: "malformed" };
  if (!/^[0-9a-z]{1,12}$/.test(expiryPart)) return { ok: false, reason: "malformed" };

  const expiresAtSeconds = Number.parseInt(expiryPart, 36);
  if (!Number.isSafeInteger(expiresAtSeconds) || expiresAtSeconds <= 0) {
    return { ok: false, reason: "malformed" };
  }

  const email = b64urlDecodeText(emailPart);
  const slug = b64urlDecodeText(slugPart);
  if (email === null || slug === null) return { ok: false, reason: "malformed" };

  const expected = await mac(secret, signedMessage(email, slug, expiresAtSeconds));
  if (!constantTimeEquals(expected, signature)) return { ok: false, reason: "bad_signature" };

  const now = opts.now ?? new Date();
  if (expiresAtSeconds * 1000 <= now.getTime()) return { ok: false, reason: "expired", email, slug };

  return { ok: true, email, slug, expiresAt: new Date(expiresAtSeconds * 1000) };
}
