import { createHash, createHmac, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * The operator gate for the back house at `/ops`. Phase 1, and honest about it.
 *
 * One static secret in the environment (`OPS_TOKEN`), which despite the name
 * is a passphrase Brendan chooses and remembers, not a generated token to keep
 * on hand. The operator types it into the sign-in form at `/ops/enter`; a
 * correct passphrase buys a
 * signed, expiring session cookie, and every request under `/control/ops`
 * checks that session. There are no operator accounts, no roles and no audit
 * of who looked: this is Brendan and nobody else. Phase 2 replaces it with a
 * role check against a Supabase session, which is what
 * `docs/02-architecture.md` section 8 means by "the operator console is a
 * route group behind a role check". Until then the whole of the gate is this
 * file.
 *
 * The session (sprint 2026-09-24-n, Brendan in writing: the back house sits
 * behind a login; ADR-0018). The cookie value is `<expiresAtMs>.<sig>`, where
 * `sig` is HMAC-SHA256 over `nl-ops-session/v2/<expiresAtMs>`, keyed by
 * scrypt of `OPS_TOKEN` (see `sessionKey` below for why derived). So:
 *
 *   - The browser never holds `OPS_TOKEN` in any form. The cookie proves that
 *     whoever minted it knew the token, and says until when; nothing else.
 *   - There is no session table and no new env var. The server keeps no
 *     state, which is why sign-out is only clearing the cookie.
 *   - Rotating `OPS_TOKEN` changes the key, so every outstanding session
 *     fails its signature at once. That is the revocation, on purpose.
 *   - One session cannot be revoked alone before it expires. With one
 *     operator and a 12 hour life, rotation covers that case.
 *
 * Properties the gate keeps, and a replacement must keep:
 *
 *   1. It fails closed. No `OPS_TOKEN`, or one shorter than
 *      `OPS_TOKEN_MIN_LENGTH`, means no passphrase is ever accepted and no
 *      session ever verifies, so every `/ops` surface is a 404. A
 *      misconfigured deployment exposes nothing.
 *   2. Refusal is a 404, never a 401. ADR-0008's posture for preview hosting,
 *      for the same reason: a 401 confirms that an operator console exists at
 *      a path. Callers turn every failure reason below into the same
 *      indistinguishable response; the reasons are for a server log only.
 *      The sign-in form itself is the one deliberate 200, and it answers the
 *      same whether or not `OPS_TOKEN` is set.
 *   3. Every secret comparison is constant time: `timingSafeEqual` over
 *      equal-length digests, so neither the content nor the length of the
 *      configured token leaks through timing.
 *   4. The token is never read from a URL. There is no query parameter
 *      anywhere in this module, and there must not be one again.
 *
 * This module is framework free on purpose so it unit tests with a plain
 * object for the environment and a fixed clock; the `cookies()` read lives in
 * `require-operator.ts` and the cookie writes in `session-cookie.ts`.
 */

/** The session cookie. HttpOnly, SameSite=Lax, scoped to `OPS_SESSION_PATH`. */
export const OPS_SESSION_COOKIE = "nl_ops_session";

/**
 * The browser-facing path the cookie is scoped to. The middleware rewrites the
 * control host's `/ops/*` onto `/control/ops/*`, but cookie path matching runs
 * in the browser against the URL it sees, which is `/ops`.
 */
export const OPS_SESSION_PATH = "/ops";

/** Life of a session. Short by intent: the key is a static shared secret. */
export const OPS_SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;

/**
 * The cookie the retired `?t=` entry set, holding the raw token at path `/`.
 * Nothing reads it any more. The sign-in and sign-out routes expire it on
 * sight so the raw token leaves any browser that still carries one.
 */
export const LEGACY_OPS_COOKIE = "nl_ops";

/**
 * Below this length the configured value is treated as absent. `OPS_TOKEN`
 * holds a passphrase Brendan chooses and remembers (a short sentence or four
 * or more random words; a generated string works too), and one shorter than
 * this is a placeholder, not a secret: the console it would open lists every
 * prospect and every subscription.
 */
export const OPS_TOKEN_MIN_LENGTH = 24;

/** Just the shape this module needs, so a test can pass a one key object. */
export type OpsEnv = Record<string, string | undefined>;

/**
 * One form for both sides of every comparison. Any characters are allowed,
 * inner spaces included. Surrounding whitespace is dropped (an env file line
 * or a paste often carries a stray one), and the string is NFC normalized so
 * an accented letter typed on a phone matches the same letter typed on a
 * laptop, which can arrive as different code points.
 */
function normalizePassphrase(raw: string): string {
  return raw.trim().normalize("NFC");
}

/** Reads the configured passphrase. Returns null rather than throwing, so
 * every caller fails closed by construction. */
export function operatorToken(env: OpsEnv = process.env): string | null {
  const raw = env.OPS_TOKEN;
  if (typeof raw !== "string") return null;
  const token = normalizePassphrase(raw);
  if (token.length < OPS_TOKEN_MIN_LENGTH) return null;
  return token;
}

/** The one server log line for a configured but too short passphrase. It
 * names the rule and never the value or its length. */
export const WEAK_OPS_TOKEN_WARNING = `[ops] OPS_TOKEN is set but shorter than ${OPS_TOKEN_MIN_LENGTH} characters; every sign-in is refused until it is at least ${OPS_TOKEN_MIN_LENGTH}.`;

/**
 * The sign-in decision. `presented` is the form field, untrusted and possibly
 * absent, normalized the same way as the configured value and then compared
 * in constant time.
 *
 * A configured value under the minimum fails every attempt exactly as an
 * unset one does (the visitor cannot tell them apart), and logs
 * `WEAK_OPS_TOKEN_WARNING` so the operator can.
 */
export function verifyOperatorPassphrase(
  presented: unknown,
  env: OpsEnv = process.env,
  warn: (line: string) => void = (line) => console.warn(line),
): boolean {
  const configured = operatorToken(env);
  if (configured === null) {
    const raw = env.OPS_TOKEN;
    if (typeof raw === "string" && raw.trim().length > 0) warn(WEAK_OPS_TOKEN_WARNING);
    return false;
  }
  if (typeof presented !== "string") return false;
  const candidate = normalizePassphrase(presented);
  if (candidate.length === 0) return false;
  return digestEquals(configured, candidate);
}

/**
 * Mints a session value, or null when no token is configured (so a caller
 * cannot mint one by accident on a deployment with no back house).
 */
export function mintOperatorSession(
  opts: { now?: Date; env?: OpsEnv } = {},
): { value: string; expiresAt: Date } | null {
  const key = operatorToken(opts.env ?? process.env);
  if (key === null) return null;
  const now = opts.now ?? new Date();
  const expiresAtMs = now.getTime() + OPS_SESSION_MAX_AGE_SECONDS * 1000;
  return { value: `${expiresAtMs}.${sign(sessionKey(key), expiresAtMs)}`, expiresAt: new Date(expiresAtMs) };
}

export type OpsVerdict =
  | { ok: true; expiresAt: Date }
  | { ok: false; reason: "not_configured" | "missing" | "malformed" | "bad_signature" | "expired" };

/** `<13 digit ms timestamp>.<43 char base64url HMAC-SHA256>`, nothing else. */
const SESSION_SHAPE = /^(\d{13})\.([A-Za-z0-9_-]{43})$/;

/**
 * The whole enforcement decision, made on every request by the layout, every
 * page and the stored-site route handler. `presented` is the cookie value,
 * untrusted and possibly absent.
 *
 * The reason is for a server log, never for the response: see property 2.
 */
export function checkOperatorSession(
  presented: string | null | undefined,
  opts: { now?: Date; env?: OpsEnv } = {},
): OpsVerdict {
  const key = operatorToken(opts.env ?? process.env);
  if (key === null) return { ok: false, reason: "not_configured" };
  if (typeof presented !== "string" || presented.length === 0) return { ok: false, reason: "missing" };

  const match = SESSION_SHAPE.exec(presented);
  if (match === null) return { ok: false, reason: "malformed" };
  const expiresAtMs = Number(match[1]);
  const presentedSig = match[2] as string;

  if (!digestEquals(sign(sessionKey(key), expiresAtMs), presentedSig)) return { ok: false, reason: "bad_signature" };

  const nowMs = (opts.now ?? new Date()).getTime();
  if (expiresAtMs <= nowMs) return { ok: false, reason: "expired" };
  // A validly signed session claiming more life than a session is ever minted
  // with can only come from a changed constant or a leaked key. Either way it
  // is not one this code issued, so it does not admit.
  if (expiresAtMs - nowMs > OPS_SESSION_MAX_AGE_SECONDS * 1000) return { ok: false, reason: "expired" };

  return { ok: true, expiresAt: new Date(expiresAtMs) };
}

/**
 * The session signing key: scrypt of the passphrase, never the passphrase
 * itself. ADR-0018: the signed message (the expiry and the version tag) is
 * public in the cookie and HMAC-SHA256 is fast, so a raw-passphrase key would
 * make one stolen cookie an offline guessing oracle against the passphrase.
 * scrypt makes each guess cost about 16 MB and tens of milliseconds.
 *
 * Deterministic on purpose (fixed salt, fixed cost), because the design has
 * one secret and no table: the same passphrase must derive the same key on
 * every instance, and a changed passphrase must derive a different one, which
 * keeps rotation as total revocation. The salt is a purpose label, not a
 * secret, so this key can never equal a key derived from the same passphrase
 * for anything else.
 */
export const OPS_SESSION_KEY_SALT = "northlight-ops-session-v2";
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const SESSION_KEY_BYTES = 32;

/** Derived once per process per configured passphrase and kept here. One
 * slot: a rotated `OPS_TOKEN` simply replaces it. */
let cachedKey: { source: string; key: Buffer } | null = null;

function sessionKey(passphrase: string): Buffer {
  if (cachedKey !== null && cachedKey.source === passphrase) return cachedKey.key;
  const key = scryptSync(passphrase, OPS_SESSION_KEY_SALT, SESSION_KEY_BYTES, SCRYPT_PARAMS);
  cachedKey = { source: passphrase, key };
  return key;
}

/** The version tag in the signed message. v1 (raw-passphrase key) cookies
 * fail verification under v2 and the operator simply signs in again. */
const SESSION_MESSAGE_VERSION = "v2";

/** Domain separated so this HMAC can never be confused with another use of
 * the same key. The version lets a future format fail every old cookie. */
function sign(key: Buffer, expiresAtMs: number): string {
  return createHmac("sha256", key)
    .update(`nl-ops-session/${SESSION_MESSAGE_VERSION}/${expiresAtMs}`)
    .digest("base64url");
}

/**
 * Constant-time string equality. Both sides are hashed first so the buffers
 * handed to `timingSafeEqual` are always 32 bytes: it throws on unequal
 * lengths, and an early length check would leak the configured length.
 */
export function digestEquals(a: string, b: string): boolean {
  const da = createHash("sha256").update(a, "utf8").digest();
  const db = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(da, db);
}
