/**
 * Typed errors for the outbound email provider. ADR-0005.
 *
 * A suppressed recipient is NOT an error. It is the typed refusal
 * `{ sent: false, reason: "suppressed" }` returned by `send()`, so a caller
 * can never mistake a lawful refusal for an infrastructure failure and retry
 * its way around it. Everything here is a genuine failure: nothing was sent.
 *
 * A message here never carries the recipient address, the unsubscribe URL
 * (which embeds the address and a token), or the rendered body.
 */

export type OutboundErrorKind =
  /** A required dependency or setting is missing: the suppression gate, OUTBOUND_POSTAL_ADDRESS, the unsubscribe token function. */
  | "not_configured"
  /** The caller passed something unusable: a recipient with no `@`, a bad preview URL, a sender that is not us, a recipient source outside the closed enum. */
  | "invalid_request"
  /** A template value outside the closed union, caught at the runtime boundary. */
  | "unknown_template"
  /** The message was not produced by `composeOutbound` (an object literal, a cast, a spread copy, a deserialized queue row). */
  | "not_composed"
  /** A live transport was handed a template whose copy is still placeholder pending growth review. */
  | "copy_not_approved"
  /** The suppression gate threw, timed out, or answered with something other than a boolean. Fails closed: nothing is sent. */
  | "suppression_unavailable"
  /** Writing the dev outbound outbox file failed. */
  | "outbox_write_failed"
  /** 401 or 403 from a real sender. No real sender exists yet. */
  | "unauthorized"
  /** 429 from a real sender, after retry with jitter. */
  | "rate_limited"
  /** 5xx from a real sender, after retry with jitter. */
  | "upstream"
  /** Our own delivery deadline elapsed. A gate deadline is `suppression_unavailable`, with this as its cause. */
  | "timeout"
  /** The request never completed: DNS, TLS, socket. */
  | "transport";

export interface OutboundErrorOptions {
  status?: number;
  attempts?: number;
  cause?: unknown;
}

export class OutboundError extends Error {
  readonly name = "OutboundError";
  readonly kind: OutboundErrorKind;
  readonly status: number | null;
  readonly attempts: number;

  constructor(kind: OutboundErrorKind, message: string, options: OutboundErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.kind = kind;
    this.status = options.status ?? null;
    this.attempts = options.attempts ?? 1;
  }
}

export function isOutboundError(value: unknown): value is OutboundError {
  return value instanceof OutboundError;
}

const RETRYABLE: ReadonlySet<OutboundErrorKind> = new Set<OutboundErrorKind>([
  "rate_limited",
  "upstream",
  "timeout",
  "transport",
]);

/**
 * Whether a later attempt could succeed. `suppression_unavailable` is
 * deliberately not retryable here: a caller that loops on a failing gate is
 * one bug away from a loop that skips it.
 */
export function isRetryable(error: OutboundError): boolean {
  return RETRYABLE.has(error.kind);
}
