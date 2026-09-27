/**
 * Fake transactional email adapter. Writes to the dev outbox instead of
 * sending anything: no SMTP client, no HTTP call, mirroring
 * `fakePlacesProvider` and `fakeBillingProvider` so `npm test` and local
 * development need no API key.
 */

import type { TransactionalEmail } from "../types";
import { EmailError } from "./errors";
import { defaultEmailLogger, domainOf, type EmailLogger } from "./log";
import { type EmailMessage } from "./templates";
import { sendProblemOf } from "./validate";
import { writeOutbox, type OutboxOptions } from "./outbox";

export interface FakeEmailOptions {
  logger?: EmailLogger;
  outbox?: OutboxOptions;
  /** Where `OPS_ALERT_TO` is read, at send time (O1). Defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
}

export function fakeTransactionalEmailProvider(options: FakeEmailOptions = {}): TransactionalEmail {
  const log = options.logger ?? defaultEmailLogger;

  return {
    kind: "transactional",

    async send(message: EmailMessage): Promise<void> {
      const to = message.to.trim();
      const toDomain = domainOf(to);

      // The same gate the SMTP adapter runs (`./validate`): a message the fake
      // writes must be one the live sender would also have delivered.
      const problem = sendProblemOf(message, options.env ?? process.env);
      if (problem) {
        log({ template: message.template, toDomain, at: new Date().toISOString(), outcome: "failed", errorKind: problem.kind });
        throw new EmailError(problem.kind, problem.message);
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
