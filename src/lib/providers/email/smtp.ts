/**
 * The live transactional email adapter: SMTP, over nodemailer. ADR-0005,
 * INV-8, INV-2.
 *
 * This is the drop-in sender for when Brendan has a Google Workspace account on
 * the product domain (app-password SMTP: host `smtp.gmail.com`, port 465
 * implicit TLS or 587 STARTTLS, the mailbox user, a 16-character app password).
 * It implements the same `TransactionalEmail` interface the fake and the outbox
 * implement, and it sends transactional mail ONLY. There is no cold-outreach
 * path here and there never will be: `sendProblemOf` (`./validate`) admits only
 * the closed template union in `./templates`, outbound prospecting is a
 * different type (`OutboundEmailProvider`, `../outbound/`) on a different
 * provider and a different sending domain, and the INV-8 separation test proves
 * this tree never imports that one.
 *
 * Issue #83 (Brendan, 2026-11-11): the Resend HTTP API adapter (`./resend`)
 * is the planned sender, selected only by `TRANSACTIONAL_EMAIL_PROVIDER=resend`.
 * This adapter stays, with every `NORTHLIGHT_SMTP_*` read, for at least one
 * release after that switch, so rolling back is flipping the switch to `smtp`.
 * Both adapters build the wire mail with `transactionalMailOf` below.
 *
 * It stays INERT until configured. `readSmtpConfig` returns `absent` when no
 * `NORTHLIGHT_SMTP_*` variable is set, and `transactionalEmailFromEnv`
 * (`./select`) only ever constructs this adapter for a `complete` config. A
 * partial or malformed config yields null there, never a silent swap to the
 * fake's file "delivery", which would resolve like a real send and stamp
 * INV-2's `notified_at` on an owner who was never told.
 *
 * nodemailer is loaded through a dynamic import inside the send path, so the
 * synchronous module graph (and any bundle that walks it) never pulls the SMTP
 * client in, and `./select` stays a synchronous selector that needs no key to
 * build. nodemailer is the one SMTP client in the codebase and it lives here,
 * inside `src/lib/providers/` (hard rule 1).
 *
 * Every send: an explicit per-attempt deadline, retry with full jitter on a
 * transient failure (a 4xx SMTP reply, a timeout, a transport fault), and
 * structured logging that carries the template, the outcome, our own timing and
 * the recipient's domain, never the address, never the body, never the app
 * password. The password goes to the SMTP host only and is never logged, never
 * put in an error, never echoed.
 */

import { brandedHtmlFromText, withCompanyFooterText } from "@/lib/email-chrome";
import type { TransactionalEmail } from "../types";
import { EmailError, type EmailErrorKind } from "./errors";
import { defaultEmailLogger, domainOf, type EmailLogger } from "./log";
import type {
  DuplicateCheckoutAlertData,
  ProductionErrorAlertData,
  TakedownOverdueAlertData,
  GbpRemovalPendingAlertData,
  SmsUsageSpikeAlertData,
  EmailMessage,
  IntakePurgeAlertData,
  IntakeReceivedAlertData,
  LeadPurgeAlertData,
  OpsAlertData,
  OpsAlertPayload,
  OtherRequestReceivedAlertData,
  OwnerLedgerAlertData,
} from "./templates";
import { TRANSACTIONAL_FROM_DISPLAY_NAME } from "./templates";
import { sendProblemOf } from "./validate";

export const SMTP_HOST_ENV = "NORTHLIGHT_SMTP_HOST";
export const SMTP_PORT_ENV = "NORTHLIGHT_SMTP_PORT";
export const SMTP_SECURE_ENV = "NORTHLIGHT_SMTP_SECURE";
export const SMTP_USER_ENV = "NORTHLIGHT_SMTP_USER";
export const SMTP_PASS_ENV = "NORTHLIGHT_SMTP_PASS";
export const SMTP_FROM_ENV = "NORTHLIGHT_SMTP_FROM";

/**
 * The From display name on every transactional send. Added by issue #126
 * (2026-11-09) as "Team from CustomerReady"; issue #83 (Brendan, 2026-11-11)
 * made it "CustomerReady", the same name for both adapters
 * (`TRANSACTIONAL_FROM_DISPLAY_NAME`). The address stays `NORTHLIGHT_SMTP_FROM`
 * (or the template's own sender), one plain address; only the name is added,
 * in the header.
 */
export const SMTP_FROM_DISPLAY_NAME = TRANSACTIONAL_FROM_DISPLAY_NAME;

