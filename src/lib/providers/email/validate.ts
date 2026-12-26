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

import { GBP_CHANGE_NOTICE_APPROVED, gbpChangeNoticeProblemOf } from "./gbp-change-notice";
import { isSiteLinkOnly } from "@/app/_lib/photos/copy";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import type { EmailErrorKind } from "./errors";
import { isAccountLinkOnly, LEAD_RECEIVED_APPROVED, leadReceivedCopy, leadReceivedFactsProblem, requesterReplyTo } from "./lead-received";
import { STOCK_REMOVED_NOTICE_APPROVED, stockPhotoRemovedCopy } from "./stock-removed";
import { REVIEW_REPLY_POSTED_NOTICE_APPROVED, reviewReplyPostedProblemOf } from "./review-reply-posted";
import { REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED, reviewReplyUnconfirmedProblemOf } from "./review-reply-unconfirmed";
import { REVIEW_REPLY_DIGEST_APPROVED, reviewReplyDraftsProblemOf } from "./review-reply-drafts";
import { SHOP_ORDER_EMAIL_APPROVED, shopOrderProblemOf } from "./shop-order";
import { startReceivedProblemOf } from "./start-received";
import { supportReplyToOf } from "./support-inbox";
import { MANAGER_DECLINE_REASONS } from "@/app/_lib/gbp/store";
import {
  isEmailTemplateName,
  isOperatorCancelReason,
  isOperatorPauseReason,
  isSingleAddress,
  isStockRemovedPositionId,
  isStockWithdrawReason,
  OPS_ALERT_MAX_ROWS,
  PRODUCTION_ERROR_FAILURES,
  OPS_ALERT_TO_ENV,
  opsAlertRecipient,
  requiresReplyTo,
  TRANSACTIONAL_FROM_ADDRESS,
  watchedReplyToOf,
  WATCHED_REPLY_TO_ENV,
  type EmailMessage,
  type OpsAlertData,
  type OwnerLedgerAlertData,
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
/** Issue #219: the shape of a caller-pinned Message-ID. */
export const MESSAGE_ID = /^<[A-Za-z0-9._-]{1,128}@[A-Za-z0-9.-]{1,253}>$/;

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

  // Issue #219: a pinned Message-ID is one bracketed id-left@id-right, nothing
  // else, so no caller can smuggle a header or a second address through it.
  if (message.template === "photo_link" && message.messageId !== undefined && !MESSAGE_ID.test(message.messageId)) {
    return { kind: "invalid_request", message: "a pinned Message-ID must be one <id@domain>" };
  }

  if (message.template === "ops_alert") return opsAlertProblemOf(message, env);

  if (message.template === "quarterly_call" || message.template === "quarterly_refresh") {
    const problem = commandServiceProblemOf(message);
    if (problem) return { kind: "invalid_request", message: problem };
  }

  if (message.template === "start_received") {
    const problem = startReceivedProblemOf(message);
    if (problem) return { kind: "invalid_request", message: problem };
  }

  if (message.template === "lead_received") {
    // The payload first, so a malformed email is named as malformed even while
    // the gate is shut; then the gate, last.
    const payloadProblem = leadReceivedProblemOf(message);
    if (payloadProblem) return payloadProblem;
    if (!LEAD_RECEIVED_APPROVED) {
      return {
        kind: "notice_unapproved",
        message: "The lead_received email is not approved to send yet (LEAD_RECEIVED_APPROVED is false, docs/03 ruling ll1 Part 2, LF3).",
      };
    }
  }

  if (message.template === "stock_photo_removed") {
    // The payload first, so a malformed notice is named as malformed even
    // while the gate is shut; then the gate, last, for every notice.
    const payloadProblem = stockPhotoRemovedProblemOf(message, env);
    if (payloadProblem) return payloadProblem;
    if (!STOCK_REMOVED_NOTICE_APPROVED) {
      return {
        kind: "notice_unapproved",
        message: "The stock_photo_removed notice is not approved to send yet (STOCK_REMOVED_NOTICE_APPROVED is false, docs/03 INV-29 SR1 to SR7).",
      };
    }
  }

  if (message.template === "review_reply_drafts") {
    // Payload first, then the gate, as for the stock notice.
    const problem = reviewReplyDraftsProblemOf(message, env);
    if (problem) return { kind: "invalid_request", message: problem };
    if (!REVIEW_REPLY_DIGEST_APPROVED) {
      return {
        kind: "notice_unapproved",
        message: "The review_reply_drafts email is not approved to send yet (REVIEW_REPLY_DIGEST_APPROVED is false, issue #69).",
      };
    }
  }

  if (message.template === "review_reply_posted") {
    // Payload first, then the gate.
    const problem = reviewReplyPostedProblemOf(message);
    if (problem) return { kind: "invalid_request", message: problem };
    if (!REVIEW_REPLY_POSTED_NOTICE_APPROVED) {
      return {
        kind: "notice_unapproved",
        message: "The review_reply_posted email is not approved to send yet (REVIEW_REPLY_POSTED_NOTICE_APPROVED is false, issue #69).",
      };
    }
  }

  if (message.template === "review_reply_unconfirmed") {
    // Payload first, then the gate.
    const problem = reviewReplyUnconfirmedProblemOf(message);
    if (problem) return { kind: "invalid_request", message: problem };
    if (!REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED) {
      return {
        kind: "notice_unapproved",
        message: "The review_reply_unconfirmed email is not approved to send yet (REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED is false, issue #69).",
      };
    }
  }

  if (message.template === "gbp_profile_changed") {
    // Payload first, then the gate.
    const problem = gbpChangeNoticeProblemOf(message);
    if (problem) return { kind: "invalid_request", message: problem };
    if (!GBP_CHANGE_NOTICE_APPROVED) {
      return {
        kind: "notice_unapproved",
        message: "The gbp_profile_changed email is not approved to send yet (GBP_CHANGE_NOTICE_APPROVED is false, issue #64).",
      };
    }
  }

  if (message.template === "shop_order_paid") {
    // Payload first, then the gate, as for the lead email.
    const problem = shopOrderProblemOf(message);
    if (problem) return { kind: "invalid_request", message: problem };
    if (!SHOP_ORDER_EMAIL_APPROVED) {
      return {
        kind: "notice_unapproved",
        message: "The shop_order_paid email is not approved to send yet (SHOP_ORDER_EMAIL_APPROVED is false, issue #177).",
      };
    }
  }

  return null;
}

