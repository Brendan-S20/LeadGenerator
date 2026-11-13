/**
 * The Resend transactional email adapter: Resend's HTTP API,
 * `POST https://api.resend.com/emails`, over `fetch`. ADR-0005, INV-8, INV-2.
 * Issue #83 (Brendan, 2026-11-11: "move CR emails to Resend using the existing
 * HoundStack Resend team").
 *
 * It implements the same `TransactionalEmail` interface as `./smtp` and the
 * fake, runs the same send gate (`sendProblemOf`), and builds the same wire
 * mail (`transactionalMailOf`): the From `CustomerReady <hello@...>`, the
 * Reply-To, the text part with the company footer, the branded HTML and the
 * quarterly call's calendar file. It sends the closed template union in
 * `./templates` and nothing else. It never carries cold outreach: outbound
 * prospecting and review requests are `OutboundEmailProvider`
 * (`../outbound/`), on a different provider and a different sending domain,
 * and the INV-8 separation test proves this tree never imports that one.
 *
 * WHY THE HTTP API AND NOT RESEND'S SMTP RELAY. Product requires open and
 * click tracking off, so a sign-in or preview link reaches the reader exactly
 * as minted. Resend exposes tracking only per domain, never per message, and
 * not over SMTP. This adapter therefore sends no tracking field and asks for no
 * tracking subdomain, and its tests assert the JSON body carries each token URL
 * byte for byte. Keeping the domain's own open and click tracking off is a
 * dashboard setting, outside this code; the go-live doc says so.
 *
 * It stays INERT until selected. `transactionalEmailFromEnv` (`./select`)
 * builds it only when `TRANSACTIONAL_EMAIL_PROVIDER=resend` AND
 * `RESEND_API_KEY` is set and well formed. The key alone selects nothing:
 * the name already exists in Production, and its presence must not move live
 * mail. A selected-but-unusable config returns no sender, never the fake.
 *
 * Every send: an explicit per-attempt deadline, retry with full jitter on a
 * transient failure (429, 5xx, a timeout, a network fault), one
 * `Idempotency-Key` per message held across its retries so a retry after a
 * lost response cannot deliver twice, and structured logging that carries
 * the template, the outcome and the recipient's domain, never the address,
 * never the body, never the key. The key goes in the Authorization header to
 * `api.resend.com` only and is never logged, never put in an error, never
 * echoed.
 */

import type { TransactionalEmail } from "../types";
import { EmailError, type EmailErrorKind } from "./errors";
import { defaultEmailLogger, domainOf, type EmailLogger } from "./log";
import { SMTP_FROM_ENV, transactionalMailOf, type SmtpMail } from "./smtp";
import { SUPPORT_INBOX } from "./support-inbox";
import { TRANSACTIONAL_FROM_ADDRESS, WATCHED_REPLY_TO_ENV, type EmailMessage } from "./templates";
import { sendProblemOf } from "./validate";

export const RESEND_API_KEY_ENV = "RESEND_API_KEY";
export const RESEND_API_URL = "https://api.resend.com/emails";

/** Resend keys start `re_`. A value that does not look like one is a misconfiguration, never a send. */
const RESEND_KEY_SHAPE = /^re_[A-Za-z0-9_-]{8,}$/;

export interface ResendConfig {
  /** Held in the adapter closure only; never logged, never in an error. */
  readonly apiKey: string;
  /** Always `TRANSACTIONAL_FROM_ADDRESS` (hello@customerready.app). Pinned in code; no env chooses it. */
  readonly from: typeof TRANSACTIONAL_FROM_ADDRESS;
}

/**
 * The result of reading the Resend configuration:
 *   absent    `RESEND_API_KEY` is unset or blank.
 *   invalid   the key is not shaped like a Resend key; or `NORTHLIGHT_SMTP_FROM`
 *             is set to anything but hello@customerready.app; or
 *             `NORTHLIGHT_REPLY_TO` is set to anything but the support inbox.
 *             Those two are left set for the SMTP rollback, and stored as
 *             sensitive values nobody can read back, so the Resend path
 *             refuses a value that disagrees with the pinned one instead of
 *             trusting it (CR Product's gate on PR #204). Nothing sends.
 *   complete  usable. From is always `TRANSACTIONAL_FROM_ADDRESS`, and every
 *             support Reply-To is `SUPPORT_INBOX`, both pinned in code.
 * Pure and throw-free, like `readSmtpConfig`.
 */
export type ResendConfigResult =
  | { readonly status: "absent" }
  | { readonly status: "invalid"; readonly reason: string }
  | { readonly status: "complete"; readonly config: ResendConfig };