/** The variables that decide whether SMTP is configured at all. `NORTHLIGHT_SMTP_SECURE` is auxiliary (it has a default). */
export const SMTP_ENV_NAMES = [SMTP_HOST_ENV, SMTP_PORT_ENV, SMTP_SECURE_ENV, SMTP_USER_ENV, SMTP_PASS_ENV, SMTP_FROM_ENV] as const;

export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  /** Implicit TLS (true, port 465) or STARTTLS (false, port 587). */
  readonly secure: boolean;
  readonly user: string;
  /** The app password. Held in the adapter closure only; never logged, never in an error. */
  readonly pass: string;
  /** The envelope and header From. Every send uses it. */
  readonly from: string;
}

/**
 * The result of reading `NORTHLIGHT_SMTP_*`:
 *   absent    no SMTP variable is set. The caller keeps today's behavior.
 *   invalid   some are set but the config is not usable (a missing required
 *             field, a bad port, a from-address that is not one plain address,
 *             an unrecognized secure flag). The caller returns null and fails
 *             closed; it never falls back to a fake "delivery".
 *   complete  every required field is present and valid.
 */
export type SmtpConfigResult =
  | { readonly status: "absent" }
  | { readonly status: "invalid"; readonly reason: string }
  | { readonly status: "complete"; readonly config: SmtpConfig };

export type EmailEnv = Readonly<Record<string, string | undefined>>;

const SINGLE_ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

function readBooleanFlag(raw: string | undefined, fallback: boolean): boolean | null {
  const value = raw?.trim().toLowerCase();
  if (value === undefined || value === "") return fallback;
  if (value === "true" || value === "1" || value === "yes") return true;
  if (value === "false" || value === "0" || value === "no") return false;
  return null;
}

/**
 * Reads the SMTP configuration from the environment. Pure and throw-free: a
 * misconfiguration is a returned `invalid`, never an exception at import, so a
 * build with a half-set env still builds.
 */
export function readSmtpConfig(env: EmailEnv = process.env): SmtpConfigResult {
  const raw = {
    host: env[SMTP_HOST_ENV]?.trim() ?? "",
    port: env[SMTP_PORT_ENV]?.trim() ?? "",
    secure: env[SMTP_SECURE_ENV]?.trim() ?? "",
    user: env[SMTP_USER_ENV]?.trim() ?? "",
    pass: env[SMTP_PASS_ENV]?.trim() ?? "",
    from: env[SMTP_FROM_ENV]?.trim() ?? "",
  };

  const anySet = Object.values(raw).some((value) => value !== "");
  if (!anySet) return { status: "absent" };

  const missing = (["host", "port", "user", "pass", "from"] as const).filter((key) => raw[key] === "");
  if (missing.length > 0) {
    return { status: "invalid", reason: `SMTP is partly configured: ${missing.map((k) => smtpNameOf(k)).join(", ")} unset` };
  }

  const port = Number(raw.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { status: "invalid", reason: `${SMTP_PORT_ENV} is not a port number between 1 and 65535` };
  }

  const secure = readBooleanFlag(raw.secure, port === 465);
  if (secure === null) {
    return { status: "invalid", reason: `${SMTP_SECURE_ENV} must be true or false` };
  }

  if (raw.from.length > 254 || !SINGLE_ADDRESS.test(raw.from)) {
    return { status: "invalid", reason: `${SMTP_FROM_ENV} is not one plain email address` };
  }

  return { status: "complete", config: { host: raw.host, port, secure, user: raw.user, pass: raw.pass, from: raw.from } };
}

function smtpNameOf(key: "host" | "port" | "user" | "pass" | "from"): string {
  switch (key) {
    case "host":
      return SMTP_HOST_ENV;
    case "port":
      return SMTP_PORT_ENV;
    case "user":
      return SMTP_USER_ENV;
    case "pass":
      return SMTP_PASS_ENV;
    case "from":
      return SMTP_FROM_ENV;
  }
}

/** The mail one send hands the transport. Deliberately minimal, so a test transport needs no nodemailer type to satisfy it. */
export interface SmtpMail {
  /** nodemailer's address object: the display name and the plain address, quoted and encoded by nodemailer. */
  readonly from: { readonly name: string; readonly address: string };
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  /**
   * Issue #126: the branded HTML alternative, derived from `text` by
   * `renderMailHtml`. `text` is the rendered text with the company footer
   * block appended (`withCompanyFooterText`, 2026-11-09); the body above it is
   * the template's text, byte for byte.
   */
  readonly html?: string;
  readonly replyTo?: string;
  /** Issue #219: a caller-pinned Message-ID (`photo_link` only). nodemailer sends it as the header; absent, nodemailer makes one. */
  readonly messageId?: string;
  /** Issue #70: the quarterly call's calendar file. nodemailer takes this shape as is. */
  readonly attachments?: Array<{ readonly filename: string; readonly content: string; readonly contentType: string }>;
}

