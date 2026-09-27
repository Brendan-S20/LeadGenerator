import { z } from "zod";
import { constantTimeEquals } from "@/app/_lib/preview-token";
import { normalizeEmail } from "@/lib/providers/outbound";

/**
 * Unsubscribe tokens, INV-25 item 4. Lives beside the endpoint that verifies
 * it, in its own file because a Route Handler file may export only the HTTP
 * methods.
 *
 * Token: `1.<HMAC-SHA256 over "northlight-unsubscribe.v1:<normalized address>",
 * base64url>`, keyed by OUTBOUND_UNSUBSCRIBE_SECRET. The address itself is not
 * in the token: it travels beside it as the `a` parameter of the URL the
 * outbound provider builds (`src/lib/providers/outbound/unsubscribe.ts` owns
 * that URL shape), and the endpoint verifies the pair.
 *
 * NO EXPIRY, BY DESIGN. INV-25 requires the opt-out mechanism to work for at
 * least 30 days after a send and sets our own target as "never expires, which
 * is cheaper than tracking one". There is no timestamp in the signed message
 * and no clock read anywhere in this file, so there is nothing to age out; a
 * test mints, advances a mocked clock by decades, and still verifies. Do not
 * add an expiry: an unsubscribe link that stops working on an old message is
 * a CAN-SPAM violation the day it stops. The full 32-byte MAC is kept, not
 * truncated, because a token that never expires has forever to be guessed at.
 *
 * `mintUnsubscribeToken` is the outbound provider's injected dependency
 * (`ComposeDeps.unsubscribeToken`). The provider never imports this file (lib
 * does not import app, and the provider never holds the secret); the app
 * passes `unsubscribeComposeDeps(origin)` when it composes. Rotating the
 * secret invalidates every link ever mailed, so it is never rotated casually:
 * see `.env.example`.
 */

const TOKEN_VERSION = "1";
const MIN_SECRET_LENGTH = 32;

export type UnsubscribeEnv = Record<string, string | undefined>;

/** Charset and length gate applied before any comparison. */
export const UnsubscribeTokenInput = z
  .string()
  .min(16)
  .max(128)
  .regex(/^[A-Za-z0-9_.-]+$/, "token must be url safe");

export type UnsubscribeVerdict = { ok: true; email: string } | { ok: false };

const encoder = new TextEncoder();

/** Reads the secret. Null rather than a throw, so verification fails closed. */
export function unsubscribeSecret(env: UnsubscribeEnv = process.env): string | null {
  const raw = env.OUTBOUND_UNSUBSCRIBE_SECRET;
  if (typeof raw !== "string") return null;
  const secret = raw.trim();
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

function signedMessage(normalized: string): string {
  return `northlight-unsubscribe.v${TOKEN_VERSION}:${normalized}`;
}

async function mac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  let binary = "";
  for (const byte of signature) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Mints the token for an address, normalizing it first. Throws when the
 * secret is missing: a message whose unsubscribe link cannot verify must not
 * be built, and the composer turns this throw into a refusal to construct.
 */
export async function mintUnsubscribeToken(email: string, opts: { env?: UnsubscribeEnv } = {}): Promise<string> {
  const secret = unsubscribeSecret(opts.env);
  if (!secret) {
    throw new Error("OUTBOUND_UNSUBSCRIBE_SECRET is missing or shorter than 32 characters. See .env.example.");
  }
  const normalized = normalizeEmail(email);
  if (normalized.length === 0) throw new Error("cannot mint an unsubscribe token for an empty address");
  return `${TOKEN_VERSION}.${await mac(secret, signedMessage(normalized))}`;
}

/**
 * Verifies a token against an address and returns the normalized address.
 * Every rejection is the same `{ ok: false }`, with no reason attached, so no
 * caller can end up telling a visitor which check failed.
 */
export async function verifyUnsubscribeToken(
  email: unknown,
  candidate: unknown,
  opts: { env?: UnsubscribeEnv } = {},
): Promise<UnsubscribeVerdict> {
  const secret = unsubscribeSecret(opts.env);
  if (!secret) return { ok: false };
  if (typeof email !== "string") return { ok: false };
  const normalized = normalizeEmail(email);
  if (normalized.length === 0) return { ok: false };

  const parsed = UnsubscribeTokenInput.safeParse(candidate);
  if (!parsed.success) return { ok: false };
  const dot = parsed.data.indexOf(".");
  if (dot === -1 || parsed.data.slice(0, dot) !== TOKEN_VERSION) return { ok: false };

  const expected = await mac(secret, signedMessage(normalized));
  if (!constantTimeEquals(expected, parsed.data.slice(dot + 1))) return { ok: false };
  return { ok: true, email: normalized };
}

/**
 * The two `ComposeDeps` fields the outbound composer needs from the app, in
 * one place so every caller wires the same mint function. `origin` is the
 * control plane origin, e.g. `https://app.customerready.app`.
 */
export function unsubscribeComposeDeps(origin: string): {
  unsubscribeToken: (normalizedEmail: string) => Promise<string>;
  unsubscribeOrigin: string;
} {
  return { unsubscribeToken: (normalizedEmail) => mintUnsubscribeToken(normalizedEmail), unsubscribeOrigin: origin };
}