const STOCK_REMOVED_MESSAGE_KEYS = ["data", "replyTo", "template", "to"];
const STOCK_REMOVED_DATA_KEYS = [
  "businessName",
  "plan",
  "positionId",
  "reason",
  "siteUrl",
  "stockPhotoId",
  "subject",
  "tenantSlug",
  "text",
  "withdrawnAt",
];
/** Far enough past any withdraw that the date rule writes the year. */
const YEAR_APART_MS = 400 * 24 * 60 * 60 * 1000;

/**
 * INV-29 P3's notice (INV-8 amendment 2026-09-28; the INV-29 ruling
 * 2026-09-28, SR5). The message and its data carry exactly the approved
 * fields and nothing else, past a cast too. Reply-To is `NORTHLIGHT_REPLY_TO`,
 * read now, with no fallback. Every fact is well formed, the position and
 * reason are approved codes, the link passes `isSiteLinkOnly`, and the
 * subject and text are exactly the pinned composition of those facts, so no
 * sentence can ride in that the ruling did not approve. Does not check the
 * approval gate; `sendProblemOf` does, after this. Messages never quote a value.
 */
export function stockPhotoRemovedProblemOf(
  message: Extract<EmailMessage, { template: "stock_photo_removed" }>,
  env: Readonly<Record<string, string | undefined>> = process.env,
): SendProblem | null {
  const invalid = (why: string): SendProblem => ({ kind: "invalid_request", message: `The stock_photo_removed template ${why}.` });
  if (!sameKeys(message, STOCK_REMOVED_MESSAGE_KEYS)) return invalid("carries exactly to, replyTo, template and data");
  const expected = watchedReplyToOf(env);
  if (expected === null) {
    return { kind: "not_configured", message: `${WATCHED_REPLY_TO_ENV} is not set to one plain address, so no stock_photo_removed notice can be sent. There is no fallback.` };
  }
  if (message.replyTo !== expected) return invalid(`replies only to ${WATCHED_REPLY_TO_ENV}`);
  if (!isSingleAddress(message.to.trim())) return invalid("goes to one plain account address");
  const data = message.data as unknown;
  if (data === null || typeof data !== "object" || !sameKeys(data, STOCK_REMOVED_DATA_KEYS)) {
    return invalid("carries exactly its approved fields and nothing else");
  }
  const d = message.data;
  if (typeof d.tenantSlug !== "string" || !SLUG.test(d.tenantSlug)) return invalid("needs a tenant slug");
  if (typeof d.stockPhotoId !== "string" || !UUID.test(d.stockPhotoId)) return invalid("needs a library photo id");
  if (!isStockRemovedPositionId(d.positionId)) return invalid("needs an approved position");
  if (!isStockWithdrawReason(d.reason)) return invalid("needs a reason from the closed list");
  if (!isDate(d.withdrawnAt)) return invalid("needs the withdraw time");
  if (typeof d.businessName !== "string" || d.businessName.trim() === "" || /[\r\n{}]/.test(d.businessName)) return invalid("needs the business name");
  if (typeof d.siteUrl !== "string" || !isSiteLinkOnly(d.siteUrl)) return invalid("carries only the site link");
  if (typeof d.plan !== "boolean") return invalid("needs plan as true or false");
  const facts = { businessName: d.businessName, withdrawnAt: d.withdrawnAt, positionId: d.positionId, reason: d.reason, siteUrl: d.siteUrl, plan: d.plan };
  let composed: { subject: string; text: string }[];
  try {
    // The date rule's two forms, without the year and with it: which one the
    // builder wrote depends on its own clock, and a notice built on December 31
    // may send on January 1. Every other word is fixed by the facts.
    composed = [stockPhotoRemovedCopy(facts, d.withdrawnAt), stockPhotoRemovedCopy(facts, new Date(d.withdrawnAt.getTime() + YEAR_APART_MS))];
  } catch {
    return invalid("needs facts the approved block can compose");
  }
  if (!composed.some((c) => c.subject === d.subject && c.text === d.text)) return invalid("carries exactly the approved words for its facts");
  return null;
}