/** The structural surface the adapter uses. nodemailer's `Transporter` satisfies it; a test recorder can too. */
export interface SmtpTransport {
  sendMail(mail: SmtpMail): Promise<unknown>;
}

export interface SmtpEmailOptions {
  readonly config: SmtpConfig;
  readonly logger?: EmailLogger;
  /**
   * Test seam. Production leaves it unset and the adapter builds a transporter
   * from `config` through a lazy `import("nodemailer")`. A test passes a
   * recorder or a real nodemailer stream/json transport so no socket opens.
   */
  readonly transport?: SmtpTransport | (() => SmtpTransport | Promise<SmtpTransport>);
  /** Per-attempt deadline. Defaults to 20 s. */
  readonly timeoutMs?: number;
  /** Total attempts per send, 1 to 5. Defaults to 3. */
  readonly maxAttempts?: number;
  /** Injected so a retry test runs without real waiting. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Returns [0, 1). Injected so jitter is deterministic in tests. */
  readonly random?: () => number;
  /** Where `OPS_ALERT_TO` is read, at send time (O1). Defaults to `process.env`. */
  readonly env?: EmailEnv;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const MAX_ATTEMPTS_CEILING = 5;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 4_000;

/**
 * Renders the wire subject and body. Every template carries its words in the
 * payload: the photo emails (spec 9.7, U7), the G1 site notice, INV-29 P3's
 * stock photo notice (composed from its pinned block), the two
 * operator lifecycle notices, and the customer's own three notices
 * (`magic_link`, `receipt`, `subscription_canceled`, pinned by the INV-28
 * ruling of 2026-09-27). They ride through verbatim and no customer-facing
 * sentence lives here. A billing notice about a Stripe test-mode (or fake)
 * change gets the `[TEST] ` subject marker, and nothing else is added.
 */
export function renderMail(message: EmailMessage): { subject: string; text: string } {
  switch (message.template) {
    case "magic_link":
    case "photo_link":
    case "photos_up":
    case "site_rebuilt":
    case "preview_link":
    case "stock_photo_removed":
    case "lead_received":
    case "quarterly_call":
    case "quarterly_refresh":
    case "review_reply_drafts":
    case "shop_order_paid":
    case "gbp_profile_changed":
    case "review_reply_posted":
    case "review_reply_unconfirmed":
      return { subject: message.data.subject, text: message.data.text };
    case "receipt":
    case "subscription_canceled":
    case "subscription_paused_by_operator":
    case "subscription_canceled_by_operator":
      return { subject: markTest(message.data.test, message.data.subject), text: message.data.text };
    case "ops_alert":
      return renderOpsAlert(message.data);
  }
}

/**
 * Issue #126: the HTML alternative for any message, every template and every
 * ops alert alike. Built from `renderMail`'s own subject and text, escaped,
 * inside the CustomerReady chrome (`@/lib/email-chrome`). It adds no words
 * to the body and the text part is untouched.
 */
export function renderMailHtml(message: EmailMessage): string {
  return brandedHtmlFromText(renderMail(message));
}

/**
 * The internal ops alert (INV-8 amendment 2026-09-27c), rendered here from
 * identifiers alone so that no content can reach it (O2): counts, ages, and
 * per row the action_log id, tenant slug, action class and time, or for GP5
 * per version the tenant slug, version ref, finish time and unlogged count.
 * No address, no link, no photo, no customer words. It goes to The North,
 * never a customer. Two exceptions, approved by Brendan: the new request kind
 * (issue #39) and the Other business request kind (issue #240) name the
 * business, its city and state, and link to the operator's list.
 */
function renderOpsAlert(data: OpsAlertPayload): { subject: string; text: string } {
  if (data.kind === "lead_purge_unfinished") return renderLeadPurgeAlert(data);
  if (data.kind === "duplicate_checkout") return renderDuplicateCheckoutAlert(data);
  if (data.kind === "production_error") return renderProductionErrorAlert(data);
  if (data.kind === "intake_received") return renderIntakeReceivedAlert(data);
  if (data.kind === "other_request_received") return renderOtherRequestReceivedAlert(data);
  if (data.kind === "intake_purge_unfinished") return renderIntakePurgeAlert(data);
  if (data.kind === "takedown_overdue") return renderTakedownOverdueAlert(data);
  if (data.kind === "gbp_removal_pending") return renderGbpRemovalPendingAlert(data);
  if (data.kind === "sms_usage_spike") return renderSmsUsageSpikeAlert(data);
  return data.kind === "owner_ledger_unfinished" ? renderOwnerLedgerAlert(data) : renderUnnotifiedAlert(data);
}

/** Issue #41. Identifiers and times only: per row the tenant slug, when the request came in and when it was due. */
function renderTakedownOverdueAlert(data: TakedownOverdueAlertData): { subject: string; text: string } {
  const requests = data.count === 1 ? "1 take-down request" : `${data.count} take-down requests`;
  const subject = `CustomerReady ops alert: ${requests} past the 1 business day deadline`;
  const listed = data.rows.length < data.count ? `The ${data.rows.length} oldest are listed below.` : data.count === 1 ? "It is listed below." : "All are listed below.";
  const lines = [
    `${requests} from ${data.count === 1 ? "a business" : "businesses"} to take ${data.count === 1 ? "its" : "their"} site down ${data.count === 1 ? "has" : "have"} gone past the deadline the site's notice promises, removal within 1 business day, since the last check. Each site went noindex when its request was logged; it comes down with Take offline on the prospect page, with the business's request as the reason. This is the one alert for ${data.count === 1 ? "this request" : "these requests"}. ${listed}`,
    "",
    `Checked at ${data.checkedAt.toISOString()}.`,
    "",
    "tenant | received (UTC) | due (UTC)",
    ...data.rows.map((r) => `${r.slug} | ${r.receivedAt.toISOString()} | ${r.dueAt.toISOString()}`),
    "",
    "The ops overview's needs-attention lists every request still past its deadline; the full queue is at /ops/takedowns.",
  ];
  return { subject, text: lines.join("\n") };
}

/**
 * Issue #64. Identifiers and times only: per row the tenant slug, the cause
 * the record shows, when the removal was requested and INV-5's due date. The
 * record cannot prove the owner asked (our own access check and a canceled
 * subscription also request removals), so the text never says so.
 */
function renderGbpRemovalPendingAlert(data: GbpRemovalPendingAlertData): { subject: string; text: string } {
  const removals = data.count === 1 ? "1 Business Profile removal" : `${data.count} Business Profile removals`;
  const days = `${data.thresholdBusinessDays} business days`;
  const subject = `CustomerReady ops alert: ${removals} not confirmed after ${days}`;
  const listed = data.rows.length < data.count ? `The ${data.rows.length} oldest are listed below.` : data.count === 1 ? "It is listed below." : "All are listed below.";
  const lines = [
    `${removals} of CustomerReady's manager account ${data.count === 1 ? "has" : "have"} not been confirmed by Google ${days} after the removal was requested. The daily job retries the removal at Google. INV-5 is still seven business days from the request time, so remove the account by hand at Google before the due date if the retry keeps failing. This alert repeats each day until Google confirms. ${listed}`,
    "",
    "Cause: access_check:<reason> means our access check refused the profile with that reason and the removal at Google failed; removal_requested means the record shows a removal request with no access-check reason.",
    "",
    `Checked at ${data.checkedAt.toISOString()}.`,
    "",
    "tenant | cause | requested (UTC) | due (UTC date)",
    ...data.rows.map((r) => `${r.slug} | ${r.cause} | ${r.requestedAt.toISOString()} | ${r.dueBy.toISOString().slice(0, 10)}`),
    "",
    "While /ops/gbp is off, the rows in this alert are the list.",
  ];
  return { subject, text: lines.join("\n") };
}

/** Issue #12. A tenant slug and numbers only. */
function renderSmsUsageSpikeAlert(data: SmsUsageSpikeAlertData): { subject: string; text: string } {
  const what = data.resource === "texts" ? "texts" : "call minutes";
  const subject = `CustomerReady ops alert: ${what} spike for ${data.slug}`;
  const text = `${data.slug} used ${data.count} ${what} on ${data.day}. Its daily average is ${Math.round(data.average * 10) / 10}. Check the account for misuse.`;
  return { subject, text };
}

/** What each production failure is, in words, for the subject and the first line. */
const PRODUCTION_FAILURE_LABELS: Readonly<Record<ProductionErrorAlertData["failure"], string>> = {
  stripe_webhook: "the Stripe webhook failed after its signature check",
  generation: "a site generation failed",
  publish: "a publish failed",
  unpublish: "an unpublish failed",
  magic_link_email: "a sign-in email did not send",
  receipt_email: "a receipt email did not send",
  cron: "a scheduled job did not answer 200",
  shop_refund_unmatched: "a shop refund could not be matched to an order",
  shop_owner_email: "a shop order's owner email has not been sent",
  shop_refund_summary: "shop refunds with no matching order need checking",
  shop_order_refused: "a paid shop order could not be saved",
};

/** Issue #57. Identifiers only: the failure, the route, the tenant slug if any, the error class, the time in Eastern. */
function renderProductionErrorAlert(data: ProductionErrorAlertData): { subject: string; text: string } {
  // A saved order with its stock refused, alone or as every order in a summary, was saved: the usual label would say it was not.
  const onlyStock = data.stockPending === true || (data.unstocked !== undefined && data.unstocked === data.orders);
  const label = onlyStock ? "a paid shop order's stock was not lowered" : PRODUCTION_FAILURE_LABELS[data.failure];
  const eastern = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "long",
  }).format(data.at);
  const lines = [
    `In production, ${label}.`,
    "",
    `Route: ${data.route}`,
    `Tenant: ${data.slug ?? "none"}`,
    `Error: ${data.errorClass}`,
    `When: ${eastern}`,
    ...(data.eventId === undefined ? [] : [`Stripe event: ${data.eventId}`]),
    ...(data.orders === undefined ? [] : [`Orders affected: ${data.orders}`]),
    ...(data.unstocked === undefined ? [] : [`Saved with stock not lowered: ${data.unstocked}`]),
    ...(data.shops === undefined ? [] : [`Shops affected: ${data.shops}`]),
    ...(data.refunds === undefined ? [] : [`Refunds with no order: ${data.refunds}`]),
    ...(data.accounts === undefined ? [] : [`Accounts affected: ${data.accounts}`]),
    "",
    data.failure === "shop_refund_unmatched"
      ? "This alert sends at most once an hour for each shop and reason, and ten an hour for each reason. Ones held back are counted in the 6-hourly summary. The Vercel logs have the rest."
      : data.failure === "shop_refund_summary"
        ? "Sent by the 6-hourly check, for refunds received in the last 24 hours. The Vercel logs list up to 100 of their Stripe event IDs."
        : data.failure === "shop_order_refused"
          ? data.eventId === undefined
            ? data.unstocked === undefined
              ? "Sent by the 6-hourly check, for orders refused in the last 30 days and still not saved. One may be incomplete: stock unchanged and no owner email. The Vercel logs list up to 100 of their Stripe event IDs."
              : "Sent by the 6-hourly check, for orders refused in the last 30 days and still not saved, and for saved orders whose stock is still not lowered. The Vercel logs list up to 100 of their Stripe event IDs."
            : `${data.stockPending ? "THE ORDER IS SAVED, BUT ITS STOCK HAS NOT BEEN LOWERED. " : ""}${data.incomplete ? "THE ORDER IS INCOMPLETE: part of it is saved, stock is unchanged and the owner has not been emailed. " : ""}${data.retrying ? `Stripe will keep sending it for up to 24 hours from the payment: fix the cause. If ${data.stockPending ? "stock is still not lowered" : "it is still not saved"} after that, resend this event.` : "Stripe will not send it again by itself: resend this event once the cause is fixed."} At most one of these sends an hour for each shop, incomplete orders apart, and ten an hour in all; the 6-hourly summary counts the rest.`
          : "This alert sends at most once an hour for each kind of failure. The Vercel logs have the rest.",
  ];
  return { subject: `CustomerReady ops alert: ${label}`, text: lines.join("\n") };
}

