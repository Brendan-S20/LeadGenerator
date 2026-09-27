/**
 * The one gate every transactional adapter runs before it delivers anything,
 * real or faked. Both `fake.ts` (writes the dev outbox) and `smtp.ts` (sends
 * over SMTP) call `sendProblemOf` so the fake and the live sender refuse the
 * same messages for the same reasons: it must never be possible for a message
 * the fake writes to be one the SMTP adapter would have rejected, or the
 * other way round.
 *
 * A returned `SendProblem` names the `EmailError` kind and a message that
 * never quotes the offending value (a value can carry a customer's address or
 * a header-injection string). `null` means the message may be delivered.
 */

import type { EmailErrorKind } from "./errors";
import {
  isEmailTemplateName,
  isOperatorCancelReason,
  isOperatorPauseReason,
  isSingleAddress,
  OPS_ALERT_MAX_ROWS,
  OPS_ALERT_TO_ENV,
  opsAlertRecipient,
  requiresReplyTo,
  type EmailMessage,
} from "./templates";

export interface SendProblem {
  readonly kind: EmailErrorKind;
  readonly message: string;
}

/**
 * Why this message may not be delivered, or null. Identical for the fake and
 * SMTP. `env` is where `OPS_ALERT_TO` is read, at the moment of the send
 * (INV-8 amendment 2026-09-27c, O1); no other template reads it.
 */
