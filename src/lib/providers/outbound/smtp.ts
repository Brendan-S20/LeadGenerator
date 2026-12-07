/**
 * The live outbound transport: SMTP over nodemailer, for review requests and
 * reminders (issue #475, ADR-0042). A transport behind
 * `createOutboundEmailProvider`, so the suppression check, the sample refusal
 * and the approved-copy rule are the shared send path's and not repeated here.
 *
 * It names no vendor, because none is chosen. It refuses the two this product
 * already mails through: Resend (docs/03 INV-8, RS5: outbound is never Resend)
 * and Google (Workspace's terms forbid bulk mail), and any host, user or
 * password the transactional sender holds (RS6). INV-8 also keeps this file
 * from importing `../email`, so the SMTP client setup is its own.
 *
 * Inert unless `REVIEW_REQUEST_EMAIL_PROVIDER` is `smtp` and all four
 * `REVIEW_REQUEST_SMTP_*` values are set. One attempt per send, never a
 * retry: SMTP has no idempotency key, so a retry after a lost reply could
 * deliver twice. The runner records a failure and does not send again.
 *
 * No error here carries the server's reply or a cause: either can quote the
 * recipient address or the credentials.
 */

import { OutboundError, type OutboundErrorKind } from "./errors";
import type { OutboundLogger } from "./log";
import { createOutboundEmailProvider } from "./send";
import type { OutboundEmailProvider, OutboundTransport, SuppressionGate } from "./types";

export const REVIEW_PROVIDER_ENV = "REVIEW_REQUEST_EMAIL_PROVIDER";
export const REVIEW_SMTP_HOST_ENV = "REVIEW_REQUEST_SMTP_HOST";
export const REVIEW_SMTP_PORT_ENV = "REVIEW_REQUEST_SMTP_PORT";
export const REVIEW_SMTP_USER_ENV = "REVIEW_REQUEST_SMTP_USER";
export const REVIEW_SMTP_PASS_ENV = "REVIEW_REQUEST_SMTP_PASS";

/** Shorter than the send path's own 15s delivery deadline, so the socket gives up first. */
const SOCKET_TIMEOUT_MS = 10_000;

const REFUSED_HOSTS = ["resend.com", "gmail.com", "google.com", "googlemail.com"] as const;

type Env = Readonly<Record<string, string | undefined>>;

export interface ReviewSmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly pass: string;
}

export type ReviewSmtpConfigResult =
  | { readonly status: "absent" }
  | { readonly status: "invalid"; readonly reason: string }
  | { readonly status: "complete"; readonly config: ReviewSmtpConfig };

/** Pure and throw-free. A reason names a setting, never a value. */
export function readReviewSmtpConfig(env: Env): ReviewSmtpConfigResult {
  const read = (name: string) => env[name]?.trim() ?? "";
  const provider = read(REVIEW_PROVIDER_ENV);
  if (provider === "") return { status: "absent" };
  const invalid = (reason: string): ReviewSmtpConfigResult => ({ status: "invalid", reason });
  if (provider !== "smtp") return invalid(`${REVIEW_PROVIDER_ENV} must be smtp`);

  const host = read(REVIEW_SMTP_HOST_ENV).toLowerCase().replace(/\.+$/, "");
  const port = Number(read(REVIEW_SMTP_PORT_ENV));
  const user = read(REVIEW_SMTP_USER_ENV);
  const pass = read(REVIEW_SMTP_PASS_ENV);
  if (!host || !user || !pass) return invalid(`${REVIEW_SMTP_HOST_ENV}, ${REVIEW_SMTP_USER_ENV} and ${REVIEW_SMTP_PASS_ENV} are all required`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return invalid(`${REVIEW_SMTP_PORT_ENV} is not a port number`);
  if (REFUSED_HOSTS.some((refused) => host === refused || host.endsWith(`.${refused}`))) {
    return invalid(`${REVIEW_SMTP_HOST_ENV} is a sender review requests may not use (INV-8)`);
  }
  const shared =
    host === read("NORTHLIGHT_SMTP_HOST").toLowerCase() ||
    user.toLowerCase() === read("NORTHLIGHT_SMTP_USER").toLowerCase() ||
    pass === read("NORTHLIGHT_SMTP_PASS") ||
    pass === read("RESEND_API_KEY");
  if (shared) return invalid("review request SMTP shares a host or credential with the transactional sender (INV-8)");
  return { status: "complete", config: { host, port, user, pass } };
}

/** The mail one send hands nodemailer. */
export interface ReviewSmtpMail {
  readonly from: { readonly name: string; readonly address: string };
  readonly to: string;
  readonly replyTo: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly headers: Record<string, string>;
  readonly disableFileAccess: true;
  readonly disableUrlAccess: true;
}

/** nodemailer's `Transporter` satisfies it; a test passes a recorder so no socket opens. */
export interface ReviewSmtpClient {
  sendMail(mail: ReviewSmtpMail): Promise<unknown>;
}

export interface ReviewSmtpSeam {
  readonly client?: ReviewSmtpClient;
  readonly logger?: OutboundLogger;
}

async function nodemailerClient(config: ReviewSmtpConfig): Promise<ReviewSmtpClient> {
  const { createTransport } = await import("nodemailer");
  const secure = config.port === 465;
  return createTransport({
    host: config.host,
    port: config.port,
    secure,
    // STARTTLS is not optional: never hand a password or a customer's address over in the clear.
    requireTLS: !secure,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: SOCKET_TIMEOUT_MS,
    greetingTimeout: SOCKET_TIMEOUT_MS,
    socketTimeout: SOCKET_TIMEOUT_MS,
  }) as unknown as ReviewSmtpClient;
}

function failureKind(raw: unknown): OutboundErrorKind {
  const { code, responseCode } = (raw ?? {}) as { code?: unknown; responseCode?: unknown };
  if (code === "EAUTH" || responseCode === 530 || responseCode === 535) return "unauthorized";
  if (code === "ETIMEDOUT") return "timeout";
  if (typeof responseCode === "number") return "upstream";
  return "transport";
}

export function smtpOutboundEmailProvider(config: ReviewSmtpConfig, gate: SuppressionGate, seam: ReviewSmtpSeam = {}): OutboundEmailProvider {
  const transport: OutboundTransport = {
    name: "smtp",
    live: true,
    async deliver(message) {
      let info: unknown;
      try {
        const client = seam.client ?? (await nodemailerClient(config));
        info = await client.sendMail({
          from: { name: message.sender.fromName, address: message.sender.fromAddress },
          to: message.to,
          replyTo: message.sender.replyTo,
          subject: message.subject,
          text: message.text,
          html: message.html,
          headers: { ...message.headers },
          disableFileAccess: true,
          disableUrlAccess: true,
        });
      } catch (raw) {
        throw new OutboundError(failureKind(raw), "the SMTP server did not accept the message");
      }
      const { messageId, rejected } = (info ?? {}) as { messageId?: unknown; rejected?: unknown };
      if (Array.isArray(rejected) && rejected.length > 0) throw new OutboundError("upstream", "the SMTP server refused the recipient");
      return { messageId: typeof messageId === "string" ? messageId : "unknown" };
    },
  };
  return createOutboundEmailProvider({ gate, transport, ...(seam.logger ? { logger: seam.logger } : {}) });
}