/** Issue #38. Identifiers only: the tenant, the two sessions, the event and the mode. The runbook says who acts. */
function renderDuplicateCheckoutAlert(data: DuplicateCheckoutAlertData): { subject: string; text: string } {
  const mode = data.live ? "LIVE" : "TEST";
  const subject = `CustomerReady ops alert: a second paid checkout for ${data.slug} (${mode})`;
  const lines = [
    `A second checkout for ${data.slug} was paid while its plan was active or past due. The webhook did not apply it, so the plan did not change, but Stripe took the payment and started a second subscription.`,
    "",
    `Tenant: ${data.slug}`,
    `Plan's checkout session (keep): ${data.planSessionId ?? "none on record"}`,
    `Second checkout session (refund and cancel): ${data.duplicateSessionId}`,
    `Stripe event: ${data.eventId ?? "none"}`,
    `Mode: ${mode}`,
    `Found at ${data.detectedAt.toISOString()}.`,
    "",
    "Brendan acts on this in the Stripe dashboard: refund the second payment in full and cancel the second subscription now. Canceling it cannot touch the real plan. Steps: docs/12-go-live.md, section 5a, A duplicate purchase.",
  ];
  return { subject, text: lines.join("\n") };
}

/** Issue #39. The business name, trade, city and state, and the intake list. No phone, email, owner name or license. */
function renderIntakeReceivedAlert(data: IntakeReceivedAlertData): { subject: string; text: string } {
  const place = data.state === null ? data.city : `${data.city}, ${data.state}`;
  const subject = `CustomerReady: new start form request from ${data.businessName}`;
  const lines = [
    "A business sent the start form. The request is saved.",
    "",
    `Business: ${data.businessName}`,
    `Trade: ${data.trade}`,
    `Where: ${place}`,
    `Received at ${data.receivedAt.toISOString()}.`,
    "",
    `Read it and reply from the intake list: ${data.link}`,
    "",
    "This email leaves out the phone number, email address and license number. They are in the intake list.",
  ];
  return { subject, text: lines.join("\n") };
}

