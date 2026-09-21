/**
 * Fake transactional email adapter. Writes to the dev outbox instead of
 * sending anything: no SMTP client, no HTTP call, mirroring
 * `fakePlacesProvider` and `fakeBillingProvider` so `npm test` and local
 * development need no API key.
 */

import type { TransactionalEmail } from "../types";
import { EmailError } from "./errors";
import { defaultEmailLogger, domainOf, type EmailLogger } from "./log";
import { isEmailTemplateName, type EmailMessage } from "./templates";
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
