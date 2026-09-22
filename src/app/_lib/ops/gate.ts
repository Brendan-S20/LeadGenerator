/**
 * The operator gate for the back house at `/ops`. Phase 1, and honest about it.
 *
 * One static token in the environment (`OPS_TOKEN`), compared server side on
 * every request under `/control/ops`. There are no operator accounts, no roles
 * and no audit of who looked: this is Brendan and nobody else, and pretending
 * otherwise would be inventing machinery nothing yet needs. Phase 2 replaces it
 * with a role check against a Supabase session, which is what
 * `docs/02-architecture.md` section 8 means by "the operator console is a route
 * group behind a role check". Until then the whole of the gate is this file.
 *
 * Three properties it does have, and a replacement must keep:
 *
 *   1. It fails closed. No `OPS_TOKEN`, or one shorter than
 *      `OPS_TOKEN_MIN_LENGTH`, means every `/ops` request is refused, the same
 *      posture `previewSecret` takes for `PREVIEW_SHARE_SECRET`. A
 *      misconfigured deployment exposes nothing.
 *   2. Refusal is a 404, never a 401. ADR-0008's posture for preview hosting,
 *      for the same reason: a 401 confirms that an operator console exists at
 *      this path and invites a guess at the token. The caller of
 *      `checkOperatorToken` is responsible for turning every failure reason
 *      into the same indistinguishable response, so nothing here should ever
 *      reach a visitor's screen.
 *   3. The comparison does not exit early on the first differing character.
 *
 * What it does not do: bind a session to a person, expire, or revoke one
 * browser. Rotating `OPS_TOKEN` logs out every operator at once, which is the
 * only revocation available, and it is the same trade `preview-token.ts`
 * documents.
 *
 * This module is framework free on purpose so it unit tests with a plain
 * object for the environment; the `cookies()` read lives in
 * `require-operator.ts`, the same split `accounts/session.ts` has from
 * `accounts/current-session.ts`.
 */

/** Carries the token on the first visit, at `/ops/enter?t=...`. */
export const OPS_QUERY_PARAM = "t";

/** Carries it on every visit after that. HttpOnly, set by `/ops/enter`. */
export const OPS_COOKIE = "nl_ops";

/** Life of the operator cookie. Short by intent: this is a static shared
 * secret, so the cookie is the only thing that ages out at all. */
export const OPS_COOKIE_MAX_AGE_SECONDS = 12 * 60 * 60;

/**
 * Below this length a token is treated as absent. A short `OPS_TOKEN` is a
 * placeholder someone typed to silence a config warning, not a secret, and the
 * console it would open lists every prospect and every subscription.
 */
export const OPS_TOKEN_MIN_LENGTH = 24;

/** Just the shape this module needs, so a test can pass a one key object. */
export type OpsEnv = Record<string, string | undefined>;

/** Reads the configured token. Returns null rather than throwing, so every
 * caller fails closed by construction. */
export function operatorToken(env: OpsEnv = process.env): string | null {
  const raw = env.OPS_TOKEN;
  if (typeof raw !== "string") return null;
  const token = raw.trim();
  if (token.length < OPS_TOKEN_MIN_LENGTH) return null;
  return token;
}

export type OpsVerdict =
  | { ok: true }
  | { ok: false; reason: "not_configured" | "missing" | "mismatch" };

/**
 * The whole decision. `presented` is whatever arrived from a cookie or a query
 * string, untrusted and possibly absent.
 *
 * The reason is for a server log, never for the response: see property 2 above.
 */
export function checkOperatorToken(
  presented: string | null | undefined,
  env: OpsEnv = process.env,
): OpsVerdict {
  const configured = operatorToken(env);
  if (configured === null) return { ok: false, reason: "not_configured" };
  if (typeof presented !== "string" || presented.length === 0) return { ok: false, reason: "missing" };
  if (!constantTimeEquals(configured, presented)) return { ok: false, reason: "mismatch" };
  return { ok: true };
}

/**
 * Compares two strings without an early exit on the first difference. Length
 * is not hidden (comparing different lengths returns immediately), which is
 * the same bound `constantTimeEquals` in `preview-token.ts` accepts: the
 * length of a secret is not the secret.
 */
export function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