export type EmailEnv = Readonly<Record<string, string | undefined>>;

export function readResendConfig(env: EmailEnv = process.env): ResendConfigResult {
  const apiKey = env[RESEND_API_KEY_ENV]?.trim() ?? "";
  if (apiKey === "") return { status: "absent" };
  if (!RESEND_KEY_SHAPE.test(apiKey)) return { status: "invalid", reason: `${RESEND_API_KEY_ENV} is not shaped like a Resend API key` };
  const from = env[SMTP_FROM_ENV]?.trim().toLowerCase() ?? "";
  if (from !== "" && from !== TRANSACTIONAL_FROM_ADDRESS) {
    return { status: "invalid", reason: `${SMTP_FROM_ENV} is set to something other than the pinned From, ${TRANSACTIONAL_FROM_ADDRESS}` };
  }
  const replyTo = env[WATCHED_REPLY_TO_ENV]?.trim().toLowerCase() ?? "";
  if (replyTo !== "" && replyTo !== SUPPORT_INBOX) {
    return { status: "invalid", reason: `${WATCHED_REPLY_TO_ENV} is set to something other than the pinned Reply-To, ${SUPPORT_INBOX}` };
  }
  return { status: "complete", config: { apiKey, from: TRANSACTIONAL_FROM_ADDRESS } };
}

/**
 * The JSON body of `POST /emails`. Exactly these keys and no others: in
 * particular no tracking field and no custom headers, so nothing here can ask
 * Resend to rewrite a link or add an open pixel.
 */
export interface ResendEmailBody {
  readonly from: string;
  readonly to: readonly [string];
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly reply_to?: string;
  readonly attachments?: ReadonlyArray<{ readonly filename: string; readonly content: string; readonly content_type: string }>;
}

/** The From header value: the display name and the plain address. The name is ours and has no character that needs quoting. */
export function resendFromHeader(from: SmtpMail["from"]): string {
  return `${from.name} <${from.address}>`;
}

/** Maps the shared wire mail to Resend's body. Attachments go base64, as the API takes them. */
export function resendBodyOf(mail: SmtpMail): ResendEmailBody {
  return {
    from: resendFromHeader(mail.from),
    to: [mail.to],
    subject: mail.subject,
    text: mail.text,
    ...(mail.html ? { html: mail.html } : {}),
    ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
    ...(mail.attachments
      ? {
          attachments: mail.attachments.map((a) => ({
            filename: a.filename,
            content: Buffer.from(a.content, "utf8").toString("base64"),
            content_type: a.contentType,
          })),
        }
      : {}),
  };
}

/** The structural part of `fetch` the adapter uses, so a test can pass a recorder. */
export type ResendFetch = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ readonly status: number; readonly ok: boolean }>;