/** Readable US Eastern with its zone, e.g. `Nov 24, 2026, 9:41 PM EST`. Plain spaces only. */
function easternTime(at: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  })
    .format(at)
    .replace(/\s/g, " ");
}

/** Issue #240. Subject and body exactly as Brendan approved them, 2026-11-24. */
function renderOtherRequestReceivedAlert(data: OtherRequestReceivedAlertData): { subject: string; text: string } {
  const place = data.state === null ? data.city : `${data.city}, ${data.state}`;
  const lines = [
    'A business picked "Other business" on the start form.',
    "",
    `Business: ${data.businessName}`,
    `City and state: ${place}`,
    `Received: ${easternTime(data.receivedAt)}`,
    "Type: Other business: manual review",
    "",
    "Read the request, then choose Accept or Decline:",
    data.link,
  ];
  return { subject: `CustomerReady: Other business request from ${data.businessName}`, text: lines.join("\n") };
}

/** Issue #39. Why and when only: no business, no requester, no count. */
function renderIntakePurgeAlert(data: IntakePurgeAlertData): { subject: string; text: string } {
  const subject = "CustomerReady ops alert: the request purge did not run";
  const why =
    data.reason === "no_delete_grant"
      ? "The database does not let the app delete these requests yet. Migration 0034_intake_retention.sql is not applied, so the purge refused to start and deleted nothing."
      : "A step of the purge failed. Some requests past their date may still be stored.";
  const lines = [
    `The daily purge of home page waitlist requests and start form requests did not finish. ${why} A request is deleted 180 days after it is sent, unless the sender became a customer.`,
    "",
    `Checked at ${data.checkedAt.toISOString()}.`,
    "",
    "This alert names no business and no requester.",
  ];
  return { subject, text: lines.join("\n") };
}

