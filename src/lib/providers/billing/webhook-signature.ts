/**
 * Stripe webhook signature verification, by hand over `node:crypto` (no
 * Stripe SDK, ADR-0005). The scheme, read against
 * docs.stripe.com/webhooks#verify-manually on 2026-10-16:
 *
 *   Stripe-Signature: t=<unix seconds>,v1=<hex>[,v1=<hex>...][,v0=<hex>]
 *
 * `v1` is HMAC-SHA256, keyed by the endpoint's signing secret (`whsec_...`,
 * the whole string), over `${t}.${rawBody}`, where the body is the exact
 * bytes Stripe sent. More than one `v1` appears while a secret is being
 * rolled; any one matching is enough. `v0` and any other scheme are ignored.
 * Every candidate is compared in constant time.
 *
 * Fail closed. A missing or empty secret, a missing header, a header that is
 * not that shape, no `v1`, a timestamp more than the tolerance (300 seconds,
 * Stripe's own default) away from now in either direction, or no matching
 * signature: each is a refusal by name, and the caller answers 400 with no
 * detail. The secret and the body are never part of a refusal.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export const STRIPE_WEBHOOK_SECRET_ENV = "STRIPE_WEBHOOK_SECRET";

/** Seconds a signed delivery stays acceptable. Outside it, a captured request replayed later is refused. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

/** A header longer than this is refused unread. Stripe's carries one timestamp and a few signatures. */
const MAX_HEADER_LENGTH = 4096;
const TIMESTAMP = /^[0-9]{1,12}$/;
const HEX_SHA256 = /^[0-9a-f]{64}$/;

export type WebhookSignatureProblem =
  /** STRIPE_WEBHOOK_SECRET unset, empty, or not a `whsec_` value. */
  | "no_secret"
  /** No Stripe-Signature header. */
  | "no_header"
  /** A header that is not `key=value` pairs with exactly one numeric `t`. */
  | "malformed_header"
  /** No well-formed `v1` signature in the header. */
  | "no_v1"
  /** The signed timestamp is more than the tolerance from now. */
  | "outside_tolerance"
  /** No `v1` matches the body under the secret. */
  | "mismatch";

export type WebhookSignatureResult =
  | { readonly ok: true; readonly timestamp: number }
  | { readonly ok: false; readonly problem: WebhookSignatureProblem };

export interface VerifyStripeSignatureArgs {
  /** The exact bytes Stripe sent. A string is taken as their UTF-8 text; the route passes the bytes. */
  readonly rawBody: string | Uint8Array;
  readonly header: string | null | undefined;
  readonly secret: string | null | undefined;
  readonly now: Date;
  /** Defaults to `WEBHOOK_TOLERANCE_SECONDS`. */
  readonly toleranceSeconds?: number;
}

function expectedSignature(secret: string, timestamp: string, rawBody: string | Uint8Array): Buffer {
  const hmac = createHmac("sha256", secret).update(`${timestamp}.`, "utf8");
  if (typeof rawBody === "string") hmac.update(rawBody, "utf8");
  else hmac.update(rawBody);
  return hmac.digest();
}

export function verifyStripeSignature(args: VerifyStripeSignatureArgs): WebhookSignatureResult {
  const secret = args.secret?.trim() ?? "";
  if (!secret.startsWith("whsec_") || secret.length <= "whsec_".length) return { ok: false, problem: "no_secret" };
  const header = args.header?.trim() ?? "";
  if (header === "") return { ok: false, problem: "no_header" };
  if (header.length > MAX_HEADER_LENGTH) return { ok: false, problem: "malformed_header" };

  const timestamps: string[] = [];
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const at = part.indexOf("=");
    if (at <= 0) return { ok: false, problem: "malformed_header" };
    const key = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (key === "t") timestamps.push(value);
    else if (key === "v1" && HEX_SHA256.test(value)) v1.push(value);
  }
  if (timestamps.length !== 1 || !TIMESTAMP.test(timestamps[0]!)) return { ok: false, problem: "malformed_header" };
  if (v1.length === 0) return { ok: false, problem: "no_v1" };

  const timestamp = Number(timestamps[0]);
  const tolerance = args.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  const nowSeconds = Math.floor(args.now.getTime() / 1000);
  if (Math.abs(nowSeconds - timestamp) > tolerance) return { ok: false, problem: "outside_tolerance" };

  const expected = expectedSignature(secret, timestamps[0]!, args.rawBody);
  let matched = false;
  for (const candidate of v1) {
    // Every candidate is compared, so the time taken does not say which one matched.
    if (timingSafeEqual(Buffer.from(candidate, "hex"), expected)) matched = true;
  }
  return matched ? { ok: true, timestamp } : { ok: false, problem: "mismatch" };
}

/**
 * The header Stripe would send for `rawBody` at `timestamp`. For tests and
 * the local runbook only: production never signs anything.
 */
export function stripeSignatureHeader(rawBody: string | Uint8Array, secret: string, timestamp: number): string {
  return `t=${timestamp},v1=${expectedSignature(secret, String(timestamp), rawBody).toString("hex")}`;
}