const LEAD_RECEIVED_DATA_KEYS = ["accountUrl", "businessName", "email", "extra", "message", "name", "phone", "receivedAt", "subject", "tenantSlug", "text"];

/**
 * LF3 (docs/03 ruling 2026-10-01, sprint ll1, Part 2). Exactly the declared
 * fields, past a cast too. `to` is one plain address and never the
 * requester's own. Reply-To is the requester's email, trimmed, exactly when it
 * is one plain address, and otherwise the support inbox (`supportReplyToOf`,
 * issue #83), so the owner's reply never goes nowhere. The one link is the tokenless
 * account link. The subject and text are exactly the composition of the
 * facts, so no sentence and no link can ride in that the composer did not
 * write. Messages never quote a value.
 */
export function leadReceivedProblemOf(message: Extract<EmailMessage, { template: "lead_received" }>): SendProblem | null {
  const invalid = (why: string): SendProblem => ({ kind: "invalid_request", message: `The lead_received template ${why}.` });
  if (!sameKeys(message, ["data", "replyTo", "template", "to"])) return invalid("carries exactly to, replyTo, template and data");
  const to = message.to.trim();
  if (!isSingleAddress(to)) return invalid("goes to one plain account address");
  const data = message.data as unknown;
  if (data === null || typeof data !== "object" || !sameKeys(data, LEAD_RECEIVED_DATA_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = message.data;
  const factsProblem = leadReceivedFactsProblem(d);
  if (factsProblem) return invalid(factsProblem);
  if (!isAccountLinkOnly(d.accountUrl)) return invalid("carries only the account link");
  const requester = requesterReplyTo(d.email);
  if (requester !== null && requester.toLowerCase() === to.toLowerCase()) return invalid("never goes to the requester");
  const replyTo = (message as { replyTo?: unknown }).replyTo;
  if (replyTo !== (requester ?? supportReplyToOf())) return invalid("replies to the requester's own valid email when given, else to the support inbox, and to nothing else");
  const composed = leadReceivedCopy(d);
  if (composed.subject !== d.subject || composed.text !== d.text) return invalid("carries exactly the composed words for its facts");
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A served version ref: a `sites` row uuid (postgres) or a sha256 content digest (files mode). */
const SITE_REF = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64})$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;
const ACTION_CLASS = /^[a-z][a-z_]{0,39}$/;
const DATA_KEYS = ["checkedAt", "count", "kind", "oldestAgeHours", "rows", "thresholdHours"];
const ROW_KEYS = ["actionClass", "actionId", "performedAt", "slug"];
const LEDGER_DATA_KEYS = ["checkedAt", "count", "kind", "oldestAgeHours", "thresholdHours", "versions"];
const VERSION_KEYS = ["finishedAt", "siteRef", "slug", "unlogged"];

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
 * cast. Each kind has its own closed key set; an unknown kind is refused.
 * Messages never quote a value.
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
  if (data === null || typeof data !== "object") return invalid("carries exactly its declared fields and nothing else");
  const kind = (data as { kind?: unknown }).kind;
  if (kind === "lead_purge_unfinished") return leadPurgeAlertProblemOf(data, invalid);
  if (kind === "duplicate_checkout") return duplicateCheckoutAlertProblemOf(data, invalid);
  if (kind === "intake_received") return intakeReceivedAlertProblemOf(data, invalid);
  if (kind === "other_request_received") return otherRequestReceivedAlertProblemOf(data, invalid);
  if (kind === "intake_purge_unfinished") return intakePurgeAlertProblemOf(data, invalid);
  if (kind === "production_error") return productionErrorAlertProblemOf(data, invalid);
  if (kind === "takedown_overdue") return takedownOverdueAlertProblemOf(data, invalid);
  if (kind === "gbp_removal_pending") return gbpRemovalPendingAlertProblemOf(data, invalid);
  if (kind === "sms_usage_spike") return smsUsageSpikeAlertProblemOf(data, invalid);
  if (kind !== "action_log_unnotified" && kind !== "owner_ledger_unfinished") return invalid("needs a known kind");
  if (!sameKeys(data, kind === "action_log_unnotified" ? DATA_KEYS : LEDGER_DATA_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  // The two listing kinds; the lead purge kind returned above.
  const d = message.data as OpsAlertData | OwnerLedgerAlertData;
  if (!isCount(d.thresholdHours) || d.thresholdHours === 0) return invalid("needs a whole positive threshold in hours");
  if (!isDate(d.checkedAt)) return invalid("needs the time the check ran");
  const listed: unknown = d.kind === "action_log_unnotified" ? d.rows : d.versions;
  if (!Array.isArray(listed) || listed.length === 0 || listed.length > OPS_ALERT_MAX_ROWS) {
    return invalid(`lists between 1 and ${OPS_ALERT_MAX_ROWS} rows`);
  }
  if (!isCount(d.count) || d.count < listed.length) return invalid("needs a whole count at least the number of rows listed");
  if (!isCount(d.oldestAgeHours) || d.oldestAgeHours < d.thresholdHours) return invalid("needs the oldest age in whole hours, at or past the threshold");
  if (d.kind === "owner_ledger_unfinished") return ownerLedgerVersionsProblemOf(listed as readonly unknown[], invalid);
  for (const row of listed as readonly unknown[]) {
    if (row === null || typeof row !== "object" || !sameKeys(row, ROW_KEYS)) return invalid("rows carry exactly an id, a slug, a class and a time");
    const r = row as { actionId: unknown; slug: unknown; actionClass: unknown; performedAt: unknown };
    if (typeof r.actionId !== "string" || !UUID.test(r.actionId)) return invalid("row ids are action_log uuids");
    if (typeof r.slug !== "string" || !SLUG.test(r.slug)) return invalid("row slugs are tenant slugs");
    if (typeof r.actionClass !== "string" || !ACTION_CLASS.test(r.actionClass)) return invalid("row classes are action_class values");
    if (!isDate(r.performedAt)) return invalid("row times are valid times");
  }
  return null;
}

const PRODUCTION_ERROR_KEYS = ["at", "errorClass", "failure", "kind", "route", "slug"];
/** A fixed path: letters, digits, slashes, hyphens, underscores and brackets. No query, no host. */
const ROUTE_PATH = /^\/[A-Za-z0-9/_\-[\]]{1,120}$/;
const ERROR_CLASS = /^[A-Za-z][A-Za-z0-9_.]{0,63}$/;

/**
 * The production failure kind (issue #57): identifiers only. Exactly its six
 * keys; a failure from the closed list; a route path; a tenant slug or null;
 * an error class; a time.
 */
function productionErrorAlertProblemOf(data: object, invalid: (why: string) => SendProblem): SendProblem | null {
  const { eventId, orders, shops, refunds, accounts, ...required } = data as Record<string, unknown>;
  if (!sameKeys(required, PRODUCTION_ERROR_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  if (eventId !== undefined && (typeof eventId !== "string" || !STRIPE_EVENT_ID.test(eventId))) return invalid("names a Stripe event id");
  if ([orders, shops, refunds, accounts].some((n) => n !== undefined && !isCount(n))) return invalid("needs whole counts");
  const d = data as { failure: unknown; route: unknown; slug: unknown; errorClass: unknown; at: unknown };
  if (typeof d.failure !== "string" || !(PRODUCTION_ERROR_FAILURES as readonly string[]).includes(d.failure)) return invalid("names a failure from the closed list");
  if (typeof d.route !== "string" || !ROUTE_PATH.test(d.route)) return invalid("names a route path");
  if (d.slug !== null && (typeof d.slug !== "string" || !SLUG.test(d.slug))) return invalid("names a tenant slug or null");
  if (typeof d.errorClass !== "string" || !ERROR_CLASS.test(d.errorClass)) return invalid("names an error class, never a message");
  if (!isDate(d.at)) return invalid("needs the time it failed");
  return null;
}

const DUPLICATE_CHECKOUT_KEYS = ["detectedAt", "duplicateSessionId", "eventId", "kind", "live", "planSessionId", "slug"];
const CHECKOUT_SESSION_ID = /^cs_(?:test|live)_[A-Za-z0-9_]{1,200}$/;
const STRIPE_EVENT_ID = /^evt_[A-Za-z0-9_]{1,200}$/;

/**
 * The paid duplicate kind (issue #38): identifiers only. Exactly its seven
 * keys; a tenant slug; two checkout session ids that differ (the plan's may
 * be null); a Stripe event id or null; the mode as true or false; a time.
 */
function duplicateCheckoutAlertProblemOf(data: object, invalid: (why: string) => SendProblem): SendProblem | null {
  if (!sameKeys(data, DUPLICATE_CHECKOUT_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = data as { slug: unknown; planSessionId: unknown; duplicateSessionId: unknown; eventId: unknown; live: unknown; detectedAt: unknown };
  if (typeof d.slug !== "string" || !SLUG.test(d.slug)) return invalid("names a tenant slug");
  if (typeof d.duplicateSessionId !== "string" || !CHECKOUT_SESSION_ID.test(d.duplicateSessionId)) return invalid("names the duplicate's checkout session id");
  if (d.planSessionId !== null && (typeof d.planSessionId !== "string" || !CHECKOUT_SESSION_ID.test(d.planSessionId))) {
    return invalid("names the plan's checkout session id or null");
  }
  if (d.planSessionId === d.duplicateSessionId) return invalid("names two different checkout sessions");
  if (d.eventId !== null && (typeof d.eventId !== "string" || !STRIPE_EVENT_ID.test(d.eventId))) return invalid("names a Stripe event id or null");
  if (typeof d.live !== "boolean") return invalid("needs live as true or false");
  if (!isDate(d.detectedAt)) return invalid("needs the time it was found");
  return null;
}

const INTAKE_RECEIVED_KEYS = ["businessName", "city", "kind", "link", "receivedAt", "state", "trade"];
const STATE_CODE = /^[A-Z]{2}$/;
const INTAKE_LIST_LINK = /^https:\/\/[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\/ops\/intake$/;
/** No control character (so nothing can break a header line) and no `@` (so no address rides in a name). */
const PLAIN_LINE = /^[^\u0000-\u001f\u007f@]+$/;

/** One plain line, and no `://`, so a sender cannot put a link in our inbox (docs/03, amendment 2026-10-17). */
const plainLine = (value: unknown, max: number): boolean =>
  typeof value === "string" && value.trim() !== "" && value.length <= max && PLAIN_LINE.test(value) && !value.includes("://");

/**
 * The new request kind (issue #39). Exactly its seven keys; a business name,
 * trade label and city, each one plain line within the form's caps; a two
 * letter state or null; the intake list link and nothing else; a time. No
 * key for a phone number, an email, an owner name or a license number.
 */
function intakeReceivedAlertProblemOf(data: object, invalid: (why: string) => SendProblem): SendProblem | null {
  if (!sameKeys(data, INTAKE_RECEIVED_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = data as { businessName: unknown; trade: unknown; city: unknown; state: unknown; link: unknown; receivedAt: unknown };
  if (!plainLine(d.businessName, 120)) return invalid("names the business on one plain line");
  if (!plainLine(d.trade, 60)) return invalid("names the trade on one plain line");
  if (!plainLine(d.city, 80)) return invalid("names the city on one plain line");
  if (d.state !== null && (typeof d.state !== "string" || !STATE_CODE.test(d.state))) return invalid("names a two letter state or null");
  if (typeof d.link !== "string" || !INTAKE_LIST_LINK.test(d.link)) return invalid("links only to the ops intake list");
  if (!isDate(d.receivedAt)) return invalid("needs the time it was received");
  return null;
}

const OTHER_REQUEST_KEYS = ["businessName", "city", "kind", "link", "receivedAt", "state"];
const REQUESTS_INBOX_LINK = /^https:\/\/[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\/ops\/requests$/;

/**
 * The Other business request kind (issue #240), as strict as the one above:
 * exactly its six keys, the same plain line rules, and the requests inbox
 * link and nothing else. No key for the owner's description or any contact.
 */
function otherRequestReceivedAlertProblemOf(data: object, invalid: (why: string) => SendProblem): SendProblem | null {
  if (!sameKeys(data, OTHER_REQUEST_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = data as { businessName: unknown; city: unknown; state: unknown; link: unknown; receivedAt: unknown };
  if (!plainLine(d.businessName, 120)) return invalid("names the business on one plain line");
  if (!plainLine(d.city, 80)) return invalid("names the city on one plain line");
  if (d.state !== null && (typeof d.state !== "string" || !STATE_CODE.test(d.state))) return invalid("names a two letter state or null");
  if (typeof d.link !== "string" || !REQUESTS_INBOX_LINK.test(d.link)) return invalid("links only to the ops requests inbox");
  if (!isDate(d.receivedAt)) return invalid("needs the time it was received");
  return null;
}

const INTAKE_PURGE_KEYS = ["checkedAt", "kind", "reason"];

/** The request purge kind (issue #39): a time and why. No count, no id. */
function intakePurgeAlertProblemOf(data: object, invalid: (why: string) => SendProblem): SendProblem | null {
  if (!sameKeys(data, INTAKE_PURGE_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = data as { checkedAt: unknown; reason: unknown };
  if (!isDate(d.checkedAt)) return invalid("needs the time the check ran");
  if (d.reason !== "no_delete_grant" && d.reason !== "failed") return invalid("needs a known reason");
  return null;
}

const TAKEDOWN_OVERDUE_KEYS = ["checkedAt", "count", "kind", "rows"];
const TAKEDOWN_OVERDUE_ROW_KEYS = ["dueAt", "receivedAt", "slug"];

/**
 * The overdue take-down kind (issue #41): identifiers and times only. Exactly
 * its four keys; a time; between 1 and OPS_ALERT_MAX_ROWS rows; a whole count
 * at least the rows listed; each row exactly a tenant slug, a receipt time
 * and a due time after it. A requester's name, address or message has no key
 * to ride in.
 */
function takedownOverdueAlertProblemOf(data: object, invalid: (why: string) => SendProblem): SendProblem | null {
  if (!sameKeys(data, TAKEDOWN_OVERDUE_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = data as { checkedAt: unknown; count: unknown; rows: unknown };
  if (!isDate(d.checkedAt)) return invalid("needs the time the check ran");
  if (!Array.isArray(d.rows) || d.rows.length === 0 || d.rows.length > OPS_ALERT_MAX_ROWS) return invalid(`lists between 1 and ${OPS_ALERT_MAX_ROWS} rows`);
  if (!isCount(d.count) || d.count < d.rows.length) return invalid("needs a whole count at least the number of rows listed");
  for (const row of d.rows as readonly unknown[]) {
    if (row === null || typeof row !== "object" || !sameKeys(row, TAKEDOWN_OVERDUE_ROW_KEYS)) return invalid("rows carry exactly a slug, a receipt time and a due time");
    const r = row as { slug: unknown; receivedAt: unknown; dueAt: unknown };
    if (typeof r.slug !== "string" || !SLUG.test(r.slug)) return invalid("row slugs are tenant slugs");
    if (!isDate(r.receivedAt) || !isDate(r.dueAt)) return invalid("row times are valid times");
    if ((r.dueAt as Date).getTime() <= (r.receivedAt as Date).getTime()) return invalid("a row is due after it was received");
  }
  return null;
}

const GBP_REMOVAL_PENDING_KEYS = ["checkedAt", "count", "kind", "rows", "thresholdBusinessDays"];
/** `removal_requested` or `access_check:` and one decline reason; nothing else. */
const GBP_REMOVAL_CAUSES: ReadonlySet<string> = new Set(["removal_requested", ...MANAGER_DECLINE_REASONS.map((r) => `access_check:${r}`)]);
const GBP_REMOVAL_PENDING_ROW_KEYS = ["cause", "dueBy", "requestedAt", "slug"];

/**
 * The pending Business Profile removal kind (issue #64): identifiers and
 * times only. Exactly its five keys; a time; a whole positive threshold;
 * between 1 and OPS_ALERT_MAX_ROWS rows; a whole count at least the rows
 * listed; each row exactly a tenant slug, a cause (removal_requested or
 * access_check:<decline reason>), a request time and a due date after it. A location id, a business name or a Google id has no key to ride in.
 */
function gbpRemovalPendingAlertProblemOf(data: object, invalid: (why: string) => SendProblem): SendProblem | null {
  if (!sameKeys(data, GBP_REMOVAL_PENDING_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = data as { checkedAt: unknown; count: unknown; rows: unknown; thresholdBusinessDays: unknown };
  if (!isDate(d.checkedAt)) return invalid("needs the time the check ran");
  if (!isCount(d.thresholdBusinessDays) || d.thresholdBusinessDays === 0) return invalid("needs a whole positive threshold in business days");
  if (!Array.isArray(d.rows) || d.rows.length === 0 || d.rows.length > OPS_ALERT_MAX_ROWS) return invalid(`lists between 1 and ${OPS_ALERT_MAX_ROWS} rows`);
  if (!isCount(d.count) || d.count < d.rows.length) return invalid("needs a whole count at least the number of rows listed");
  for (const row of d.rows as readonly unknown[]) {
    if (row === null || typeof row !== "object" || !sameKeys(row, GBP_REMOVAL_PENDING_ROW_KEYS)) return invalid("rows carry exactly a slug, a cause, a request time and a due date");
    const r = row as { slug: unknown; cause: unknown; requestedAt: unknown; dueBy: unknown };
    if (typeof r.cause !== "string" || !GBP_REMOVAL_CAUSES.has(r.cause)) return invalid("row causes are removal_requested or access_check and a decline reason");
    if (typeof r.slug !== "string" || !SLUG.test(r.slug)) return invalid("row slugs are tenant slugs");
    if (!isDate(r.requestedAt) || !isDate(r.dueBy)) return invalid("row times are valid times");
    if ((r.dueBy as Date).getTime() <= (r.requestedAt as Date).getTime()) return invalid("a row is due after it was requested");
  }
  return null;
}

/** The usage spike kind (issue #12): exactly a tenant slug, a resource, a day and two numbers. */
function smsUsageSpikeAlertProblemOf(data: object, invalid: (why: string) => SendProblem): SendProblem | null {
  if (!sameKeys(data, ["average", "count", "day", "kind", "resource", "slug"])) return invalid("carries exactly its declared fields and nothing else");
  const d = data as { slug: unknown; resource: unknown; day: unknown; count: unknown; average: unknown };
  if (typeof d.slug !== "string" || !SLUG.test(d.slug)) return invalid("needs a tenant slug");
  if (d.resource !== "texts" && d.resource !== "call_minutes") return invalid("needs texts or call_minutes");
  if (typeof d.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d.day)) return invalid("needs the day as YYYY-MM-DD");
  if (!isCount(d.count)) return invalid("needs a whole count");
  if (typeof d.average !== "number" || !Number.isFinite(d.average) || d.average < 0) return invalid("needs an average of zero or more");
  return null;
}

const LEAD_PURGE_KEYS = ["checkedAt", "count", "failed", "kind"];

/**
 * The lead purge kind (docs/03 ruling ll1 Part 2, retention): counts only.
 * Exactly its four keys; a time; `failed` true or false; `count` (requests
 * past their purge date) a whole number, or null only when the run failed. A
 * run that did not fail alerts only for at least one request past its date.
 */
function leadPurgeAlertProblemOf(data: object, invalid: (why: string) => SendProblem): SendProblem | null {
  if (!sameKeys(data, LEAD_PURGE_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = data as { checkedAt: unknown; failed: unknown; count: unknown };
  if (!isDate(d.checkedAt)) return invalid("needs the time the check ran");
  if (typeof d.failed !== "boolean") return invalid("needs failed as true or false");
  if (d.count === null) return d.failed ? null : invalid("needs a count unless the run failed");
  if (!isCount(d.count)) return invalid("needs a whole count of requests past their purge date");
  if (!d.failed && d.count === 0) return invalid("alerts only for a failed run or a request past its purge date");
  return null;
}

/**
 * GP5's rows: each version is a tenant slug, a site version ref, a finish time
 * (a valid time, or null when the stored one could not be read) and a whole
 * positive count of unlogged photo ids. Nothing else: a photo id, a photo URL
 * or an address has no key to ride in.
 */
function ownerLedgerVersionsProblemOf(versions: readonly unknown[], invalid: (why: string) => SendProblem): SendProblem | null {
  for (const version of versions) {
    if (version === null || typeof version !== "object" || !sameKeys(version, VERSION_KEYS)) {
      return invalid("versions carry exactly a slug, a site ref, a finish time and a count");
    }
    const v = version as { slug: unknown; siteRef: unknown; finishedAt: unknown; unlogged: unknown };
    if (typeof v.slug !== "string" || !SLUG.test(v.slug)) return invalid("version slugs are tenant slugs");
    if (typeof v.siteRef !== "string" || !SITE_REF.test(v.siteRef)) return invalid("version refs are site version refs");
    if (v.finishedAt !== null && !isDate(v.finishedAt)) return invalid("version finish times are valid times or null");
    if (!isCount(v.unlogged) || v.unlogged === 0) return invalid("version counts are whole and positive");
  }
  return null;
}

/**
 * Issue #70: the Command service email replies to the support address,
 * CONTACT_INBOX, exactly. It went from that address too (Brendan, Oct 24,
 * 2026: the SMTP account must be allowed to send as it) until issue #83
 * (Brendan, 2026-11-11) put every transactional send on one From,
 * `CustomerReady <hello@customerready.app>`: the from-address is now
 * `TRANSACTIONAL_FROM_ADDRESS` exactly and the reply-to stays support@. The
 * call email carries one calendar file whose method matches its body; the
 * refresh email carries its site link.
 */
function commandServiceProblemOf(message: Extract<EmailMessage, { template: "quarterly_call" | "quarterly_refresh" }>): string | null {
  const m = message as { from?: unknown; replyTo?: unknown };
  if (m.from !== TRANSACTIONAL_FROM_ADDRESS || m.replyTo !== CONTACT_INBOX) {
    return `The ${message.template} template goes from the CustomerReady sending address and replies to the support address.`;
  }
  if (message.template === "quarterly_refresh") {
    const data = message.data as { siteUrl?: unknown; text: string };
    return isWebUrl(data.siteUrl) && data.text.includes(data.siteUrl as string) ? null : "The quarterly_refresh template needs its site link, in the text.";
  }
  const ics = (message.data as { ics?: { filename?: unknown; method?: unknown; content?: unknown } }).ics;
  if (!ics || typeof ics.filename !== "string" || !/^[a-z0-9-]+\.ics$/.test(ics.filename) || (ics.method !== "REQUEST" && ics.method !== "CANCEL")) {
    return "The quarterly_call template needs one calendar file.";
  }
  if (typeof ics.content !== "string" || !ics.content.startsWith("BEGIN:VCALENDAR\r\n") || !ics.content.includes(`\r\nMETHOD:${ics.method}\r\n`)) {
    return "The quarterly_call calendar file is not a calendar of its method.";
  }
  return null;
}

/** Why this message breaks the reply-to rule or its payload copy, or null. Never quotes a value. */
export function replyToProblemOf(message: EmailMessage): string | null {
  const replyTo = (message as { replyTo?: unknown }).replyTo;
  // Issue #83: every human-facing template names one plain reply-to address;
  // only the internal ops alert carries none. lead_received's is the
  // requester's own or the support inbox, which `leadReceivedProblemOf` holds
  // it to exactly.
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
  // Issue #56: the preview email exists to hand over its link, and the body must carry it.
  if (message.template === "preview_link" && (!isWebUrl(data.siteUrl) || !data.text.includes(data.siteUrl as string))) {
    return "The preview_link template needs its http or https link, in the text.";
  }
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
  // ruling 2026-09-27 items 2 and 3, and issue #251): a pause takes the public
  // site offline, and a cancel says up, a dated takedown, or offline, nothing else.
  const site = (message.data as { site?: unknown }).site;
  if (message.template === "subscription_paused_by_operator" && site !== "offline_while_paused") {
    return `The ${message.template} template's site is offline while paused; no other branch is approved.`;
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