/** Counts only: no business, no requester, no id, no link. */
function renderLeadPurgeAlert(data: LeadPurgeAlertData): { subject: string; text: string } {
  const requests = (n: number) => (n === 1 ? "1 quote request" : `${n} quote requests`);
  const subject = data.failed
    ? "CustomerReady ops alert: the quote request purge failed"
    : `CustomerReady ops alert: ${requests(data.count ?? 0)} past the purge date`;
  const status = data.failed
    ? "The daily purge of quote requests did not finish."
    : "The daily purge of quote requests finished, and requests past their purge date are still stored.";
  const count =
    data.count === null
      ? "The count of requests past their purge date could not be read."
      : `${requests(data.count)} ${data.count === 1 ? "is" : "are"} at or past the purge date.`;
  const lines = [
    `${status} ${count} A request is deleted 180 days after it arrives, or 30 days after the business's plan ends, whichever is first.`,
    "",
    `Checked at ${data.checkedAt.toISOString()}.`,
    "",
    "The ops dashboard shows the same counts. This alert names no business and no requester.",
  ];
  return { subject, text: lines.join("\n") };
}

function renderOwnerLedgerAlert(data: OwnerLedgerAlertData): { subject: string; text: string } {
  const versions = data.count === 1 ? "site version" : "site versions";
  const subject = `CustomerReady ops alert: ${data.count} ${versions} with owner photo changes unlogged past ${data.thresholdHours} hours`;
  const listed =
    data.versions.length < data.count ? `The ${data.versions.length} oldest are listed below.` : data.count === 1 ? "It is listed below." : "All are listed below.";
  const lines = [
    `${data.count} served ${versions} put owner photos up or took them down, and ${data.count === 1 ? "has" : "have"} photo ids that no action_log row names, ${data.thresholdHours} or more hours after the version finished. The oldest is ${data.oldestAgeHours} hours old. Until the rows exist no owner notice can go, and INV-2 requires it within 48 hours. ${listed}`,
    "",
    `Checked at ${data.checkedAt.toISOString()}.`,
    "",
    "tenant | site version | finished at (UTC) | unlogged photo ids",
    ...data.versions.map((v) => `${v.slug} | ${v.siteRef} | ${v.finishedAt === null ? "unreadable" : v.finishedAt.toISOString()} | ${v.unlogged}`),
    "",
    "The ops dashboard's needs-attention lists each one with the command that finishes it.",
    "This alert does not notify any owner and never sets notified_at.",
  ];
  return { subject, text: lines.join("\n") };
}