export interface ResendEmailOptions {
  readonly config: ResendConfig;
  readonly logger?: EmailLogger;
  /** Test seam. Production leaves it unset and uses the global `fetch`. Tests always pass one; no test reaches the network. */
  readonly fetch?: ResendFetch;
  /** Per-attempt deadline. Defaults to 20 s. */
  readonly timeoutMs?: number;
  /** Total attempts per send, 1 to 5. Defaults to 3. */
  readonly maxAttempts?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Returns [0, 1). Injected so jitter is deterministic in tests. */
  readonly random?: () => number;
  /** Injected so a test can pin the idempotency key. */
  readonly idempotencyKey?: () => string;
  /** Where `OPS_ALERT_TO` and the reply-to inbox are read, at send time. Defaults to `process.env`. */
  readonly env?: EmailEnv;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const MAX_ATTEMPTS_CEILING = 5;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 4_000;

/** An HTTP status from the API, as our error kind, and whether another attempt is worth it. */
export function classifyResendStatus(status: number): { kind: EmailErrorKind; retryable: boolean } {
  if (status === 401 || status === 403) return { kind: "unauthorized", retryable: false };
  if (status === 429) return { kind: "rate_limited", retryable: true };
  if (status >= 500) return { kind: "upstream", retryable: true };
  // 400, 404, 405, 409 (an idempotency key reused with a different body), 422.
  return { kind: "invalid_request", retryable: false };
}

/** A thrown value from `fetch` or our deadline, as our error kind. */
export function classifyResendThrow(raw: unknown): { kind: EmailErrorKind; retryable: boolean } {
  if (raw instanceof EmailError) return { kind: raw.kind, retryable: raw.kind === "timeout" || raw.kind === "transport" || raw.kind === "rate_limited" || raw.kind === "upstream" };
  const name = typeof (raw as { name?: unknown } | null)?.name === "string" ? (raw as { name: string }).name : "";
  if (name === "TimeoutError" || name === "AbortError") return { kind: "timeout", retryable: true };
  // A TypeError from fetch: DNS, TLS, a reset socket.
  return { kind: "transport", retryable: true };
}

function messageForKind(kind: EmailErrorKind, status: number | null): string {
  switch (kind) {
    case "unauthorized":
      return `Resend refused the request (${status ?? "no status"}). Check ${RESEND_API_KEY_ENV} and the sending domain; the key is never shown.`;
    case "rate_limited":
      return "Resend rate limited the send.";
    case "timeout":
      return "The Resend send exceeded its deadline.";
    case "upstream":
      return `Resend returned a server error (${status ?? "no status"}).`;
    case "invalid_request":
      return `Resend rejected the message (${status ?? "no status"}).`;
    default:
      return "The Resend send could not complete its request.";
  }
}

/** Why this wire mail breaks the pinned From or Reply-To, or null. Never quotes a value. */
export function pinnedHeaderProblemOf(message: EmailMessage, mail: SmtpMail): string | null {
  if (mail.from.address.toLowerCase() !== TRANSACTIONAL_FROM_ADDRESS) return `The ${message.template} email must go from ${TRANSACTIONAL_FROM_ADDRESS}.`;
  // lead_received replies to the requester and shop_order_paid (issue #177) to the buyer; every other template replies to support@.
  if (mail.replyTo !== undefined && message.template !== "lead_received" && message.template !== "shop_order_paid" && mail.replyTo.toLowerCase() !== SUPPORT_INBOX) {
    return `The ${message.template} email must reply to ${SUPPORT_INBOX}.`;
  }
  return null;
}

export function resendTransactionalEmailProvider(options: ResendEmailOptions): TransactionalEmail {
  const { config } = options;
  const log = options.logger ?? defaultEmailLogger;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = Math.min(MAX_ATTEMPTS_CEILING, Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const nextKey = options.idempotencyKey ?? (() => globalThis.crypto.randomUUID());
  const doFetch: ResendFetch = options.fetch ?? ((url, init) => fetch(url, init));

  async function attemptOnce(body: string, idempotencyKey: string): Promise<number> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new EmailError("timeout", messageForKind("timeout", null)));
      }, timeoutMs);
    });
    try {
      const response = await Promise.race([
        doFetch(RESEND_API_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": idempotencyKey,
          },
          body,
          signal: controller.signal,
        }),
        deadline,
      ]);
      return response.status;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    kind: "transactional",

    async send(message: EmailMessage): Promise<void> {
      const toDomain = domainOf(message.to.trim());

      // The same gate the fake and SMTP run (`./validate`).
      const problem = sendProblemOf(message, options.env ?? process.env);
      if (problem) {
        log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "failed", errorKind: problem.kind });
        throw new EmailError(problem.kind, problem.message);
      }

      // Pinned headers, checked on the wire mail itself: From is hello@, and a
      // Reply-To is the support inbox, except a quote request's, which is the
      // requester's own address (LF3, already held to exactly that above).
      const mail = transactionalMailOf(message, TRANSACTIONAL_FROM_ADDRESS);
      const pinProblem = pinnedHeaderProblemOf(message, mail);
      if (pinProblem) {
        log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "failed", errorKind: "invalid_request" });
        throw new EmailError("invalid_request", pinProblem);
      }
      const body = JSON.stringify(resendBodyOf(mail));
      const idempotencyKey = nextKey();

      for (let attempt = 1; ; attempt += 1) {
        let kind: EmailErrorKind;
        let retryable: boolean;
        let status: number | null = null;
        let cause: unknown;
        try {
          status = await attemptOnce(body, idempotencyKey);
          if (status >= 200 && status < 300) {
            log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "sent" });
            return;
          }
          ({ kind, retryable } = classifyResendStatus(status));
        } catch (raw) {
          ({ kind, retryable } = classifyResendThrow(raw));
          cause = raw;
        }
        const willRetry = retryable && attempt < maxAttempts;
        log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "failed", errorKind: kind });
        if (!willRetry) {
          throw new EmailError(kind, messageForKind(kind, status), {
            attempts: attempt,
            ...(status !== null ? { status } : {}),
            ...(cause !== undefined ? { cause } : {}),
          });
        }
        const delay = Math.round(random() * Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS));
        await sleep(delay);
      }
    },
  };
}
