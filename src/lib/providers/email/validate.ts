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
  requiresReplyTo,
  type EmailMessage,
} from "./templates";

export interface SendProblem {
  readonly kind: EmailErrorKind;
  readonly message: string;
}

/** Why this message may not be delivered, or null. Identical for the fake and SMTP. */
export function sendProblemOf(message: EmailMessage): SendProblem | null {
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
  return null;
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
