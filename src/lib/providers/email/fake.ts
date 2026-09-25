/**
 * Fake transactional email adapter. Writes to the dev outbox instead of
 * sending anything: no SMTP client, no HTTP call, mirroring
 * `fakePlacesProvider` and `fakeBillingProvider` so `npm test` and local
 * development need no API key.
 */

import type { TransactionalEmail } from "../types";
import { EmailError } from "./errors";
import { defaultEmailLogger, domainOf, type EmailLogger } from "./log";
import { isEmailTemplateName, isSingleAddress, requiresReplyTo, type EmailMessage } from "./templates";
import { writeOutbox, type OutboxOptions } from "./outbox";

export interface FakeEmailOptions {
  logger?: EmailLogger;
  outbox?: OutboxOptions;
}

export function fakeTransactionalEmailProvider(options: FakeEmailOptions = {}): TransactionalEmail {
  const log = options.logger ?? defaultEmailLogger;

  return {
    kind: "transactional",

    async send(message: EmailMessage): Promise<void> {
      const to = message.to.trim();
      const toDomain = domainOf(to);

      if (to.length === 0 || !to.includes("@")) {
        log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "failed", errorKind: "invalid_request" });
        throw new EmailError("invalid_request", "send needs an email address with an @");
      }

      // A defensive runtime check, not a redundant one: `message` can arrive
      // here after crossing an untyped boundary and being cast to
      // `EmailMessage`, and TypeScript's closed union only protects a value
      // the compiler actually saw constructed.
      if (!isEmailTemplateName(message.template)) {
        log({
          template: message.template,
          toDomain,
          at: new Date().toISOString(),
          outcome: "failed",
          errorKind: "unknown_template",
        });
        throw new EmailError("unknown_template", `Unknown transactional template: ${String(message.template)}`);
      }

      // The reply-to rule (U2), checked at the same runtime boundary: the two
      // photo emails must name one plain address, and no other template may
      // carry one. The written body is the caller's, so it must be present.
      const replyToProblem = replyToProblemOf(message);
      if (replyToProblem) {
        log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "failed", errorKind: "invalid_request" });
        throw new EmailError("invalid_request", replyToProblem);
      }

      try {
        writeOutbox({ ...message, to }, options.outbox);
      } catch (cause) {
        log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "failed", errorKind: "outbox_write_failed" });
        throw new EmailError("outbox_write_failed", "Could not write the dev outbox file", { cause });
      }

      log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "sent" });
    },
  };
}

/** Why this message breaks the reply-to rule or the photo emails' payload, or null. Never quotes a value. */
function replyToProblemOf(message: EmailMessage): string | null {
  const replyTo = (message as { replyTo?: unknown }).replyTo;
  if (!requiresReplyTo(message.template)) {
    return replyTo === undefined ? null : `The ${message.template} template carries no reply-to.`;
  }
  if (!isSingleAddress(replyTo)) return `The ${message.template} template needs a reply-to that is one plain address.`;
  const data = message.data as { subject?: unknown; text?: unknown };
  if (typeof data.subject !== "string" || data.subject.trim() === "" || typeof data.text !== "string" || data.text.trim() === "") {
    return `The ${message.template} template needs its subject and text from the copy module.`;
  }
  return null;
}
