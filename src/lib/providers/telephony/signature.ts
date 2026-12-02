import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Twilio webhook signature verification, by hand over `node:crypto` (no
 * Twilio SDK, ADR-0005). The scheme, from Twilio's "Webhooks security" page:
 *
 *   X-Twilio-Signature: base64( HMAC-SHA1( authToken, url + params ) )
 *
 * where `url` is the full URL Twilio requested, query string included, and
 * `params` is every POST field sorted by name, each name followed directly by
 * its value, all joined with nothing between. The token is the auth token of
 * the account that owns the number (a subaccount signs with its own token;
 * see `webhookAuthToken`).
 *
 * Fail closed: no token, no header, a header that is not base64 of 20 bytes,
 * or no match is each a refusal by name, and the route answers 403 with no
 * detail. Neither the token nor a parameter value is ever part of a refusal.
 */

export const TWILIO_SIGNATURE_HEADER = "x-twilio-signature";

export type TwilioSignatureProblem = "no_token" | "no_header" | "malformed_header" | "mismatch";

export type TwilioSignatureResult = { readonly ok: true } | { readonly ok: false; readonly problem: TwilioSignatureProblem };

const BASE64_SHA1 = /^[A-Za-z0-9+/]{27}=$/;

/** The string Twilio signs: the URL, then each field name and value in name order. */
export function signedPayload(url: string, params: ReadonlyArray<readonly [string, string]>): string {
  const sorted = [...params].sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  return url + sorted.map(([k, v]) => k + v).join("");
}

/** What a request signed with `token` carries. Tests sign their mock deliveries with this. */
export function twilioSignature(token: string, url: string, params: ReadonlyArray<readonly [string, string]>): string {
  return createHmac("sha1", token).update(signedPayload(url, params), "utf8").digest("base64");
}

export function verifyTwilioSignature(args: {
  readonly url: string;
  readonly params: ReadonlyArray<readonly [string, string]>;
  readonly header: string | null | undefined;
  readonly token: string | null | undefined;
}): TwilioSignatureResult {
  if (typeof args.token !== "string" || args.token.length < 16) return { ok: false, problem: "no_token" };
  if (typeof args.header !== "string" || args.header.length === 0) return { ok: false, problem: "no_header" };
  if (!BASE64_SHA1.test(args.header)) return { ok: false, problem: "malformed_header" };
  const expected = Buffer.from(twilioSignature(args.token, args.url, args.params), "base64");
  const given = Buffer.from(args.header, "base64");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, problem: "mismatch" };
  return { ok: true };
}

/**
 * The auth token that signs a delivery for `accountSid`. The main account:
 * TWILIO_AUTH_TOKEN, when the delivery's AccountSid is TWILIO_ACCOUNT_SID.
 *
 * Issue #12: a client's number lives in its own subaccount, and Twilio signs
 * that subaccount's deliveries with the subaccount's own token. No such token
 * is stored anywhere: `subaccountToken` looks one up (in production,
 * `twilioSubaccountTokens`, which asks Twilio with the main credentials and
 * keeps it in memory only). Absent, or answering null, any other account's
 * delivery has no token and is refused: fail closed. The synchronous form
 * is kept for lookups that are synchronous; the routes use
 * `resolveWebhookAuthToken`.
 */
export function webhookAuthToken(
  accountSid: string | null,
  env: Readonly<Record<string, string | undefined>> = process.env,
  subaccountToken?: (accountSid: string) => string | null,
): string | null {
  const main = env.TWILIO_ACCOUNT_SID;
  const token = env.TWILIO_AUTH_TOKEN;
  if (!accountSid) return null;
  if (main && token && accountSid === main) return token;
  if (!subaccountToken || !/^AC[0-9a-f]{32}$/.test(accountSid)) return null;
  const sub = subaccountToken(accountSid);
  return typeof sub === "string" && sub.length >= 16 ? sub : null;
}

export type SubaccountTokenLookup = (accountSid: string) => string | null | Promise<string | null>;

/**
 * `webhookAuthToken` for a lookup that may be async (the production one asks
 * Twilio). A lookup that throws counts as no token: the delivery is refused.
 */
export async function resolveWebhookAuthToken(
  accountSid: string | null,
  env: Readonly<Record<string, string | undefined>> = process.env,
  subaccountToken?: SubaccountTokenLookup,
): Promise<string | null> {
  const direct = webhookAuthToken(accountSid, env);
  if (direct !== null || !accountSid || !subaccountToken) return direct;
  if (!/^AC[0-9a-f]{32}$/.test(accountSid)) return null;
  let sub: string | null;
  try {
    sub = await subaccountToken(accountSid);
  } catch {
    return null;
  }
  return typeof sub === "string" && sub.length >= 16 ? sub : null;
}