function renderUnnotifiedAlert(data: OpsAlertData): { subject: string; text: string } {
  const rows = data.count === 1 ? "row" : "rows";
  const subject = `CustomerReady ops alert: ${data.count} action_log ${rows} unnotified past ${data.thresholdHours} hours`;
  const listed =
    data.rows.length < data.count ? `The ${data.rows.length} oldest are listed below.` : data.count === 1 ? "It is listed below." : "All are listed below.";
  const lines = [
    `${data.count} action_log ${rows} still have no owner notice (notified_at is empty) ${data.thresholdHours} or more hours after the action. The oldest is ${data.oldestAgeHours} hours old. INV-2 requires the owner's notice within 48 hours. ${listed}`,
    "",
    `Checked at ${data.checkedAt.toISOString()}.`,
    "",
    "action_log id | tenant | class | performed at (UTC)",
    ...data.rows.map((row) => `${row.actionId} | ${row.slug} | ${row.actionClass} | ${row.performedAt.toISOString()}`),
    "",
    "This alert does not notify any owner and never sets notified_at.",
  ];
  return { subject, text: lines.join("\n") };
}

function markTest(test: boolean, subject: string): string {
  return test ? `[TEST] ${subject}` : subject;
}

/** Maps a nodemailer or transport failure to our kind, and whether it is worth another attempt. */
export function classifyTransportError(raw: unknown): { kind: EmailErrorKind; retryable: boolean } {
  if (raw instanceof EmailError) return { kind: raw.kind, retryable: retryableKind(raw.kind) };
  const err = (raw ?? {}) as { name?: unknown; code?: unknown; responseCode?: unknown };
  const name = typeof err.name === "string" ? err.name : "";
  const code = typeof err.code === "string" ? err.code : "";
  const responseCode = typeof err.responseCode === "number" ? err.responseCode : null;

  if (name === "TimeoutError" || name === "AbortError" || code === "ETIMEDOUT" || code === "ETIME") {
    return { kind: "timeout", retryable: true };
  }
  if (code === "EAUTH" || responseCode === 530 || responseCode === 535 || responseCode === 534 || responseCode === 538) {
    return { kind: "unauthorized", retryable: false };
  }
  if (responseCode !== null) {
    // A 4xx SMTP reply is transient (greylisting, a busy mailbox); a 5xx that
    // rejects the envelope or content is permanent and not worth a retry.
    if (responseCode >= 400 && responseCode < 500) return { kind: "upstream", retryable: true };
    if (responseCode === 550 || responseCode === 551 || responseCode === 553 || responseCode === 554 || code === "EENVELOPE") {
      return { kind: "invalid_request", retryable: false };
    }
    if (responseCode >= 500) return { kind: "upstream", retryable: false };
  }
  if (code === "EENVELOPE" || code === "EMESSAGE") return { kind: "invalid_request", retryable: false };
  // ECONNECTION, ECONNREFUSED, ESOCKET, EDNS, ENOTFOUND, or anything unnamed.
  return { kind: "transport", retryable: true };
}

function retryableKind(kind: EmailErrorKind): boolean {
  return kind === "rate_limited" || kind === "upstream" || kind === "timeout" || kind === "transport";
}