export function sendProblemOf(message: EmailMessage, env: Readonly<Record<string, string | undefined>> = process.env): SendProblem | null {
  const to = message.to.trim();
  if (to.length === 0 || !to.includes("@")) {
    return { kind: "invalid_request", message: "send needs an email address with an @" };
  }

  // A defensive runtime check, not a redundant one: `message` can arrive after
  // crossing an untyped boundary and being cast to `EmailMessage`, and
  // TypeScript's closed union only protects a value the compiler actually saw
  // constructed.
  if (!isEmailTemplateName(message.template)) {
    return { kind: "unknown_template", message: `Unknown transactional template: ${String(message.template)}` };
  }

  // The reply-to rule (U2, ADR-0023 decision 5, INV-28 ruling 2026-09-27
  // item 6): the templates that tell the reader to reply must name one plain
  // address, and no other template may carry one. Every template carries its
  // written words from the app's copy module, so they must be present.
  const replyToProblem = replyToProblemOf(message);
  if (replyToProblem) return { kind: "invalid_request", message: replyToProblem };

  if (message.template === "ops_alert") return opsAlertProblemOf(message, env);

  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;
const ACTION_CLASS = /^[a-z][a-z_]{0,39}$/;
const DATA_KEYS = ["checkedAt", "count", "kind", "oldestAgeHours", "rows", "thresholdHours"];
const ROW_KEYS = ["actionClass", "actionId", "performedAt", "slug"];

const sameKeys = (value: object, keys: readonly string[]) => {
  const own = Object.keys(value).sort();
  return own.length === keys.length && own.every((k, i) => k === keys[i]);
};
const isDate = (value: unknown): value is Date => value instanceof Date && !Number.isNaN(value.getTime());
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/**
 * The ops alert's own conditions (INV-8 amendment 2026-09-27c). O1: the
 * recipient is `OPS_ALERT_TO` exactly, read now, with no fallback; unset is
 * `not_configured` and nothing sends. O2: the data is identifiers and numbers
 * only, and its keys are exactly the declared ones, so a caller that widens
 * the payload with an address or a sentence is refused at runtime even past a
 * cast. Messages never quote a value.
 */
function opsAlertProblemOf(message: Extract<EmailMessage, { template: "ops_alert" }>, env: Readonly<Record<string, string | undefined>>): SendProblem | null {
  const expected = opsAlertRecipient(env);
  if (expected === null) {
    return { kind: "not_configured", message: `${OPS_ALERT_TO_ENV} is not set to one plain address, so no ops alert can be sent. There is no fallback.` };
  }
  if (message.to.trim() !== expected) {
    return { kind: "invalid_request", message: `An ops alert goes only to ${OPS_ALERT_TO_ENV}.` };
  }
  const data = message.data as unknown;
  const invalid = (why: string): SendProblem => ({ kind: "invalid_request", message: `The ops_alert template ${why}.` });
  if (data === null || typeof data !== "object" || !sameKeys(data, DATA_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = message.data;
  if (d.kind !== "action_log_unnotified") return invalid("needs a known kind");
  if (!isCount(d.thresholdHours) || d.thresholdHours === 0) return invalid("needs a whole positive threshold in hours");
  if (!isDate(d.checkedAt)) return invalid("needs the time the check ran");
  if (!Array.isArray(d.rows) || d.rows.length === 0 || d.rows.length > OPS_ALERT_MAX_ROWS) {
    return invalid(`lists between 1 and ${OPS_ALERT_MAX_ROWS} rows`);
  }
  if (!isCount(d.count) || d.count < d.rows.length) return invalid("needs a whole count at least the number of rows listed");
  if (!isCount(d.oldestAgeHours) || d.oldestAgeHours < d.thresholdHours) return invalid("needs the oldest age in whole hours, at or past the threshold");
  for (const row of d.rows as readonly unknown[]) {
    if (row === null || typeof row !== "object" || !sameKeys(row, ROW_KEYS)) return invalid("rows carry exactly an id, a slug, a class and a time");
    const r = row as { actionId: unknown; slug: unknown; actionClass: unknown; performedAt: unknown };
    if (typeof r.actionId !== "string" || !UUID.test(r.actionId)) return invalid("row ids are action_log uuids");
    if (typeof r.slug !== "string" || !SLUG.test(r.slug)) return invalid("row slugs are tenant slugs");
    if (typeof r.actionClass !== "string" || !ACTION_CLASS.test(r.actionClass)) return invalid("row classes are action_class values");
    if (!isDate(r.performedAt)) return invalid("row times are valid times");
  }
  return null;
}

/** Why this message breaks the reply-to rule or its payload copy, or null. Never quotes a value. */
export function replyToProblemOf(message: EmailMessage): string | null {
  const replyTo = (message as { replyTo?: unknown }).replyTo;
  if (!requiresReplyTo(message.template)) {
    if (replyTo !== undefined) return `The ${message.template} template carries no reply-to.`;
  } else if (!isSingleAddress(replyTo)) {
    return `The ${message.template} template needs a reply-to that is one plain address.`;
  }
  // The ops alert carries no payload copy: the provider renders it from
  // identifiers (`renderMail`), and `opsAlertProblemOf` checks those.
  if (message.template === "ops_alert") return null;
  const data = message.data as { subject?: unknown; text?: unknown; siteUrl?: unknown; linkUrl?: unknown };
  if (typeof data.subject !== "string" || data.subject.trim() === "" || typeof data.text !== "string" || data.text.trim() === "") {
    return `The ${message.template} template needs its subject and text from the copy module.`;
  }
  if (/[\r\n]/.test(data.subject)) return `The ${message.template} template's subject is one line.`;
  // The G1 notice exists to hand the owner his site link (ADR-0023 decision 5).
  if (message.template === "site_rebuilt" && !isWebUrl(data.siteUrl)) return "The site_rebuilt template needs a site link that is an http or https URL.";
  // A sign-in email exists to carry its link, and the body must carry it too.
  if (message.template === "magic_link" && (!isWebUrl(data.linkUrl) || !data.text.includes(data.linkUrl as string))) {
    return "The magic_link template needs its http or https link, in the text.";
  }
  // An operator's reason is a code from that act's closed list, never free
  // text, and never the other act's code (a pause is never "payment_failed").
  const reason = (message.data as { reason?: unknown }).reason;
  if (message.template === "subscription_paused_by_operator" && !isOperatorPauseReason(reason)) {
    return `The ${message.template} template needs a reason from the closed pause list.`;
  }
  if (message.template === "subscription_canceled_by_operator" && !isOperatorCancelReason(reason)) {
    return `The ${message.template} template needs a reason from the closed cancel list.`;
  }
  // The site line is one of the approved branches, past a cast too (INV-28
  // ruling 2026-09-27 items 2 and 3): a pause keeps the site up, and a cancel
  // says up, a dated takedown, or offline, nothing else.
  const site = (message.data as { site?: unknown }).site;
  if (message.template === "subscription_paused_by_operator" && site !== "stays_up") {
    return `The ${message.template} template's site stays up; no other branch is approved.`;
  }
  if (message.template === "subscription_canceled_by_operator" && !isApprovedCancelSite(site)) {
    return `The ${message.template} template needs a site case from the approved branches.`;
  }
  return null;
}

function isApprovedCancelSite(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const site = value as { case?: unknown; until?: unknown };
  if (site.case === "up" || site.case === "offline_now") return Object.keys(site).length === 1;
  if (site.case === "stays_up_until") return Object.keys(site).length === 2 && site.until instanceof Date && !Number.isNaN(site.until.getTime());
  return false;
}

function isWebUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}