function messageForKind(kind: EmailErrorKind): string {
  switch (kind) {
    case "unauthorized":
      return `The SMTP host refused the credentials. Check ${SMTP_USER_ENV} and ${SMTP_PASS_ENV}; the password is never shown.`;
    case "timeout":
      return "The SMTP send exceeded its deadline.";
    case "upstream":
      return "The SMTP host returned a temporary failure.";
    case "invalid_request":
      return "The SMTP host rejected the message envelope.";
    default:
      return "The SMTP send could not complete its request.";
  }
}

/**
 * The wire mail for one message that `sendProblemOf` has already passed: the
 * branded From, the recipient, the rendered subject, the text part with the
 * company footer, the branded HTML, the Reply-To when the message names one,
 * and the quarterly call's calendar file. The SMTP adapter hands it to
 * nodemailer as is; the Resend adapter (`./resend`) maps it to the API's JSON.
 * One builder, so the two adapters cannot drift on what a customer receives.
 */
export function transactionalMailOf(message: EmailMessage, configuredFrom: string): SmtpMail {
  const to = message.to.trim();
  const { subject, text } = renderMail(message);
  const html = brandedHtmlFromText({ subject, text });
  const replyTo = "replyTo" in message ? message.replyTo : undefined;
  // Issue #70: the Command service email names its own sender, which `sendProblemOf` holds to
  // TRANSACTIONAL_FROM_ADDRESS (issue #83); every other template goes from the configured address.
  const from = { name: SMTP_FROM_DISPLAY_NAME, address: "from" in message ? message.from : configuredFrom };
  const attachments =
    message.template === "quarterly_call"
      ? [{ filename: message.data.ics.filename, content: message.data.ics.content, contentType: `text/calendar; charset=utf-8; method=${message.data.ics.method}` }]
      : undefined;
  // 2026-11-09: the company signature block, in words, closes the text part as it closes the HTML.
  const messageId = message.template === "photo_link" ? message.messageId : undefined;
  return {
    from,
    to,
    subject,
    text: withCompanyFooterText(text),
    html,
    ...(replyTo ? { replyTo } : {}),
    ...(messageId ? { messageId } : {}),
    ...(attachments ? { attachments } : {}),
  };
}

export function smtpTransactionalEmailProvider(options: SmtpEmailOptions): TransactionalEmail {
  const { config } = options;
  const log = options.logger ?? defaultEmailLogger;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = Math.min(MAX_ATTEMPTS_CEILING, Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;

  let transportPromise: Promise<SmtpTransport> | null = null;
  async function transport(): Promise<SmtpTransport> {
    if (transportPromise) return transportPromise;
    transportPromise = buildTransport(options.transport, config);
    return transportPromise;
  }

  async function attemptOnce(mail: SmtpMail): Promise<void> {
    const sender = await transport();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new EmailError("timeout", messageForKind("timeout"))), timeoutMs);
    });
    try {
      await Promise.race([sender.sendMail(mail), deadline]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    kind: "transactional",

    async send(message: EmailMessage): Promise<void> {
      const to = message.to.trim();
      const toDomain = domainOf(to);

      // The same gate the fake runs (`./validate`): a message SMTP delivers is
      // one the fake would also have written, and vice versa.
      const problem = sendProblemOf(message, options.env ?? process.env);
      if (problem) {
        log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "failed", errorKind: problem.kind });
        throw new EmailError(problem.kind, problem.message);
      }

      const mail = transactionalMailOf(message, config.from);

      for (let attempt = 1; ; attempt += 1) {
        try {
          await attemptOnce(mail);
          log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "sent" });
          return;
        } catch (raw) {
          const { kind, retryable } = classifyTransportError(raw);
          const willRetry = retryable && attempt < maxAttempts;
          log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "failed", errorKind: kind });
          if (!willRetry) {
            throw new EmailError(kind, messageForKind(kind), { attempts: attempt, cause: raw });
          }
          const delay = Math.round(random() * Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS));
          await sleep(delay);
        }
      }
    },
  };
}

async function buildTransport(
  override: SmtpEmailOptions["transport"],
  config: SmtpConfig,
): Promise<SmtpTransport> {
  if (typeof override === "function") return override();
  if (override) return override;
  const nodemailer = await import("nodemailer");
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: DEFAULT_TIMEOUT_MS,
    greetingTimeout: DEFAULT_TIMEOUT_MS,
    socketTimeout: DEFAULT_TIMEOUT_MS,
  });
  return transporter as unknown as SmtpTransport;
}
